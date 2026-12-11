"""Load a confirmed organisational roster. With no --apply, validate and roll back."""

import argparse
import asyncio
from datetime import date
from pathlib import Path
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, text

from app.api.modules.users.enums import UserRole
from app.api.modules.users.models import PsychologyUnit, StaffPosting, User
from app.database.engine import SessionFactory, engine


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Unit(Record):
    id: UUID
    parent_id: UUID | None = None
    name: str = Field(min_length=1, max_length=160)


class Posting(Record):
    id: UUID
    unit_id: UUID
    user_id: UUID
    authority: Literal["member", "deputy", "head"]
    start_date: date
    end_date: date | None = None
    basis: str = Field(min_length=1, max_length=1000)


class Roster(Record):
    units: list[Unit]
    postings: list[Posting]


async def load(db, roster):
    await db.execute(
        text("LOCK TABLE psychology_units, staff_postings IN SHARE ROW EXCLUSIVE MODE")
    )
    existing = {row.id: row for row in await db.scalars(select(PsychologyUnit))}
    pending = {row.id: row for row in roster.units}
    if len(pending) != len(roster.units) or len({p.id for p in roster.postings}) != len(
        roster.postings
    ):
        raise ValueError("Повторюється ідентифікатор запису")
    for key in existing.keys() & pending.keys():
        source, old = pending.pop(key), existing[key]
        if (source.parent_id, source.name) != (old.parent_id, old.name):
            raise ValueError(f"Інші реквізити наявного підрозділу {key}")
    while pending:
        ready = [
            u for u in pending.values() if not u.parent_id or u.parent_id in existing
        ]
        if not ready:
            raise ValueError(
                "Перевірте ієрархію підрозділів і посилання на батьківські записи"
            )
        for unit in ready:
            obj = PsychologyUnit(**unit.model_dump())
            db.add(obj)
            existing[unit.id] = obj
            del pending[unit.id]
        await db.flush()
    for posting in roster.postings:
        if (
            posting.unit_id not in existing
            or posting.end_date
            and posting.end_date < posting.start_date
        ):
            raise ValueError(f"Перевірте підрозділ і дати запису {posting.id}")
        staff = await db.get(User, posting.user_id)
        if not staff or staff.role == UserRole.respondent:
            raise ValueError(f"Запис не належить фахівцю {posting.id}")
        old = await db.get(StaffPosting, posting.id)
        values = posting.model_dump()
        if old is None:
            db.add(StaffPosting(**values))
        elif any(getattr(old, key) != value for key, value in values.items()):
            raise ValueError(f"Змінено наявне призначення {posting.id}")
    await db.flush()


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("roster", type=Path)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    roster = Roster.model_validate_json(args.roster.read_bytes())
    try:
        async with SessionFactory() as db:
            await load(db, roster)
            if args.apply:
                await db.commit()
            else:
                await db.rollback()
        print(
            f"Підрозділи {len(roster.units)}, призначення {len(roster.postings)}. "
            + ("Збережено." if args.apply else "Перевірено.")
        )
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
