import asyncio
import datetime
import hashlib
import json
from collections import Counter
from uuid import UUID

from fastapi import HTTPException, status
from passlib.hash import pbkdf2_sha256
from sqlalchemy import func, or_, select, update
from sqlalchemy.exc import IntegrityError

from app.api.common.dates import kyiv_day
from app.api.common.scans import decode_scan
from app.api.common.utils import build_filters
from app.api.modules.auth.manager import AuthService
from app.api.modules.auth.services.passwords import password_matches
from app.api.modules.events.enums import ActivityType
from app.api.modules.events.models import Event
from app.api.modules.testing.models import InterviewProtocol, PpvCertificate, TestResult
from app.api.modules.users.enums import UserRole
from app.api.modules.users.gateway import matches_person
from app.api.modules.users.models import (
    CardDeletionRecord,
    RespondentAssignment,
    StaffAccessEvent,
    User,
    UserCourse,
    UserDiscipline,
    UserDocument,
    UserEducation,
    UserFamilyMember,
)
from app.api.modules.users.schema import (
    ChangePasswordRequest,
    CreateUserRequest,
    DirectoryOption,
    RespondentDirectoryOptions,
    UpdateUserProfileRequest,
    UserResponse,
    UsersPaginationParams,
    UsersPaginationResponse,
    WorkloadItem,
    WorkloadParams,
    WorkloadResponse,
)
from app.api.modules.users.services.open_work import outstanding
from app.api.modules.users.services.personnel import apply_fact
from app.api.modules.users.services.professional_access import (
    current_assignment,
    is_centre_leader,
    may_manage_staff,
    subordinate_ids,
)
from app.database.uow import UnitOfWork

_WORKLOAD_LIMIT = 1000
_TAX_NUMBER_CONFLICT = "КПС із таким ІПН уже існує. Перевірте також архівні картки."
_PROFILE_ASSIGNMENT_REQUIRED = "Для уточнення даних КПС потрібне чинне закріплення."


def _person_label(user: "User | None") -> str | None:
    """ПІБ людини для звітів; логін — лише як запасний варіант."""
    if user is None:
        return None
    full_name = " ".join(
        part for part in (user.last_name, user.first_name, user.patronymic) if part
    )
    return full_name or user.username


# Mapping: related entity name → model class
_RELATED_MODELS = {
    "family_members": UserFamilyMember,
    "education": UserEducation,
    "courses": UserCourse,
    "disciplines": UserDiscipline,
    "documents": UserDocument,
}


