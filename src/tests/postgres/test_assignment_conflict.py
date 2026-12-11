"""Run with TEST_PG_DSN pointing at an instance on which the test may create a database."""

import asyncio
import os
import sys
from pathlib import Path
from uuid import uuid4

import asyncpg
import pytest
from sqlalchemy.engine import make_url

pytestmark = pytest.mark.postgres


@pytest.fixture
async def pg_database():
    raw = os.environ.get("TEST_PG_DSN")
    if not raw:
        pytest.skip("Set TEST_PG_DSN to run PostgreSQL concurrency checks")
    url = make_url(raw).set(drivername="postgresql")
    admin = await asyncpg.connect(url.render_as_string(hide_password=False))
    db_name = "oscar_qa_" + uuid4().hex
    try:
        await admin.execute(f'CREATE DATABASE "{db_name}"')
        dsn = url.set(database=db_name)
        env = {
            **os.environ,
            "APP__POSTGRES__DB": db_name,
            "APP__POSTGRES__USER": url.username,
            "APP__POSTGRES__PASSWORD": url.password or "",
            "APP__POSTGRES__HOST": url.host,
            "APP__POSTGRES__PORT": str(url.port or 5432),
            "APP__ENV": "dev",
            "PYTHONPATH": str(Path("src").resolve()),
        }
        proc = await asyncio.create_subprocess_exec(
            sys.executable,
            "-m",
            "alembic",
            "upgrade",
            "head",
            env=env,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.PIPE,
        )
        _, errors = await proc.communicate()
        assert proc.returncode == 0, errors.decode()[-1500:]
        yield dsn.render_as_string(hide_password=False)
    finally:
        try:
            await admin.execute(f'DROP DATABASE IF EXISTS "{db_name}"')
        finally:
            await admin.close()


async def test_two_independent_assignments_cannot_overlap(pg_database):
    sql = """INSERT INTO respondent_assignments(id,respondent_id,psychologist_id,start_date,scopes)
           VALUES ($1,$2,$3,CURRENT_DATE,'["pss"]')"""
    seed = await asyncpg.connect(pg_database)
    try:
        people = []
        for i in range(3):
            people.append(
                await seed.fetchval(
                    "INSERT INTO users(username,password,is_active) VALUES($1,'*',true) RETURNING id",
                    "probe-" + str(i),
                )
            )
    finally:
        await seed.close()
    barrier = asyncio.Barrier(2)

    async def writer(owner):
        db = await asyncpg.connect(pg_database)
        try:
            await barrier.wait()
            try:
                async with db.transaction():
                    await db.fetchval(
                        "SELECT id FROM users WHERE id=$1 FOR UPDATE", people[0]
                    )
                    await db.execute(sql, uuid4(), people[0], owner)
            except asyncpg.ExclusionViolationError:
                return False
            return True
        finally:
            await db.close()

    accepted = await asyncio.gather(writer(people[1]), writer(people[2]))
    assert sorted(accepted) == [False, True]
    reader = await asyncpg.connect(pg_database)
    try:
        assert (
            await reader.fetchval(
                "SELECT count(*) FROM respondent_assignments WHERE respondent_id=$1",
                people[0],
            )
            == 1
        )
    finally:
        await reader.close()
