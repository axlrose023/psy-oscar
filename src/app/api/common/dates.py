from datetime import date, datetime
from zoneinfo import ZoneInfo


def kyiv_day(instant: datetime | None = None) -> date:
    zone = ZoneInfo("Europe/Kyiv")
    return (instant.astimezone(zone) if instant else datetime.now(zone)).date()
