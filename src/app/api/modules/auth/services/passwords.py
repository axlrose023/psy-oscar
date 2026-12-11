import asyncio
from datetime import UTC, datetime, timedelta

import bcrypt
from fastapi import HTTPException
from passlib.hash import pbkdf2_sha256

from app.api.modules.users.models import User

PASSWORD_HINT = "Пароль має містити від 6 до 20 символів, щонайменше одну велику й одну малу літеру."
RETRY_DELAY = timedelta(minutes=1)
FAILURE_LIMIT = 3


def validate_new_password(value: str) -> None:
    if not (
        6 <= len(value) <= 20
        and any(c.isupper() for c in value)
        and any(c.islower() for c in value)
    ):
        raise HTTPException(422, PASSWORD_HINT)


def hash_new_password(value: str) -> str:
    validate_new_password(value)
    data = value.encode()
    # Twenty Unicode characters can exceed bcrypt's 72-byte input limit.
    if len(data) > 72:
        return pbkdf2_sha256.using(rounds=600_000).hash(data)
    return bcrypt.hashpw(data, bcrypt.gensalt(rounds=12)).decode()


async def password_matches(password: str, digest: str) -> bool:
    if pbkdf2_sha256.identify(digest):
        return await asyncio.to_thread(pbkdf2_sha256.verify, password, digest)
    data = password.encode()
    return len(data) <= 72 and await asyncio.to_thread(
        bcrypt.checkpw, data, digest.encode()
    )


def retry_blocked(until):
    if until is None:
        return False
    if until.tzinfo is None:
        until = until.replace(tzinfo=UTC)
    return until > datetime.now(UTC)


async def record_password_check(
    db, user_id, digest, matched, *, wrong, blocked, username=None
):
    """Serialize the outcome, keeping slow password verification outside the row lock."""
    user = await db.get(User, user_id, with_for_update=True, populate_existing=True)
    if (
        user is None
        or user.password != digest
        or (username is not None and user.username != username)
    ):
        raise wrong
    if retry_blocked(user.login_blocked_until):
        raise blocked
    if matched:
        user.login_failures = 0
        user.login_blocked_until = None
        return user
    count = (0 if user.login_blocked_until else user.login_failures) + 1
    user.login_failures = count
    user.login_blocked_until = (
        datetime.now(UTC) + RETRY_DELAY if count >= FAILURE_LIMIT else None
    )
    await db.commit()
    raise wrong
