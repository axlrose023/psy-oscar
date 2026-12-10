from uuid import UUID

from fastapi import HTTPException, status

from app.api.modules.testing.models import (
    InterviewProtocol,
    InterviewProtocolHistory,
    Methodic,
    PpvCertificate,
    PpvCertificateHistory,
    PpvProtocolHistory,
    TestResult,
    TestResultHistory,
)
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.api.modules.users.services.assignment import is_assigned_psychologist
from app.database.uow import UnitOfWork


class TestingManager:
    """Спільна база для сервісів модуля «Тестування».

    Правило доступу: читати історію респондента може будь-який психолог — Інструкція
    передбачає заміну закріпленого психолога, а вести ППВ без повної історії людини
    неможливо (зокрема індикатор «ППВ протягом останнього року»).

    Редагувати запис може адміністратор, автор запису або психолог, закріплений за
    цим респондентом — Інструкція дає право вносити зміни до КПС саме за закріпленням.
    Автор лишається у переліку, щоб при зміні закріплення ніхто не втратив доступ
    до вже внесених ним записів.
    """

    def __init__(self, uow: UnitOfWork):
        self.uow = uow

    # --- Перевірка зв'язків (захід / методика / бесіда / попередня довідка) ---

    async def _ensure_event_respondent(
        self, event_id: UUID | None, respondent_id: UUID
    ) -> None:
        if event_id is None:
            return
        event = await self.uow.events.get_by_id(event_id)
        if event is None:
            raise HTTPException(400, "Захід не знайдено")
        # A legacy group session may contain only an aggregate headcount.
        if (event.respondent_id or event.participants) and not event.includes_respondent(
            respondent_id
        ):
            raise HTTPException(422, "Респондент не зазначений в обраному заході")

    async def _ensure_related_respondent(
        self, get_record, record_id: UUID | None, respondent_id: UUID, label: str
    ) -> None:
        if record_id is None:
            return
        record = await get_record(record_id)
        if record is None:
            raise HTTPException(400, f"{label} не знайдено")
        if record.respondent_id != respondent_id:
            raise HTTPException(422, f"{label} належить іншому респонденту")

    async def _record_protocol_history(
        self, protocol_id: UUID, changed_by_id: UUID, event_type: str, description: str
    ) -> None:
        history = PpvProtocolHistory(
            protocol_id=protocol_id,
            changed_by_id=changed_by_id,
            event_type=event_type,
            description=description,
        )
        await self.uow.ppv_protocol_history.create(history)

    async def _ensure_can_edit_record(
        self, respondent_id: UUID, author_id: UUID, user: User, entity_label: str
    ) -> None:
        if user.role == UserRole.admin or author_id == user.id:
            return
        if await is_assigned_psychologist(self.uow, respondent_id, user.id):
            return
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"Редагувати {entity_label} може автор запису або психолог, "
                "закріплений за цим респондентом"
            ),
        )

    @staticmethod
    def _drop_null_required(data: dict, required: set[str]) -> dict:
        """`null` для обов'язкового поля означає «не чіпати», а не «обнулити».

        Інакше PATCH з явним null валив би NOT NULL-обмеження на рівні БД.
        """
        return {k: v for k, v in data.items() if not (k in required and v is None)}

    @staticmethod
    def _describe_changes(entity: object, data: dict, labels: dict[str, str]) -> str:
        """Опис «що саме змінено» — викликати ДО застосування змін до сутності."""
        changed = [
            str(labels.get(key) or key)
            for key, value in data.items()
            if getattr(entity, key, None) != value
        ]
        if not changed:
            return ""  # нічого не змінилось — запис в історію не робимо
        return "Змінено: " + ", ".join(changed)

    async def _get_methodic_or_404(self, methodic_id: UUID) -> Methodic:
        methodic = await self.uow.methodics.get_by_id(methodic_id)
        if methodic is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Methodic not found"
            )
        return methodic

    async def _get_test_result_or_404(self, test_result_id: UUID) -> TestResult:
        test_result = await self.uow.test_results.get_by_id(test_result_id)
        if test_result is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Test result not found"
            )
        return test_result

    async def _ensure_can_modify(self, test_result: TestResult, user: User) -> None:
        await self._ensure_can_edit_record(
            test_result.respondent_id, test_result.psychologist_id, user, "результат тестування"
        )

    async def _get_interview_or_404(self, interview_id: UUID) -> InterviewProtocol:
        interview = await self.uow.interview_protocols.get_by_id(interview_id)
        if interview is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Interview protocol not found"
            )
        return interview

    async def _ensure_can_modify_interview(self, interview: InterviewProtocol, user: User) -> None:
        await self._ensure_can_edit_record(
            interview.respondent_id, interview.psychologist_id, user, "бесіду"
        )

    async def _record_test_result_history(
        self, test_result_id: UUID, changed_by_id: UUID, event_type: str, description: str
    ) -> None:
        history = TestResultHistory(
            test_result_id=test_result_id,
            changed_by_id=changed_by_id,
            event_type=event_type,
            description=description,
        )
        await self.uow.test_result_history.create(history)

    async def _record_interview_history(
        self, interview_id: UUID, changed_by_id: UUID, event_type: str, description: str
    ) -> None:
        history = InterviewProtocolHistory(
            interview_id=interview_id,
            changed_by_id=changed_by_id,
            event_type=event_type,
            description=description,
        )
        await self.uow.interview_protocol_history.create(history)

    async def _get_certificate_or_404(self, certificate_id: UUID) -> PpvCertificate:
        certificate = await self.uow.ppv_certificates.get_by_id(certificate_id)
        if certificate is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="PPV certificate not found"
            )
        return certificate

    async def _ensure_can_modify_certificate(
        self, certificate: PpvCertificate, user: User
    ) -> None:
        await self._ensure_can_edit_record(
            certificate.respondent_id, certificate.psychologist_id, user, "довідку"
        )

    async def _record_certificate_history(
        self, certificate_id: UUID, changed_by_id: UUID, event_type: str, description: str
    ) -> None:
        history = PpvCertificateHistory(
            certificate_id=certificate_id,
            changed_by_id=changed_by_id,
            event_type=event_type,
            description=description,
        )
        await self.uow.ppv_certificate_history.create(history)

    async def _ensure_respondent_exists(self, respondent_id: UUID) -> User:
        respondent = await self.uow.users.get_by_id(respondent_id)
        if respondent is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="Respondent not found"
            )
        return respondent
