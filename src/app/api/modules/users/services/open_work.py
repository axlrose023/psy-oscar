"""Outstanding obligations before a card or professional account is archived."""

from fastapi import HTTPException
from sqlalchemy import select

from app.api.common.dates import kyiv_day
from app.api.modules.adaptation.models import AdaptationPeriod
from app.api.modules.care.access import calendar_person_name
from app.api.modules.care.models import CarePlan
from app.api.modules.events.enums import ActivityType, EventStatus
from app.api.modules.events.models import Event, EventAssignee
from app.api.modules.selection.models import SelectionCase
from app.api.modules.tasks.enums import TaskStatus
from app.api.modules.tasks.models import Task, TaskAssignee
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.api.modules.users.services.professional_access import subordinate_ids


async def outstanding(uow, target, actor):
    person = target.role == UserRole.respondent
    area = await subordinate_ids(uow.session, actor, kyiv_day())
    if (
        not person
        and actor.role != UserRole.admin
        and area is not None
        and target.id not in area
    ):
        raise HTTPException(403, "Потрібні повноваження керівника")
    assignments = (
        await uow.assignments.get_all(psychologist_id=actor.id, active_only=True)
        if area is not None
        else []
    )
    assigned = {
        (row.respondent_id, scope) for row in assignments for scope in row.scopes
    }
    items, restricted = [], False
    # The calendar performer, case owner and plan owner keep their original identities.
    sources = [
        (
            "Справа ППВ",
            select(
                SelectionCase.id,
                SelectionCase.owner_id,
                SelectionCase.respondent_id,
                SelectionCase.opened,
            ).where(
                SelectionCase.state.in_(("open", "paused")),
                (SelectionCase.respondent_id if person else SelectionCase.owner_id)
                == target.id,
            ),
            lambda key, pid: f"/selection/{key}",
        ),
        (
            "Активний план допомоги",
            select(
                CarePlan.id,
                CarePlan.primary_id,
                CarePlan.respondent_id,
                calendar_person_name().label("person_name"),
            )
            .join(User, User.id == CarePlan.respondent_id)
            .where(
                CarePlan.state == "active",
                (CarePlan.respondent_id if person else CarePlan.primary_id)
                == target.id,
            ),
            lambda key, pid: f"/care/plans/{key}",
        ),
        (
            "Період адаптації",
            select(
                AdaptationPeriod.id,
                AdaptationPeriod.psychologist_id,
                AdaptationPeriod.respondent_id,
            ).where(
                AdaptationPeriod.closed.is_(False),
                (
                    AdaptationPeriod.respondent_id
                    if person
                    else AdaptationPeriod.psychologist_id
                )
                == target.id,
            ),
            lambda key, pid: f"/adaptation/periods/{key}",
        ),
        (
            "Прийом",
            select(
                Event.id, Event.psychologist_id, Event.respondent_id, Event.date
            ).where(
                Event.activity_type == ActivityType.AID,
                Event.is_archived.is_(False),
                Event.status.notin_((EventStatus.CANCELLED, EventStatus.COMPLETED)),
                Event.respondent_id == target.id
                if person
                else (Event.psychologist_id == target.id)
                | Event.assignees.any(EventAssignee.user_id == target.id),
            ),
            lambda key, pid: f"/care/visits/{key}",
        ),
    ]
    if not person:
        sources.append(
            (
                "Поручення",
                select(Task.id, TaskAssignee.user_id, Task.id, Task.deadline)
                .join(TaskAssignee, TaskAssignee.task_id == Task.id)
                .where(
                    TaskAssignee.user_id == target.id,
                    Task.status != TaskStatus.COMPLETED,
                ),
                lambda key, pid: "/tasks",
            )
        )
    for title, query, link in sources:
        for record in await uow.session.execute(query):
            key, owner, pid = record[:3]
            scope = "ppv" if title == "Справа ППВ" else "pss"
            own = owner == actor.id and (
                title == "Поручення" or (pid, scope) in assigned
            )
            if area is not None and not own and owner not in area:
                restricted = True
                continue
            destination = link(key, pid)
            is_plan = title == "Активний план допомоги"
            if not own and (is_plan or title == "Період адаптації"):
                kind = "plans" if is_plan else "periods"
                destination = f"/responsibility/{kind}/{key}"
            items.append(
                {
                    "id": key,
                    "title": title,
                    "owner_id": owner,
                    "date": record[3] if len(record) > 3 and not is_plan else None,
                    **({"person": record.person_name} if is_plan and not person else {}),
                    "href": destination,
                }
            )
    return {
        "items": items,
        "restricted": restricted,
        "can_archive": not (items or restricted)
        if person
        else actor.role == UserRole.admin,
    }
