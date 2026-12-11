from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import BinaryExpression, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from app.api.modules.testing.models import (
    InterviewProtocol,
    InterviewProtocolHistory,
    Methodic,
    PpvCertificate,
    PpvCertificateHistory,
    PpvProtocol,
    PpvProtocolHistory,
    TestResult,
    TestResultHistory,
)


class MethodicGateway:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create(self, methodic: Methodic) -> Methodic:
        self.session.add(methodic)
        await self.session.flush()
        return methodic

    async def get_by_id(self, methodic_id: UUID) -> Methodic | None:
        stmt = select(Methodic).where(Methodic.id == methodic_id)
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def get_all(self, active_only: bool = True) -> Sequence[Methodic]:
        stmt = select(Methodic).order_by(Methodic.category, Methodic.name)
        if active_only:
            stmt = stmt.where(Methodic.is_active.is_(True))
        result = await self.session.execute(stmt)
        return result.scalars().all()


class TestResultGateway:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create(self, test_result: TestResult) -> TestResult:
        self.session.add(test_result)
        await self.session.flush()
        return test_result

    async def get_by_id(self, test_result_id: UUID) -> TestResult | None:
        stmt = (
            select(TestResult)
            .options(
                joinedload(TestResult.respondent),
                joinedload(TestResult.psychologist),
                joinedload(TestResult.methodic),
            )
            .where(TestResult.id == test_result_id)
            # після зміни methodic_id звʼязана методика має перечитатись
            .execution_options(populate_existing=True)
        )
        result = await self.session.execute(stmt)
        return result.unique().scalar_one_or_none()

    async def get_all(
        self,
        limit: int,
        offset: int,
        filters: list[BinaryExpression],
    ) -> Sequence[TestResult]:
        stmt = (
            select(TestResult)
            .options(
                joinedload(TestResult.respondent),
                joinedload(TestResult.psychologist),
                joinedload(TestResult.methodic),
            )
            .filter(*filters)
            .order_by(TestResult.test_date.desc(), TestResult.created_at.desc(), TestResult.id.desc())
            .offset(offset)
            .limit(limit)
        )
        result = await self.session.execute(stmt)
        return result.unique().scalars().all()

    async def get_total_count(self, filters: list[BinaryExpression]) -> int:
        stmt = select(func.count()).select_from(TestResult).where(*filters)
        result = await self.session.execute(stmt)
        return result.scalar()

    async def delete(self, test_result: TestResult) -> None:
        await self.session.delete(test_result)
        await self.session.flush()


class InterviewProtocolGateway:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create(self, interview: InterviewProtocol) -> InterviewProtocol:
        self.session.add(interview)
        await self.session.flush()
        return interview

    async def get_by_id(self, interview_id: UUID) -> InterviewProtocol | None:
        stmt = (
            select(InterviewProtocol)
            .options(
                joinedload(InterviewProtocol.respondent),
                joinedload(InterviewProtocol.psychologist),
            )
            .where(InterviewProtocol.id == interview_id)
            .execution_options(populate_existing=True)
        )
        result = await self.session.execute(stmt)
        return result.unique().scalar_one_or_none()

    async def get_all(
        self,
        limit: int,
        offset: int,
        filters: list[BinaryExpression],
    ) -> Sequence[InterviewProtocol]:
        stmt = (
            select(InterviewProtocol)
            .options(
                joinedload(InterviewProtocol.respondent),
                joinedload(InterviewProtocol.psychologist),
            )
            .filter(*filters)
            .order_by(InterviewProtocol.interview_date.desc(), InterviewProtocol.created_at.desc(), InterviewProtocol.id.desc())
            .offset(offset)
            .limit(limit)
        )
        result = await self.session.execute(stmt)
        return result.unique().scalars().all()

    async def get_total_count(self, filters: list[BinaryExpression]) -> int:
        stmt = select(func.count()).select_from(InterviewProtocol).where(*filters)
        result = await self.session.execute(stmt)
        return result.scalar()

    async def delete(self, interview: InterviewProtocol) -> None:
        await self.session.delete(interview)
        await self.session.flush()


class TestResultHistoryGateway:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create(self, history: TestResultHistory) -> TestResultHistory:
        self.session.add(history)
        await self.session.flush()
        return history

    async def get_by_test_result_id(self, test_result_id: UUID) -> Sequence[TestResultHistory]:
        stmt = (
            select(TestResultHistory)
            .options(joinedload(TestResultHistory.changed_by))
            .where(TestResultHistory.test_result_id == test_result_id)
            .order_by(TestResultHistory.created_at.desc())
        )
        result = await self.session.execute(stmt)
        return result.unique().scalars().all()


class InterviewProtocolHistoryGateway:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create(self, history: InterviewProtocolHistory) -> InterviewProtocolHistory:
        self.session.add(history)
        await self.session.flush()
        return history

    async def get_by_interview_id(self, interview_id: UUID) -> Sequence[InterviewProtocolHistory]:
        stmt = (
            select(InterviewProtocolHistory)
            .options(joinedload(InterviewProtocolHistory.changed_by))
            .where(InterviewProtocolHistory.interview_id == interview_id)
            .order_by(InterviewProtocolHistory.created_at.desc())
        )
        result = await self.session.execute(stmt)
        return result.unique().scalars().all()


