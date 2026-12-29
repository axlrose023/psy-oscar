"""Exercise the packaged and manual result contracts on the migrated PostgreSQL schema."""

import asyncio
from datetime import date
from uuid import uuid4

import asyncpg
import pytest
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.api.modules.testing.interactive.editions import (
    CHECKED_EDITIONS,
    package_checksum,
    packages,
    verify_package,
)
from app.api.modules.testing.interactive.models import (
    QuestionnaireAttempt,
    QuestionnaireVersion,
)
from app.api.modules.testing.models import Methodic, PaperScan
from app.api.modules.testing.models import TestResult as Result
from app.api.modules.testing.result_view import has_manual_scales
from app.api.modules.testing.schema import (
    TestResultResponse as ResultResponse,
)
from app.api.modules.testing.schema import (
    TestResultsPaginationParams as ResultParams,
)
from app.api.modules.testing.schema import (
    UpdateTestResultRequest,
)
from app.api.modules.testing.services.test_result import (
    TestResultService as ResultService,
)
from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import User
from app.database.uow import UnitOfWork

pytestmark = pytest.mark.postgres


async def test_migrated_packages_agree_with_checksums_and_publication_holds(pg_database):
    engine = create_async_engine(pg_database.replace("postgresql://", "postgresql+asyncpg://", 1))
    try:
        async with AsyncSession(engine) as db:
            editions = (await db.scalars(select(QuestionnaireVersion).where(
                QuestionnaireVersion.version == "annex-a-1"
            ))).all()
            assert len(editions) == len(packages())
            for row in editions:
                definition = packages()[row.code, row.version]
                assert row.checksum == package_checksum(definition, row.methodic_id)
                if row.code in CHECKED_EDITIONS:
                    verify_package(row)
                else:
                    with pytest.raises(HTTPException) as hold:
                        verify_package(row)
                    assert hold.value.status_code == 409
    finally:
        await engine.dispose()


async def test_manual_filters_and_concurrent_assessment_of_the_same_scales(pg_database):
    pg = await asyncpg.connect(pg_database)
    engine = create_async_engine(pg_database.replace("postgresql://", "postgresql+asyncpg://", 1))
    study_day = date(2020, 2, 1)
    try:
        clinician = await pg.fetchval(
            "INSERT INTO users(username,password,role,is_active) VALUES ('clinical','test','psychologist',true) RETURNING id"
        )
        pid = await pg.fetchval(
            "INSERT INTO users(username,password,role,is_active) VALUES ('person','test','respondent',true) RETURNING id"
        )
        method = await pg.fetchval(
            "INSERT INTO methodics(name,category,scales) VALUES ('synthetic','custom','[\"A\",\"B\"]') RETURNING id"
        )
        ids = [
            await pg.fetchval(
                """INSERT INTO test_results(respondent_id,psychologist_id,methodic_id,test_date,scale_results)
                   VALUES($1,$2,$3,$4,$5::json) RETURNING id""",
                pid, clinician, method, study_day, value,
            )
            for value in (None, "null", "{}", '{"A":"0"}', '{"A":"0","B":"1"}')
        ]
        *_, partial, full = ids
        async with AsyncSession(engine, expire_on_commit=False) as db:
            assert set(await db.scalars(select(Result.id).where(has_manual_scales(Result.scale_results, "postgresql")))) == {partial, full}
        start = asyncio.Barrier(2)

        async def patch(result_id, **values):
            async with AsyncSession(engine, expire_on_commit=False) as db:
                actor = await db.get(User, clinician)
                await start.wait()
                try:
                    updated = await ResultService(UnitOfWork(db)).update_test_result(
                        result_id, UpdateTestResultRequest(**values), actor
                    )
                    return updated.validity
                except HTTPException as exc:
                    return exc.status_code

        partial_edit, assessment = await asyncio.gather(
            patch(full, scale_results={"A": "0"}), patch(full, validity_assessment="valid")
        )
        assert partial_edit == "not_evaluated"
        assert assessment in ("manual_valid", 422)
        async with AsyncSession(engine, expire_on_commit=False) as db:
            actor = await db.get(User, clinician)
            service = ResultService(UnitOfWork(db))
            result = await service.get_test_result(full, actor)
            assert result.record_kind == "partial" and result.validity == "not_evaluated"
            result = await service.update_test_result(
                full,
                UpdateTestResultRequest(scale_results={"A": "0", "B": "1"}, validity_assessment="valid"),
                actor,
            )
            assert result.validity == "manual_valid"
        await pg.execute("UPDATE methodics SET scales='[\"A\",\"B\",\"C\"]' WHERE id=$1", method)
        async with AsyncSession(engine, expire_on_commit=False) as db:
            actor = await db.get(User, clinician)
            result = await ResultService(UnitOfWork(db)).get_test_result(full, actor)
            assert (result.record_kind, result.validity, result.manual_scale_basis) == ("manual", "manual_valid", ["A", "B"])
    finally:
        await engine.dispose()
        await pg.close()

