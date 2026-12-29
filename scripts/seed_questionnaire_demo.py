"""Populate only the dedicated local psy_oscar_demo database with synthetic data."""

import asyncio
import datetime
import uuid

import bcrypt
from sqlalchemy import select

from app.api.modules.testing.interactive.models import QuestionnaireVersion
from app.api.modules.testing.interactive.schema import (
    AssignAttempt,
    ImportVersion,
    ReviewAttempt,
    Revision,
    SaveAnswer,
    StartAttempt,
)
from app.api.modules.testing.interactive.service import QuestionnaireService
from app.api.modules.testing.models import Methodic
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
        service = QuestionnaireService(UnitOfWork(db))
        version = await db.scalar(
            select(QuestionnaireVersion).where(
                QuestionnaireVersion.code == "oscar-local-demo",
                QuestionnaireVersion.version == "1",
            )
        )
        if version is None:
            title = "Синтетичний бланк для локальної демонстрації"
            methodic = Methodic(name=title, category="custom")
            db.add(methodic)
            await db.flush()
            options = [{"value": "yes", "label": "Так"}, {"value": "no", "label": "Ні"}]
            imported = await service.import_version(ImportVersion(
                methodic_id=methodic.id,
                code="oscar-local-demo",
                version="1",
                title=title,
                source="Синтетичні дані для перевірки інтерфейсу",
                content={
                    "instructions": "Оберіть будь-яку відповідь у кожному прикладі.",
                    "requires_consent": True,
                    "questions": [
                        {"id": str(number), "text": f"Демонстраційний пункт {number}", "options": options}
                        for number in (1, 2)
                    ],
                },
                scoring={
                    "engine": "weighted_sum_v1",
                    "scales": [{"id": "demo", "label": "Технічна сума", "weights": {
                        "1": {"yes": 1}, "2": {"yes": 1},
                    }}],
                },
            ))
            version = await service.version(imported["id"])
        version.status = "published"
        await db.commit()
        for name in ("demo_respondent", "demo_result"):
            result = await service.assign(
                AssignAttempt(
                    version_id=version.id,
                    respondent_id=people[name].id,
                    request_id=uuid.uuid5(
                        uuid.NAMESPACE_URL, "psy-oscar-demo-synthetic:" + name
                    ),
                ),
                people["demo_psychologist"],
            )
            attempt_id = result["id"]
            if name == "demo_result" and result["status"] != "scored":
                started = await service.start(
                    attempt_id, people[name], StartAttempt(understood=True, consent=True)
                )
                revision = started["revision"]
                for q in version.content["questions"]:
                    answer = await service.answer(
                        attempt_id,
                        q["id"],
                        SaveAnswer(
                            revision=revision,
                            answer=q["options"][0]["value"],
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
