from datetime import date, timedelta
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError

from app.api.common.dates import kyiv_day
from app.api.modules.care.access import guard_unfinished_visit
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import AssignmentChange, RespondentAssignment, User
from app.api.modules.users.schema import (
    CreateAssignmentRequest,
    UpdateAssignmentRequest,
)
from app.api.modules.users.services.professional_access import (
    current_assignment,
    is_centre_leader,
    subordinate_ids,
)
from app.database.uow import UnitOfWork


def snapshot(row: RespondentAssignment) -> dict:
    return {
        "psychologist_id": str(row.psychologist_id),
        "start_date": row.start_date.isoformat(),
        "end_date": row.end_date.isoformat() if row.end_date else None,
        "is_active": row.is_active,
        "scopes": sorted(row.scopes),
        "reason": row.reason,
    }


class AssignmentService:
    def __init__(self, uow: UnitOfWork):
        self.uow = uow
        self.db = uow.session

    async def _lock_person(self, person_id):
        person = await self.db.scalar(
            select(User)
            .where(
                User.id == person_id,
                User.role == UserRole.respondent,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if person is None:
            raise HTTPException(404, "Респондента не знайдено")
        if person.is_archived:
            raise HTTPException(409, "КПС в архіві")
        return person

    async def recipient_scope(self, user, person_id, scopes=None, on=None):
        covered = await subordinate_ids(self.db, user, kyiv_day())
        if not covered:
            return covered
        rows = (
            await self.db.execute(
                select(
                    RespondentAssignment.psychologist_id, RespondentAssignment.scopes
                ).where(
                    RespondentAssignment.respondent_id == person_id,
                    *current_assignment(on),
                )
            )
        ).all()
        owners = {
            key
            for key, directions in rows
            if scopes is None or set(scopes).intersection(directions)
        }
        # A first direction needs an established unit for the person, or centre authority.
        if not owners:
            owners = {key for key, _ in rows}
        if scopes is None:
            return covered if covered.intersection(owners) else set()
        return covered if owners and owners.issubset(covered) else set()

    async def options(self, user, person_id):
        person = await self.db.get(User, person_id)
        if not person or person.role != UserRole.respondent:
            raise HTTPException(404, "КПС не знайдено")
        covered = await self.recipient_scope(user, person_id)
        if person.is_archived or covered == set():
            return []
        query = select(User).where(
            User.role.in_([UserRole.psychologist, UserRole.admin]),
            User.is_active.is_(True),
            User.is_archived.is_(False),
        )
        if covered is not None:
            query = query.where(User.id.in_(covered))
        users = await self.db.scalars(
            query.order_by(User.last_name, User.first_name, User.username)
        )
        return [
            r for r in users if r.role == UserRole.psychologist or is_centre_leader(r)
        ]

    async def _authorize(self, user, person_id, recipient, scopes, on=None):
        covered = await self.recipient_scope(user, person_id, scopes, on)
        if covered is not None and recipient not in covered:
            raise HTTPException(
                403, "Потрібен керівник зі спільною областю відповідальності"
            )
        return covered

    async def _flush(self):
        try:
            await self.db.flush()
        except IntegrityError as exc:
            await self.db.rollback()
            raise HTTPException(
                409,
                "Дати або напрями перетинаються з іншим закріпленням. Оновіть картку.",
            ) from exc

    def _audit(self, row, user, action, previous, basis=None):
        row.revision = (row.revision or 0) + 1
        self.db.add(
            AssignmentChange(
                assignment_id=row.id,
                actor_id=user.id,
                action=action,
                previous=previous,
                current=snapshot(row),
                basis=basis,
            )
        )

    async def _get_for_write(self, key, user):
        row = await self.db.get(RespondentAssignment, key)
        if not row:
            raise HTTPException(404, "Закріплення не знайдено")
        await self._lock_person(row.respondent_id)
        await self.db.refresh(row)
        await self._authorize(user, row.respondent_id, row.psychologist_id, row.scopes)
        return row

    async def _check_overlap(self, row, scopes, end):
        others = await self.db.scalars(
            select(RespondentAssignment).where(
                RespondentAssignment.respondent_id == row.respondent_id,
                RespondentAssignment.is_active.is_(True),
                RespondentAssignment.id != row.id,
                or_(
                    RespondentAssignment.end_date.is_(None),
                    RespondentAssignment.end_date >= row.start_date,
                ),
            )
        )
        if any(
            (end is None or old.start_date <= end)
            and set(scopes).intersection(old.scopes)
            for old in others
        ):
            raise HTTPException(
                409, "На ці дати вже є відповідальний за обраним напрямом"
            )

    async def _unfinished_care(self, row, scopes, effective):
        if "pss" not in scopes or effective != kyiv_day():
            return
        await guard_unfinished_visit(
            self.db, row.respondent_id, row.psychologist_id, effective
        )

    async def create_assignment(
        self, request: CreateAssignmentRequest, current_user: User
    ):
        await self._lock_person(request.respondent_id)
        scopes = sorted({scope.value for scope in request.scopes})
        covered = await self._authorize(
            current_user,
            request.respondent_id,
            request.psychologist_id,
            scopes,
            request.start_date,
        )
        recipient = await self.uow.users.get_by_id(request.psychologist_id)
        if (
            not recipient
            or (
                recipient.role != UserRole.psychologist
                and not is_centre_leader(recipient)
            )
            or not recipient.is_active
            or recipient.is_archived
        ):
            raise HTTPException(400, "Оберіть активного психолога")
        if request.end_date and request.end_date < request.start_date:
            raise HTTPException(400, "Дата завершення передує даті початку")
        payload = request.model_dump(mode="json", exclude={"request_id"})
        payload["scopes"] = scopes
        if request.request_id:
            prior = await self.db.scalar(
                select(RespondentAssignment).where(
                    RespondentAssignment.request_id == request.request_id
                )
            )
            if prior:
                if (
                    prior.assigned_by_id != current_user.id
                    or prior.request_payload != payload
                ):
                    raise HTTPException(
                        409, "Цей запит уже використано з іншими даними"
                    )
                return await self.uow.assignments.get_by_id(prior.id)
        candidates = await self.uow.assignments.get_all(
            respondent_id=request.respondent_id
        )
        for old in candidates:
            if (
                (request.request_id is None or old.request_id == request.request_id)
                and old.is_active
                and old.psychologist_id == recipient.id
                and old.start_date == request.start_date
                and old.end_date == request.end_date
                and sorted(old.scopes) == scopes
                and old.reason == request.reason
            ):
                return old
        affected = [
            old
            for old in candidates
            if old.is_active
            and set(scopes).intersection(old.scopes)
            and (old.end_date is None or old.end_date >= request.start_date)
            and (request.end_date is None or old.start_date <= request.end_date)
        ]
        if covered is not None and any(
            old.psychologist_id not in covered for old in affected
        ):
            raise HTTPException(403, "Потрібен керівник обох підрозділів")
        if request.expected is not None and request.expected != {
            old.id: old.revision for old in affected
        }:
            raise HTTPException(
                409, "Закріплення змінилися. Перегляньте актуальні напрями та дати."
            )
        if any(old.start_date > request.start_date for old in affected):
            raise HTTPException(409, "У цьому періоді вже заплановано інше закріплення")
        if affected and not (request.reason or "").strip():
            raise HTTPException(422, "Вкажіть підставу зміни відповідального")
        row = RespondentAssignment(
            id=uuid4(),
            request_id=request.request_id,
            request_payload=payload if request.request_id else None,
            respondent_id=request.respondent_id,
            psychologist_id=recipient.id,
            assigned_by_id=current_user.id,
            start_date=request.start_date,
            end_date=request.end_date,
            scopes=scopes,
            reason=request.reason,
            is_active=True,
        )
        for old in affected:
            previous = snapshot(old)
            if old.psychologist_id != recipient.id:
                await self._unfinished_care(
                    old, set(scopes).intersection(old.scopes), request.start_date
                )
            if old.start_date < kyiv_day() and request.start_date < kyiv_day():
                raise HTTPException(
                    409, "Зміна минулого періоду потребує окремого виправлення"
                )
            moved = sorted(set(scopes).intersection(old.scopes))
            remaining = sorted(set(old.scopes) - set(moved))
            if remaining:
                old.scopes = remaining
                await self._flush()
                self._audit(old, current_user, "split", previous, request.reason)
                fragment = RespondentAssignment(
                    id=uuid4(),
                    source_id=old.source_id or old.id,
                    respondent_id=old.respondent_id,
                    psychologist_id=old.psychologist_id,
                    assigned_by_id=old.assigned_by_id,
                    start_date=old.start_date,
                    end_date=old.end_date,
                    scopes=moved,
                    reason=old.reason,
                    is_active=True,
                )
                self.db.add(fragment)
            else:
                fragment = old
            if fragment.start_date == request.start_date:
                fragment.is_active = False
            else:
                fragment.end_date = request.start_date - timedelta(days=1)
            await self._flush()
            self._audit(
                fragment,
                current_user,
                "superseded",
                {**previous, "scopes": moved, "successor": str(row.id)},
                request.reason,
            )
        self.db.add(row)
        await self._flush()
        self._audit(row, current_user, "create", None, request.reason)
        await self.uow.commit()
        return await self.uow.assignments.get_by_id(row.id)

    async def get_assignments(
        self, user, respondent_id=None, psychologist_id=None, active_only=False
    ):
        covered = await subordinate_ids(self.db, user, kyiv_day())
        return await self.uow.assignments.get_all(
            respondent_id=respondent_id,
            psychologist_id=psychologist_id,
            active_only=active_only,
            allowed_psychologists=None if covered is None else covered | {user.id},
        )

    async def update_assignment(
        self, assignment_id: UUID, request: UpdateAssignmentRequest, current_user: User
    ):
        row = await self._get_for_write(assignment_id, current_user)
        previous = snapshot(row)
        changes = request.model_dump(exclude_unset=True)
        expected = changes.pop("expected_revision", None)
        if expected is not None and row.revision != expected:
            raise HTTPException(409, "Закріплення змінилося. Оновіть картку.")
        if changes.get("is_active") is False:
            await self._end(row, current_user, changes.get("reason"))
            return await self.uow.assignments.get_by_id(row.id)
        if not row.is_active or row.end_date and row.end_date < kyiv_day():
            raise HTTPException(409, "Закріплення завершено")
        if changes.get("scopes") is not None:
            changes["scopes"] = sorted({s.value for s in changes["scopes"]})
        elif "scopes" in changes:
            changes.pop("scopes")
        end = changes.get("end_date", row.end_date)
        if end and end < row.start_date:
            raise HTTPException(400, "Дата завершення передує даті початку")
        if "scopes" in changes:
            split = await self.db.scalar(
                select(RespondentAssignment.id)
                .where(RespondentAssignment.source_id == row.id)
                .limit(1)
            )
            if split and changes["scopes"] != sorted(row.scopes):
                raise HTTPException(
                    409, "Напрями розділено. Оформіть зміну обраного напряму окремо."
                )
        if "scopes" in changes:
            await self._authorize(
                current_user, row.respondent_id, row.psychologist_id, changes["scopes"]
            )
            await self._unfinished_care(
                row, set(row.scopes) - set(changes["scopes"]), kyiv_day()
            )
        if row.start_date < kyiv_day() and changes.get(
            "scopes", sorted(row.scopes)
        ) != sorted(row.scopes):
            earlier = RespondentAssignment(
                id=uuid4(),
                source_id=row.source_id or row.id,
                respondent_id=row.respondent_id,
                psychologist_id=row.psychologist_id,
                assigned_by_id=row.assigned_by_id,
                start_date=row.start_date,
                end_date=kyiv_day() - timedelta(days=1),
                is_active=True,
                scopes=list(row.scopes),
                reason=row.reason,
            )
            row.start_date = kyiv_day()
            await self._flush()
            self.db.add(earlier)
            self._audit(
                earlier, current_user, "preserve", previous, changes.get("reason")
            )
        await self._check_overlap(row, changes.get("scopes", row.scopes), end)
        for key, value in changes.items():
            setattr(row, key, value)
        if snapshot(row) != previous:
            await self._flush()
            self._audit(row, current_user, "update", previous, row.reason)
        await self.uow.commit()
        return await self.uow.assignments.get_by_id(row.id)

    async def _end(self, row, user, basis=None):
        today = kyiv_day()
        if not row.is_active or row.end_date and row.end_date < today:
            return
        previous = snapshot(row)
        if row.start_date <= today:
            await self._unfinished_care(row, row.scopes, today)
        if row.start_date >= today:
            row.is_active = False
        else:
            row.end_date = today - timedelta(days=1)
        await self._flush()
        if row.start_date >= today:
            prior = await self.db.scalars(
                select(AssignmentChange)
                .join(
                    RespondentAssignment,
                    RespondentAssignment.id == AssignmentChange.assignment_id,
                )
                .where(
                    RespondentAssignment.respondent_id == row.respondent_id,
                    AssignmentChange.action == "superseded",
                )
            )
            for change in prior:
                if change.previous.get("successor") != str(row.id):
                    continue
                old = await self.db.get(RespondentAssignment, change.assignment_id)
                if snapshot(old) != change.current:
                    raise HTTPException(
                        409,
                        "Попереднє закріплення змінилося. Перевірте дати перед скасуванням.",
                    )
                earlier = snapshot(old)
                end = change.previous["end_date"]
                old_end = date.fromisoformat(end) if end else None
                await self._check_overlap(old, old.scopes, old_end)
                old.end_date, old.is_active = old_end, True
                self._audit(old, user, "restore", earlier, basis)
        self._audit(row, user, "end", previous, basis)
        await self.uow.commit()

    async def delete_assignment(self, assignment_id: UUID, current_user: User) -> None:
        row = await self._get_for_write(assignment_id, current_user)
        await self._end(row, current_user)


async def is_assigned_psychologist(
    uow: UnitOfWork, respondent_id: UUID, psychologist_id: UUID
) -> bool:
    return bool(
        await uow.assignments.get_all(
            respondent_id=respondent_id,
            psychologist_id=psychologist_id,
            active_only=True,
        )
    )
