from datetime import UTC, datetime

from dishka import FromDishka
from dishka.integrations.taskiq import inject
from sqlalchemy import select

from app.api.modules.testing.interactive.models import QuestionnaireAttempt
from app.api.modules.testing.interactive.service import QuestionnaireService
from app.api.modules.users.models import User
from app.database.uow import UnitOfWork
from app.tiq import broker


@broker.task(
    task_name="app.tasks.questionnaires:finish_timed_attempts",
    schedule=[{"cron": "* * * * *"}],
)
@inject
async def finish_timed_attempts(uow: FromDishka[UnitOfWork]):
    pending = (
        await uow.session.execute(
            select(QuestionnaireAttempt.id, QuestionnaireAttempt.respondent_id)
            .where(
                QuestionnaireAttempt.status == "in_progress",
                QuestionnaireAttempt.deadline_at <= datetime.now(UTC),
            )
            .order_by(QuestionnaireAttempt.deadline_at)
            .limit(200)
        )
    ).all()
    service = QuestionnaireService(uow)
    for attempt_id, respondent_id in pending:
        person = await uow.session.get(User, respondent_id)
        if person:
            await service.get(attempt_id, person)
