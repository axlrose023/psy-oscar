"""Run with TEST_PG_DSN pointing at an instance on which the test may create a database."""

import asyncio
import os
import sys
from pathlib import Path
from uuid import uuid4

import asyncpg
import pytest
from sqlalchemy.engine import make_url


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
