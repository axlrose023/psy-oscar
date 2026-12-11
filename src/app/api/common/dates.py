from datetime import date, datetime
from zoneinfo import ZoneInfo


def kyiv_day() -> date:
    return datetime.now(ZoneInfo("Europe/Kyiv")).date()
