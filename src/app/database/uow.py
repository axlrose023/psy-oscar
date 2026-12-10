from typing import Self

from sqlalchemy.ext.asyncio import AsyncSession

from app.api.modules.events.gateway import EventGateway, EventHistoryGateway
from app.api.modules.notifications.gateway import NotificationGateway
from app.api.modules.tasks.gateway import (
    TaskCommentGateway,
    TaskGateway,
    TaskHistoryGateway,
)
from app.api.modules.testing.gateway import (
    InterviewProtocolGateway,
    InterviewProtocolHistoryGateway,
    MethodicGateway,
    PpvCertificateGateway,
    PpvCertificateHistoryGateway,
    PpvProtocolGateway,
    PpvProtocolHistoryGateway,
    TestResultGateway,
    TestResultHistoryGateway,
)
from app.api.modules.users.gateway import RespondentAssignmentGateway, UserGateway


class UnitOfWork:
    users: UserGateway
    assignments: RespondentAssignmentGateway
    tasks: TaskGateway
    task_history: TaskHistoryGateway
    task_comments: TaskCommentGateway
    events: EventGateway
    event_history: EventHistoryGateway
    notifications: NotificationGateway
    methodics: MethodicGateway
    test_results: TestResultGateway
    test_result_history: TestResultHistoryGateway
    interview_protocols: InterviewProtocolGateway
    interview_protocol_history: InterviewProtocolHistoryGateway
    ppv_certificates: PpvCertificateGateway
    ppv_certificate_history: PpvCertificateHistoryGateway
    ppv_protocols: PpvProtocolGateway
    ppv_protocol_history: PpvProtocolHistoryGateway

    def __init__(self, session: AsyncSession):
        self.session = session
        self.users = UserGateway(session)
        self.assignments = RespondentAssignmentGateway(session)
        self.tasks = TaskGateway(session)
        self.task_history = TaskHistoryGateway(session)
        self.task_comments = TaskCommentGateway(session)
        self.events = EventGateway(session)
        self.event_history = EventHistoryGateway(session)
        self.notifications = NotificationGateway(session)
        self.methodics = MethodicGateway(session)
        self.test_results = TestResultGateway(session)
        self.test_result_history = TestResultHistoryGateway(session)
        self.interview_protocols = InterviewProtocolGateway(session)
        self.interview_protocol_history = InterviewProtocolHistoryGateway(session)
        self.ppv_certificates = PpvCertificateGateway(session)
        self.ppv_certificate_history = PpvCertificateHistoryGateway(session)
        self.ppv_protocols = PpvProtocolGateway(session)
        self.ppv_protocol_history = PpvProtocolHistoryGateway(session)

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc_val, exc_tb):
        if exc_type is not None:
            await self.rollback()
        await self.session.close()

    async def commit(self: Self):
        await self.session.commit()

    async def flush(self: Self):
        await self.session.flush()

    async def refresh(self: Self, instance: object):
        await self.session.refresh(instance)

    async def rollback(self: Self):
        await self.session.rollback()

    async def close(self: Self):
        await self.session.close()
