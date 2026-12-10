"""Populate only the dedicated local psy_oscar_demo database with synthetic data."""

import asyncio
import datetime
import uuid

import bcrypt
from sqlalchemy import select

from app.api.modules.testing.interactive.models import QuestionnaireVersion
from app.api.modules.testing.interactive.schema import (
    AssignAttempt,
    ReviewAttempt,
    Revision,
    SaveAnswer,
)
from app.api.modules.testing.interactive.service import QuestionnaireService
from app.api.modules.users.models import RespondentAssignment, User
from app.database.engine import SessionFactory, engine
from app.database.uow import UnitOfWork
from app.settings import get_config


async def main():
    config = get_config()
    if config.env != "local" or config.postgres.db != "psy_oscar_demo":
        raise SystemExit(
            "This script only operates on the local psy_oscar_demo database"
        )
    async with SessionFactory() as db:
        people = {}
        for name, role, first in [
            ("demo_admin", "admin", "Адміністратор"),
            ("demo_psychologist", "psychologist", "Психолог"),
            ("demo_respondent", "respondent", "Респондент"),
            ("demo_result", "respondent", "Приклад результату"),
        ]:
            u = await db.scalar(select(User).where(User.username == name))
            if u is None:
                u = User(
                    username=name,
                    password=bcrypt.hashpw(b"demo12345", bcrypt.gensalt()).decode(),
                    role=role,
                    last_name="Демо",
                    first_name=first,
                    is_active=True,
                )
                db.add(u)
                await db.flush()
            people[name] = u
        for name in ("demo_respondent", "demo_result"):
            existing = await db.scalar(
                select(RespondentAssignment).where(
                    RespondentAssignment.respondent_id == people[name].id,
                    RespondentAssignment.psychologist_id
                    == people["demo_psychologist"].id,
                )
            )
            if existing is None:
                db.add(
                    RespondentAssignment(
                        respondent_id=people[name].id,
                        psychologist_id=people["demo_psychologist"].id,
                        assigned_by_id=people["demo_admin"].id,
                        start_date=datetime.date(2026, 1, 1),
                        scopes=["ppv"],
                        is_active=True,
                        reason="Локальна демонстрація на синтетичних даних",
                    )
                )
        v = await db.scalar(
            select(QuestionnaireVersion).where(
                QuestionnaireVersion.code == "mbdo",
                QuestionnaireVersion.version == "source-2026-10-draft-2",
            )
        )
        if v is None:
            raise SystemExit("Run alembic upgrade head first")
        # This activation is solely for demonstrating the interface, not methodological approval.
        v.status = "published"
        await db.commit()
        service = QuestionnaireService(UnitOfWork(db))
        for name in ("demo_respondent", "demo_result"):
            result = await service.assign(
                AssignAttempt(
                    version_id=v.id,
                    respondent_id=people[name].id,
                    request_id=uuid.uuid5(
                        uuid.NAMESPACE_URL, "psy-oscar-demo-mbdo-2:" + name
                    ),
                    norm_group="male",
                ),
                people["demo_psychologist"],
            )
            attempt_id = result["id"]
            if name == "demo_result" and result["status"] != "scored":
                started = await service.start(attempt_id, people[name])
                revision = started["revision"]
                for q in v.content["questions"]:
                    answer = await service.answer(
                        attempt_id,
                        q["id"],
                        SaveAnswer(
                            revision=revision,
                            answer="true" if int(q["id"]) % 2 else "false",
                        ),
                        people[name],
                    )
                    revision = answer["revision"]
                finished = await service.submit(
                    attempt_id, Revision(revision=revision), people[name]
                )
                await service.review(
                    attempt_id,
                    ReviewAttempt(
                        revision=finished["revision"],
                        conclusion="Демонстраційний приклад на штучних відповідях. Не є психологічним висновком щодо реальної людини.",
                    ),
                    people["demo_psychologist"],
                )
            print(name, "attempt", attempt_id)
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
