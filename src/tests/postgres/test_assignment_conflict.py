import asyncio
from uuid import uuid4

import asyncpg
import pytest

pytestmark = pytest.mark.postgres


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
