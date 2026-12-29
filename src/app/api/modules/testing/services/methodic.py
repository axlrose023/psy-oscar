from uuid import UUID

from fastapi import HTTPException, status

from app.api.modules.testing.enums import MethodicCategory
from app.api.modules.testing.manager import TestingManager
from app.api.modules.testing.models import Methodic
from app.api.modules.testing.schema import CreateMethodicRequest, UpdateMethodicRequest
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User


class MethodicService(TestingManager):
    async def get_methodics(self, active_only: bool = True) -> list[Methodic]:
        return list(await self.uow.methodics.get_all(active_only=active_only))

    async def create_methodic(self, request: CreateMethodicRequest, current_user: User) -> Methodic:
        # Інструкція (п. про перелік методик): перелік не є закритим — психолог може
        # застосовувати власні методики. Але писати їх він може лише в категорію «власні».
        category = request.category
        if current_user.role != UserRole.admin:
            category = MethodicCategory.CUSTOM

        methodic = Methodic(
            name=request.name,
            short_name=request.short_name,
            category=category,
            scales=request.scales,
        )
        await self.uow.methodics.create(methodic)
        await self.uow.commit()
        await self.uow.session.refresh(methodic, ["manual_raven"])
        return methodic

    async def update_methodic(
        self, methodic_id: UUID, request: UpdateMethodicRequest, current_user: User
    ) -> Methodic:
        methodic = await self._get_methodic_or_404(methodic_id)
        # нормативний каталог (основні/додаткові/інші) редагує лише адміністратор
        if current_user.role != UserRole.admin and methodic.category != MethodicCategory.CUSTOM:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Нормативний перелік методик змінює лише адміністратор",
            )
        data = request.model_dump(exclude_unset=True)
        if current_user.role != UserRole.admin:
            data.pop("category", None)
        for key, value in data.items():
            setattr(methodic, key, value)
        await self.uow.commit()
        await self.uow.session.refresh(methodic, ["manual_raven"])
        return methodic