class PpvCertificateGateway:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create(self, certificate: PpvCertificate) -> PpvCertificate:
        self.session.add(certificate)
        await self.session.flush()
        return certificate

    async def get_by_id(self, certificate_id: UUID) -> PpvCertificate | None:
        stmt = (
            select(PpvCertificate)
            .options(
                joinedload(PpvCertificate.respondent),
                joinedload(PpvCertificate.psychologist),
                joinedload(PpvCertificate.interview),
                joinedload(PpvCertificate.previous_certificate),
            )
            .where(PpvCertificate.id == certificate_id)
            # сесія живе з expire_on_commit=False, тож після зміни FK звʼязані
            # обʼєкти лишились би застарілими без примусового перечитування
            .execution_options(populate_existing=True)
        )
        result = await self.session.execute(stmt)
        return result.unique().scalar_one_or_none()

    async def get_all(
        self,
        limit: int,
        offset: int,
        filters: list[BinaryExpression],
    ) -> Sequence[PpvCertificate]:
        stmt = (
            select(PpvCertificate)
            .options(
                joinedload(PpvCertificate.respondent),
                joinedload(PpvCertificate.psychologist),
                joinedload(PpvCertificate.interview),
                joinedload(PpvCertificate.previous_certificate),
            )
            .filter(*filters)
            .order_by(PpvCertificate.certificate_date.desc(), PpvCertificate.created_at.desc(), PpvCertificate.id.desc())
            .offset(offset)
            .limit(limit)
        )
        result = await self.session.execute(stmt)
        return result.unique().scalars().all()

    async def get_total_count(self, filters: list[BinaryExpression]) -> int:
        stmt = select(func.count()).select_from(PpvCertificate).where(*filters)
        result = await self.session.execute(stmt)
        return result.scalar()

    async def delete(self, certificate: PpvCertificate) -> None:
        await self.session.delete(certificate)
        await self.session.flush()


class PpvCertificateHistoryGateway:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create(self, history: PpvCertificateHistory) -> PpvCertificateHistory:
        self.session.add(history)
        await self.session.flush()
        return history

    async def get_by_certificate_id(self, certificate_id: UUID) -> Sequence[PpvCertificateHistory]:
        stmt = (
            select(PpvCertificateHistory)
            .options(joinedload(PpvCertificateHistory.changed_by))
            .where(PpvCertificateHistory.certificate_id == certificate_id)
            .order_by(PpvCertificateHistory.created_at.desc())
        )
        result = await self.session.execute(stmt)
        return result.unique().scalars().all()


class PpvProtocolGateway:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create(self, protocol: PpvProtocol) -> PpvProtocol:
        self.session.add(protocol)
        await self.session.flush()
        return protocol

    async def get_by_id(self, protocol_id: UUID) -> PpvProtocol | None:
        stmt = (
            select(PpvProtocol)
            .options(
                joinedload(PpvProtocol.respondent),
                joinedload(PpvProtocol.psychologist),
                joinedload(PpvProtocol.certificate),
            )
            .where(PpvProtocol.id == protocol_id)
            .execution_options(populate_existing=True)
        )
        result = await self.session.execute(stmt)
        return result.unique().scalar_one_or_none()

    async def get_all(
        self,
        limit: int,
        offset: int,
        filters: list[BinaryExpression],
    ) -> Sequence[PpvProtocol]:
        stmt = (
            select(PpvProtocol)
            .options(
                joinedload(PpvProtocol.respondent),
                joinedload(PpvProtocol.psychologist),
                joinedload(PpvProtocol.certificate),
            )
            .filter(*filters)
            .order_by(PpvProtocol.protocol_date.desc(), PpvProtocol.created_at.desc(), PpvProtocol.id.desc())
            .offset(offset)
            .limit(limit)
        )
        result = await self.session.execute(stmt)
        return result.unique().scalars().all()

    async def get_total_count(self, filters: list[BinaryExpression]) -> int:
        stmt = select(func.count()).select_from(PpvProtocol).where(*filters)
        result = await self.session.execute(stmt)
        return result.scalar()

    async def delete(self, protocol: PpvProtocol) -> None:
        await self.session.delete(protocol)
        await self.session.flush()


class PpvProtocolHistoryGateway:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create(self, history: PpvProtocolHistory) -> PpvProtocolHistory:
        self.session.add(history)
        await self.session.flush()
        return history

    async def get_by_protocol_id(self, protocol_id: UUID) -> Sequence[PpvProtocolHistory]:
        stmt = (
            select(PpvProtocolHistory)
            .options(joinedload(PpvProtocolHistory.changed_by))
            .where(PpvProtocolHistory.protocol_id == protocol_id)
            .order_by(PpvProtocolHistory.created_at.desc())
        )
        result = await self.session.execute(stmt)
        return result.unique().scalars().all()
