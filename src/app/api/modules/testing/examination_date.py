from fastapi import HTTPException

from app.api.common.dates import kyiv_day


def check_test_date(day):
    if day > kyiv_day():
        raise HTTPException(422, "Дата обстеження не може бути в майбутньому")