async def test_invalid_count_uses_the_published_validity_on_migrated_postgres(
    pg_database,
):
    engine = create_async_engine(
        pg_database.replace("postgresql://", "postgresql+asyncpg://", 1)
    )
    try:
        async with AsyncSession(engine, expire_on_commit=False) as db:
            actor = User(
                username="assessor",
                password="test",
                role=UserRole.psychologist,
                is_active=True,
            )
            person = User(
                username="subject",
                password="test",
                role=UserRole.respondent,
                is_active=True,
            )
            custom = Methodic(name="QA", category="custom", scales=["A", "B"])
            db.add_all([actor, person, custom])
            await db.flush()
            versions = {
                version.code: version
                for version in await db.scalars(
                    select(QuestionnaireVersion).where(
                        QuestionnaireVersion.code.in_(("raven", "ito"))
                    )
                )
            }
            originals = {}

            async def add(name, methodic_id, value, expected, **values):
                row = Result(
                    respondent_id=person.id,
                    psychologist_id=actor.id,
                    methodic_id=methodic_id,
                    test_date=date(2020, 1, 2),
                    scale_results=value,
                    **values,
                )
                db.add(row)
                await db.flush()
                originals[name] = (row.id, expected)
                return row

            raw_scores = {"Загальний бал (IQ)": "185.71"}
            archive = await add(
                "legacy raven",
                versions["raven"].methodic_id,
                raw_scores,
                "not_evaluated",
                is_valid=False,
                scan_type="image/jpeg",
            )
            scan = b"\xff\xd8\xff\xd9"
            db.add(
                PaperScan(
                    result_id=archive.id,
                    psychologist_id=actor.id,
                    request_id=uuid4(),
                    fingerprint="0" * 64,
                    content=scan,
                )
            )
            controls = [
                ("legacy false", {"A": "0"}, False, None, "manual_invalid"),
                ("legacy true", {"A": "0"}, True, None, "not_evaluated"),
                (
                    "explicit invalid",
                    {"A": "0"},
                    True,
                    "manual_invalid",
                    "manual_invalid",
                ),
                (
                    "explicit valid",
                    {"A": "0", "B": "1"},
                    False,
                    "manual_valid",
                    "manual_valid",
                ),
                (
                    "incomplete valid",
                    {"A": "0"},
                    False,
                    "manual_valid",
                    "not_evaluated",
                ),
                (
                    "explicit not evaluated",
                    {"A": "0"},
                    False,
                    "not_evaluated",
                    "not_evaluated",
                ),
                ("null", None, False, None, "not_evaluated"),
                ("unsupported legacy shape", ["0"], False, None, "not_evaluated"),
                ("blank", {"A": "  "}, False, None, "not_evaluated"),
                ("note", {}, False, "manual_invalid", "not_evaluated"),
            ]
            for name, scores, legacy, assessment, expected in controls:
                await add(
                    name,
                    custom.id,
                    scores,
                    expected,
                    is_valid=legacy,
                    manual_validity=assessment,
                )
            for code, mode, saved, expected in [
                ("raven", "electronic", "invalid", "indeterminate"),
                ("ito", "electronic", "invalid", "invalid"),
                ("ito", "paper", "valid", "valid"),
                ("ito", "paper", "indeterminate", "indeterminate"),
            ]:
                version = versions[code]
                attempt = QuestionnaireAttempt(
                    version_id=version.id,
                    respondent_id=person.id,
                    assigned_by_id=actor.id,
                    request_id=uuid4(),
                    activity_type="ppv",
                    source_mode=mode,
                    status="scored",
                    calculation={"validity": saved},
                )
                db.add(attempt)
                await db.flush()
                await add(
                    f"{code}-{saved}",
                    version.methodic_id,
                    {},
                    expected,
                    attempt_id=attempt.id,
                    is_valid=False,
                )
            await db.commit()

            service = ResultService(UnitOfWork(db))
            params = ResultParams(
                respondent_id=person.id, invalid_only=True, page_size=1
            )
            expected = {
                rid
                for rid, state in originals.values()
                if state in {"invalid", "manual_invalid"}
            }
            read = await service.get_test_results(
                ResultParams(respondent_id=person.id, page_size=100), actor
            )
            assert {row.id: row.validity for row in read.items} == dict(
                originals.values()
            )
            first = await service.get_test_results(params, actor)
            assert first.total == len(expected) and len(first.items) == 1
            found = set()
            for page in range(1, first.total + 1):
                result = await service.get_test_results(
                    params.model_copy(update={"page": page}), actor
                )
                assert result.total == first.total
                found.update(row.id for row in result.items)
            assert found == expected

            async def change(**fields):
                return ResultResponse.model_validate(
                    await service.update_test_result(
                        archive.id, UpdateTestResultRequest(**fields), actor
                    )
                )

            before = await change(is_valid=False)
            assert before.validity == "not_evaluated" and before.is_valid is None
            assert await service.get_test_result_history(archive.id, actor) == []
            with pytest.raises(HTTPException) as error:
                await change(validity_assessment="valid")
            assert error.value.status_code == 422
            with pytest.raises(HTTPException) as error:
                await change(methodic_id=custom.id)
            assert error.value.status_code == 422
            updated = await change(validity_assessment="invalid")
            assert updated.validity == "manual_invalid" and updated.is_valid is False
            reopened = await service.get_test_result(archive.id, actor)
            assert (
                reopened.validity == "manual_invalid" and reopened.public_scales is None
            )
            assert (
                reopened.scale_results == raw_scores
                and reopened.manual_scale_basis is None
            )
            assert (
                await db.scalar(
                    select(PaperScan.content).where(PaperScan.result_id == archive.id)
                )
                == scan
            )
            history = await service.get_test_result_history(archive.id, actor)
            assert (
                len(history) == 1
                and "оцінка достовірності психологом" in history[0].description
            )
            assert (
                await change(validity_assessment="invalid")
            ).validity == "manual_invalid"
            assert len(await service.get_test_result_history(archive.id, actor)) == 1
            assert (
                await service.get_test_results(params, actor)
            ).total == first.total + 1
            combined = await service.get_test_results(
                ResultParams(
                    respondent_id=person.id, invalid_only=True, for_report=True
                ),
                actor,
            )
            assert {item.id for item in combined.items} == expected | {archive.id}
            assert (
                await change(validity_assessment="not_evaluated")
            ).validity == "not_evaluated"
            assert (await service.get_test_results(params, actor)).total == first.total
    finally:
        await engine.dispose()