class UserService:
    def __init__(self, uow: UnitOfWork, auth_service: AuthService):
        self.uow = uow
        self.auth_service = auth_service

    # --- Helpers ---

    async def _get_user_or_404(self, user_id: UUID) -> User:
        user = await self.uow.users.get_by_id(user_id)
        if not user:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="User not found"
            )
        return user

    async def _get_detail_or_404(self, user_id: UUID) -> User:
        user = await self.uow.users.get_detail_by_id(user_id)
        if not user:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="User not found"
            )
        return user

    async def _ensure_can_edit(self, target_id: UUID, current_user: User) -> None:
        """Адмін — будь-кого; будь-хто — себе; психолог — ще й картки особового складу.

        Останнє прямо випливає з Інструкції: картку психологічного супроводу
        кандидата заповнює закріплений психолог, а не адміністратор системи.
        """
        if current_user.role == UserRole.admin or current_user.id == target_id:
            return
        if current_user.role == UserRole.psychologist:
            target = await self._get_user_or_404(target_id)
            if target.role == UserRole.respondent:
                return
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Ви можете редагувати свій профіль та картки особового складу",
        )

    async def _get_related_or_404(
        self, entity_name: str, entity_id: UUID, user_id: UUID
    ):
        model = _RELATED_MODELS[entity_name]
        result = await self.uow.session.execute(
            select(model).where(model.id == entity_id, model.user_id == user_id)
        )
        entity = result.scalar_one_or_none()
        if not entity:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"{entity_name} entry not found",
            )
        return entity

    # --- Users CRUD ---

    async def get_users(
        self,
        params: UsersPaginationParams,
        current_user: User,
    ) -> UsersPaginationResponse:
        pagination_data = params.model_dump(exclude_unset=True)
        pagination_data.pop("page_size", None)
        pagination_data.pop("page", None)
        search = pagination_data.pop("search", None)
        for key in ("departments", "psychologist_ids", "without_psychologist"):
            pagination_data.pop(key, None)

        managed = pagination_data.pop("managed_staff", False)
        filters = build_filters(User, pagination_data)
        if managed:
            area = await subordinate_ids(self.uow.session, current_user, kyiv_day())
            filters.append(User.role == UserRole.psychologist)
            if area is not None:
                filters.append(User.id.in_(area))
        if params.departments or params.psychologist_ids or params.without_psychologist:
            filters.append(User.role == UserRole.respondent)
        if params.departments:
            filters.append(
                User.department_key.in_(
                    [value.casefold() for value in params.departments]
                )
            )
        if params.psychologist_ids or params.without_psychologist:
            assignment = select(RespondentAssignment.id).where(
                RespondentAssignment.respondent_id == User.id, *current_assignment()
            )
            matches = []
            if params.psychologist_ids:
                matches.append(
                    assignment.where(
                        RespondentAssignment.psychologist_id.in_(
                            params.psychologist_ids
                        )
                    ).exists()
                )
            if params.without_psychologist:
                matches.append(~assignment.exists())
            filters.append(or_(*matches))
        if search and (term := " ".join(search.split())):
            filters.append(matches_person(term))

        users = await self.uow.users.get_all(
            limit=params.page_size,
            offset=params.offset,
            filters=filters,
        )
        total = await self.uow.users.get_total_count(filters)
        editable = await self._editable_respondents(users, current_user)
        return UsersPaginationResponse(
            total=total,
            items=[
                UserResponse.model_validate(person).model_copy(
                    update={"can_edit_respondent": person.id in editable}
                )
                for person in users
            ],
            page=params.page,
            page_size=params.page_size,
        )

    async def get_user_by_id(self, user_id: UUID) -> User:
        return await self._get_detail_or_404(user_id)

    async def _editable_respondents(self, people, actor):
        person_ids = {
            person.id for person in people
            if person.role == UserRole.respondent and not person.is_archived
        }
        if not person_ids:
            return set()
        if actor.role == UserRole.admin:
            return person_ids
        if actor.role != UserRole.psychologist:
            return set()
        db = self.uow.session
        area = await subordinate_ids(db, actor, kyiv_day())
        if area is None:
            return person_ids
        return set(await db.scalars(
            select(RespondentAssignment.respondent_id).where(
                RespondentAssignment.respondent_id.in_(person_ids),
                RespondentAssignment.psychologist_id.in_(area | {actor.id}),
                *current_assignment(),
            )
        ))

    async def get_user_for_editor(self, user_id: UUID, actor: User) -> User:
        person = await self._get_detail_or_404(user_id)
        person.can_edit_respondent = bool(await self._editable_respondents([person], actor))
        return person

    async def respondent_directory_options(
        self, current_user: User, include_inactive: bool
    ) -> RespondentDirectoryOptions:
        respondents = [User.role == UserRole.respondent]
        if not include_inactive:
            respondents.extend([User.is_active.is_(True), User.is_archived.is_(False)])
        departments = await self.uow.session.execute(
            select(User.department_key, func.min(User.department).label("name"))
            .where(*respondents, User.department_key.is_not(None))
            .group_by(User.department_key)
            .order_by("name", User.department_key)
        )
        assigned = (
            select(RespondentAssignment.psychologist_id)
            .join(User, User.id == RespondentAssignment.respondent_id)
            .where(*respondents, *current_assignment())
        )
        staff = await self.uow.session.scalars(
            select(User)
            .where(
                or_(
                    (User.role == UserRole.psychologist) & User.is_archived.is_(False),
                    User.id.in_(assigned),
                    User.id == current_user.id,
                )
            )
            .order_by(User.last_name, User.first_name, User.username, User.id)
        )
        named_staff = [(user, _person_label(user) or user.username) for user in staff]
        name_counts = Counter(name for _, name in named_staff)
        return RespondentDirectoryOptions(
            departments=[
                DirectoryOption(value=key, label=name) for key, name in departments
            ],
            psychologists=[
                DirectoryOption(
                    value=str(user.id),
                    label=(
                        f"{name} ({user.username})" if name_counts[name] > 1 else name
                    )
                    + (
                        " · архів"
                        if user.is_archived
                        else " · неактивний"
                        if not user.is_active
                        else ""
                    ),
                )
                for user, name in named_staff
            ],
        )

    async def create_user(self, request: CreateUserRequest, current_user: User) -> User:
        if request.registration is not None:
            return await self._register_respondent(request, current_user)

        filters = build_filters(User, {"username": request.username})
        existing = await self.uow.users.get_all(limit=1, offset=0, filters=filters)
        if existing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Логін '{request.username}' вже використовується",
            )
        # психолог заводить лише особовий склад; психологів і адмінів створює адміністратор
        role = request.role
        if current_user.role != UserRole.admin:
            role = UserRole.respondent
        hashed_password = await asyncio.to_thread(
            self.auth_service.hash_password, request.password
        )
        user = User(
            username=request.username,
            password=hashed_password,
            role=role,
            is_active=True,
        )
        await self.uow.users.create(user)
        await self.uow.commit()
        return user

    async def _register_respondent(self, request: CreateUserRequest, actor: User) -> User:
        registration = request.registration
        assert registration is not None
        if request.role != UserRole.respondent:
            raise HTTPException(422, "Первинна реєстрація КПС доступна для респондента")
        data = registration.profile.model_dump(exclude_unset=True)
        if data.pop("rating", None) is not None:
            raise HTTPException(422, "Рейтинг психолога не належить до КПС")
        for field in ("last_name", "first_name"):
            data[field] = (data.get(field) or "").strip()
        if not data["last_name"] or not data["first_name"]:
            raise HTTPException(422, "Вкажіть прізвище та ім’я респондента")
        tax_number = (data.get("tax_number") or "").strip() or None
        data["tax_number"] = tax_number
        department = data.get("department")
        data["department_key"] = department.casefold() if department else None
        actor_id = actor.id
        db = self.uow.session
        payload = json.dumps(
            request.model_dump(mode="json", exclude_unset=True), sort_keys=True
        ).encode()
        # Keep an immutable verifier of the submitted data, including credentials.
        # Later profile edits and password changes have no effect on a replay.
        digest = hashlib.sha256(payload).hexdigest()

        async def registered():
            existing = await db.get(User, registration.request_id)
            if existing is None:
                return None
            if (
                existing.registration_actor_id != actor_id
                or existing.role != UserRole.respondent
                or existing.is_archived
                or not existing.is_active
            ):
                raise HTTPException(409, "Цей запит на реєстрацію вже використано")
            if not existing.registration_fingerprint or not await asyncio.to_thread(
                pbkdf2_sha256.verify, digest, existing.registration_fingerprint
            ):
                raise HTTPException(409, {
                    "message": "КПС уже створено з іншими даними або початковий запит недоступний. Звірте збережену картку.",
                    "saved_respondent_id": str(existing.id),
                })
            return existing

        if existing := await registered():
            return existing

        hashed_password = await asyncio.to_thread(
            self.auth_service.hash_password, request.password
        )
        fingerprint = await asyncio.to_thread(
            pbkdf2_sha256.using(rounds=600_000).hash, digest
        )
        person = User(
            id=registration.request_id,
            registration_fingerprint=fingerprint,
            registration_actor_id=actor_id,
            username=request.username,
            password=hashed_password,
            role=UserRole.respondent,
            is_active=True,
        )
        try:
            await self.uow.users.create(person)
            await apply_fact(db, person, actor, data, registration.profile.category_fact)
            await self.uow.users.update(person, data)
            await self.uow.commit()
        except IntegrityError as exc:
            await self.uow.rollback()
            if existing := await registered():
                return existing
            await self._check_tax_conflict(tax_number, registration.request_id, exc)
            if await db.scalar(select(User.id).where(User.username == request.username)):
                raise HTTPException(409, "Логін уже використовується") from exc
            raise
        return person

    async def _check_tax_conflict(self, tax_number, user_id, exc):
        if tax_number and await self.uow.session.scalar(
            select(User.id).where(User.tax_number == tax_number, User.id != user_id)
        ):
            raise HTTPException(409, _TAX_NUMBER_CONFLICT) from exc

    # --- Birthdays ---

    async def get_birthdays(self, current_user: User, days: int = 30) -> list:
        today = kyiv_day()
        upcoming = {}
        for offset in range(days + 1):
            day = today + datetime.timedelta(days=offset)
            upcoming.setdefault(day.month * 100 + day.day, day)

        birthday_key = func.extract("month", User.birth_date) * 100 + func.extract(
            "day", User.birth_date
        )
        query = select(
            User.id,
            User.username,
            User.last_name,
            User.first_name,
            User.patronymic,
            User.military_rank,
            User.birth_date,
        ).where(
            User.role == UserRole.respondent,
            User.is_active.is_(True),
            User.is_archived.is_(False),
            birthday_key.in_(upcoming),
        )
        staff = await subordinate_ids(self.uow.session, current_user, today)
        if staff is not None:
            roster = select(RespondentAssignment.respondent_id).where(
                RespondentAssignment.psychologist_id.in_(staff | {current_user.id}),
                *current_assignment(today),
            )
            query = query.where(User.id.in_(roster))
        result = []
        for row in (await self.uow.session.execute(query)).mappings():
            birth = row["birth_date"]
            anniversary = upcoming[birth.month * 100 + birth.day]
            result.append(
                {
                    **row,
                    "birthday_on": anniversary,
                    "days_until": (anniversary - today).days,
                }
            )
        return sorted(
            result,
            key=lambda row: (
                row["days_until"],
                row["last_name"] or "",
                row["first_name"] or "",
                row["username"],
            ),
        )

    # --- Profile ---

    async def update_profile(
        self, user_id: UUID, request: UpdateUserProfileRequest, current_user: User
    ) -> User:
        user = await self._get_user_or_404(user_id)
        data = request.model_dump(exclude_unset=True)
        rating_only = set(data) == {"rating"} and user.role != UserRole.respondent
        if not (
            rating_only
            and await may_manage_staff(self.uow.session, current_user, user.id)
        ):
            await self._ensure_can_edit(user_id, current_user)
        if user.role == UserRole.respondent and current_user.role != UserRole.respondent:
            # Assignment changes acquire the same lock before applying a revocation.
            await self.uow.session.refresh(user, with_for_update=True)
            if not await self._editable_respondents([user], current_user):
                raise HTTPException(403, _PROFILE_ASSIGNMENT_REQUIRED)
        if "rating" in data:
            # The previous client sends the entire profile even when only a phone changed.
            if data["rating"] == user.rating:
                data.pop("rating")
            elif user.role == UserRole.respondent or not await may_manage_staff(
                self.uow.session, current_user, user.id
            ):
                raise HTTPException(
                    403, "Рейтинг психолога змінює керівник його підрозділу"
                )
        await apply_fact(
            self.uow.session, user, current_user, data, request.category_fact
        )
        if "department" in data:
            if (
                user.role != UserRole.respondent
                or current_user.role == UserRole.respondent
            ):
                raise HTTPException(
                    403, "Підрозділ респондента змінює психолог або адміністратор"
                )
            data["department_key"] = (
                data["department"].casefold() if data["department"] else None
            )
        if not data:
            return await self._get_detail_or_404(user_id)
        try:
            await self.uow.users.update(user, data)
            await self.uow.commit()
        except IntegrityError as exc:
            await self.uow.rollback()
            await self._check_tax_conflict(data.get("tax_number"), user_id, exc)
            raise
        return await self.get_user_for_editor(user_id, current_user)

    async def change_password(
        self, current_user: User, request: ChangePasswordRequest
    ) -> None:
        user = await self._get_user_or_404(current_user.id)
        old_digest = user.password
        if not await password_matches(request.old_password, old_digest):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Неправильний поточний пароль.",
            )
        hashed = await asyncio.to_thread(
            self.auth_service.hash_password, request.new_password
        )
        saved = await self.uow.session.scalar(
            update(User)
            .where(User.id == user.id, User.password == old_digest)
            .values(password=hashed, login_failures=0, login_blocked_until=None)
            .returning(User.id)
        )
        if saved is None:
            raise HTTPException(409, "Пароль уже змінено. Введіть актуальний пароль.")
        await self.uow.commit()

    # --- Related entities CRUD ---

    async def add_related(
        self, entity_name: str, user_id: UUID, data: dict, current_user: User
    ):
        await self._ensure_can_edit(user_id, current_user)
        await self._get_user_or_404(user_id)
        model = _RELATED_MODELS[entity_name]
        entity = model(user_id=user_id, **data)
        self.uow.session.add(entity)
        await self.uow.commit()
        await self.uow.refresh(entity)
        return entity

    async def get_related_list(self, entity_name: str, user_id: UUID):
        await self._get_user_or_404(user_id)
        model = _RELATED_MODELS[entity_name]
        result = await self.uow.session.execute(
            select(model).where(model.user_id == user_id)
        )
        return result.scalars().all()

    async def update_related(
        self,
        entity_name: str,
        user_id: UUID,
        entity_id: UUID,
        data: dict,
        current_user: User,
    ):
        await self._ensure_can_edit(user_id, current_user)
        entity = await self._get_related_or_404(entity_name, entity_id, user_id)
        for key, value in data.items():
            setattr(entity, key, value)
        await self.uow.commit()
        await self.uow.refresh(entity)
        return entity

    async def delete_related(
        self,
        entity_name: str,
        user_id: UUID,
        entity_id: UUID,
        current_user: User,
        protocol=None,
    ) -> None:
        await self._ensure_can_edit(user_id, current_user)
        target = await self._get_user_or_404(user_id)
        if target.role == UserRole.respondent:
            if not is_centre_leader(current_user):
                raise HTTPException(
                    403, "Видалення запису КПС оформлює уповноважений керівник"
                )
            if not protocol or protocol.signed_on > kyiv_day():
                raise HTTPException(
                    422, "Потрібні номер, дата, склад комісії та підписаний протокол"
                )
            scan, mime = decode_scan(protocol.scan)
            await self.uow.session.refresh(target, with_for_update=True)
            prior = await self.uow.session.scalar(
                select(CardDeletionRecord).where(
                    CardDeletionRecord.person_id == user_id,
                    CardDeletionRecord.collection == entity_name,
                    CardDeletionRecord.entry_id == entity_id,
                )
            )
            if prior:
                await self.uow.session.refresh(prior, ["scan"])
                if (
                    prior.actor_id,
                    prior.signed_on,
                    prior.number,
                    prior.commission,
                    prior.scan,
                ) == (
                    current_user.id,
                    protocol.signed_on,
                    protocol.number,
                    protocol.commission,
                    scan,
                ):
                    return
                raise HTTPException(409, "Запис уже вилучено за іншим протоколом")
            self.uow.session.add(
                CardDeletionRecord(
                    person_id=user_id,
                    actor_id=current_user.id,
                    collection=entity_name,
                    entry_id=entity_id,
                    signed_on=protocol.signed_on,
                    number=protocol.number,
                    commission=protocol.commission,
                    scan=scan,
                    mime=mime,
                )
            )
        entity = await self._get_related_or_404(entity_name, entity_id, user_id)
        await self.uow.session.delete(entity)
        await self.uow.commit()

    async def archive_user(self, user_id: UUID, current_user: User) -> User:
        user = await self._get_user_or_404(user_id)
        if current_user.role != UserRole.admin and user.role != UserRole.respondent:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Архівувати психологів може лише адміністратор",
            )
        if user.is_archived:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="User is already archived",
            )
        await self.uow.session.refresh(user, with_for_update=True)
        if user.role == UserRole.respondent:
            preview = await outstanding(self.uow, user, current_user)
            if not preview["can_archive"]:
                raise HTTPException(
                    409,
                    "Є відкрита робота. Перевірте прийоми, плани й справи перед архівуванням КПС.",
                )
        self.uow.session.add(
            StaffAccessEvent(
                user_id=user.id,
                actor_id=current_user.id,
                action="archived",
                occurred_at=datetime.datetime.now(datetime.UTC),
            )
        )
        user.session_version += 1
        user.is_archived = True
        user.is_active = False
        await self.uow.commit()
        return await self._get_user_or_404(user_id)

    # --- Workload ---

    async def get_psychologist_workload(
        self, user_id: UUID, params: WorkloadParams
    ) -> WorkloadResponse:
        await self._get_user_or_404(user_id)

        def date_field_filters(model, date_field: str) -> dict[str, object]:
            filters = {"psychologist_id": user_id}
            if params.date_from:
                filters[f"{date_field}__gte"] = params.date_from
            if params.date_to:
                filters[f"{date_field}__lte"] = params.date_to
            return filters

        events = await self.uow.events.get_all(
            limit=_WORKLOAD_LIMIT,
            offset=0,
            filters=build_filters(Event, date_field_filters(Event, "date")),
        )
        test_results = await self.uow.test_results.get_all(
            limit=_WORKLOAD_LIMIT,
            offset=0,
            filters=build_filters(
                TestResult, date_field_filters(TestResult, "test_date")
            ),
        )
        interviews = await self.uow.interview_protocols.get_all(
            limit=_WORKLOAD_LIMIT,
            offset=0,
            filters=build_filters(
                InterviewProtocol,
                date_field_filters(InterviewProtocol, "interview_date"),
            ),
        )
        certificates = await self.uow.ppv_certificates.get_all(
            limit=_WORKLOAD_LIMIT,
            offset=0,
            filters=build_filters(
                PpvCertificate, date_field_filters(PpvCertificate, "certificate_date")
            ),
        )

        items: list[WorkloadItem] = []

        for event in events:
            items.append(
                WorkloadItem(
                    item_type="event",
                    date=event.date,
                    activity_type=event.activity_type.value,
                    respondent_name=event.respondent_name,
                    summary=event.content,
                )
            )

        for result in test_results:
            items.append(
                WorkloadItem(
                    item_type="test_result",
                    date=result.test_date,
                    activity_type=result.activity_type.value,
                    respondent_name=_person_label(result.respondent),
                    summary=result.methodic.name if result.methodic else None,
                )
            )

        for interview in interviews:
            items.append(
                WorkloadItem(
                    item_type="interview",
                    date=interview.interview_date,
                    activity_type=interview.activity_type.value,
                    respondent_name=_person_label(interview.respondent),
                    summary="Психодіагностична бесіда",
                )
            )

        for certificate in certificates:
            items.append(
                WorkloadItem(
                    item_type="certificate",
                    date=certificate.certificate_date,
                    activity_type=ActivityType.PPV.value,
                    respondent_name=_person_label(certificate.respondent),
                    summary="Довідка про результати ППВ",
                )
            )

        if params.sort == "date_asc":
            items.sort(key=lambda i: i.date)
        elif params.sort == "activity_type":
            items.sort(key=lambda i: (i.activity_type or "", i.date), reverse=False)
        else:
            items.sort(key=lambda i: i.date, reverse=True)

        return WorkloadResponse(total=len(items), items=items)
