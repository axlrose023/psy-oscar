import asyncio

import bcrypt


async def password_matches(password: str, digest: str) -> bool:
    return await asyncio.to_thread(bcrypt.checkpw, password.encode(), digest.encode())
