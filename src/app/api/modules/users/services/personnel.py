from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import select

from app.api.common.dates import kyiv_day
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import PersonnelCategoryFact, User
from app.settings import get_config


def check_category_rollout(new, old=None):
    if (
        new in ("candidate", "discharged")
        and new != old
        and not get_config().extended_categories_enabled
    ):
        raise HTTPException(409, "Нові категорії ще не ввімкнено")


async def apply_fact(db, person, actor, data, command):
    """Run after profile authorization and under the same record lock as the update."""
    data.pop("category_fact", None)
    if not command and not {"personnel_category", "family_relation"}.intersection(data):
        return
    check_category_rollout(data.get("personnel_category"), person.personnel_category)
    if person.role != UserRole.respondent:
        if command or data.pop("family_relation", None):
            raise HTTPException(422, "Кадровий факт належить до КПС респондента")
        return
    await db.refresh(person, with_for_update=True)
    new = data.get("personnel_category", person.personnel_category)
    relation = (
        data.get("family_relation", person.family_relation) or ""
    ).strip() or None
    if new != "family":
        if data.get("family_relation"):
            raise HTTPException(422, "Родинний зв’язок заповнюють для члена сім’ї")
        relation = None
    changed = (person.personnel_category, person.family_relation) != (new, relation)
    if actor.role == UserRole.respondent and (changed or command):
        raise HTTPException(
            403, "Категорію КПС реєструє працівник із правом редагування"
        )
    if command:
        previous = await db.get(PersonnelCategoryFact, command.request_id)
        if previous:
            if (
                previous.person_id,
                previous.author_id,
                previous.category,
                previous.relation,
                previous.effective,
                previous.basis,
                previous.first_contract,
                previous.revision,
            ) != (
                person.id,
                actor.id,
                new,
                relation,
                command.effective,
                command.basis,
                command.first_contract,
                command.revision + 1,
            ):
                raise HTTPException(409, "Ідентифікатор вже використано")
            data.pop("personnel_category", None)
            data.pop("family_relation", None)
            return
    if not changed and not command:
        return
    if person.is_archived or (new == "family" and not relation):
        raise HTTPException(422, "Перевірте стан КПС і родинний зв’язок")
    if not command and (person.category_revision or person.personnel_category):
        raise HTTPException(
            422, "Для зміни вкажіть дату, підставу і поточну редакцію КПС"
        )
    if command:
        if command.revision != person.category_revision:
            raise HTTPException(409, "Категорію вже змінено. Оновіть картку.")
        if command.first_contract and new != "contract":
            raise HTTPException(
                422,
                "Перший контракт підтверджують для категорії військовослужбовця за контрактом",
            )
        if not changed and not command.first_contract:
            return
    if (
        command
        and command.first_contract
        and await db.scalar(
            select(PersonnelCategoryFact.id)
            .where(
                PersonnelCategoryFact.person_id == person.id,
                PersonnelCategoryFact.first_contract.is_(True),
            )
            .limit(1)
        )
    ):
        raise HTTPException(409, "Перший контракт уже зареєстровано")
    last = await db.scalar(
        select(PersonnelCategoryFact.effective)
        .where(
            PersonnelCategoryFact.person_id == person.id,
            PersonnelCategoryFact.basis != "Первинне заповнення КПС",
        )
        .order_by(PersonnelCategoryFact.revision.desc())
        .limit(1)
    )
    day = command.effective if command else kyiv_day()
    if day > kyiv_day() or (last and day < last):
        raise HTTPException(422, "Дата має бути між попереднім фактом і сьогодні")
    revision = person.category_revision + 1
    db.add(
        PersonnelCategoryFact(
            id=command.request_id if command else uuid4(),
            person_id=person.id,
            author_id=actor.id,
            revision=revision,
            previous=person.personnel_category,
            category=new,
            relation=relation,
            effective=day,
            basis=command.basis if command else "Первинне заповнення КПС",
            first_contract=bool(command and command.first_contract),
        )
    )
    data.update(
        personnel_category=new, family_relation=relation, category_revision=revision
    )


async def facts(db, pid, actor):
    from app.api.modules.testing.services.report_access import person_scopes
    from app.api.modules.users.services.professional_access import is_centre_leader

    visible = (
        select(PersonnelCategoryFact, User)
        .join(User, User.id == PersonnelCategoryFact.author_id)
        .where(PersonnelCategoryFact.person_id == pid)
    )
    if not is_centre_leader(actor) and not await person_scopes(db, actor, pid):
        visible = visible.where(PersonnelCategoryFact.author_id == actor.id)
    return [
        {
            "revision": r.revision,
            "previous": r.previous,
            "category": r.category,
            "related": r.relation,
            "effective": r.effective,
            "basis": r.basis,
            "first_contract": r.first_contract,
            "author": author.last_name or author.username,
            "recorded_at": r.recorded_at,
        }
        for r, author in await db.execute(
            visible.order_by(PersonnelCategoryFact.revision.desc())
        )
    ]
