"""Convert City source values for the typed municipal columns."""

from decimal import Decimal, InvalidOperation
from functools import lru_cache
from math import isfinite
from zoneinfo import ZoneInfo

from django.db import models
from django.utils.dateparse import parse_datetime

EDMONTON = ZoneInfo("America/Edmonton")
ATLAS_COLLISIONS = {"city_id", "city_neighbourhood", "city_address", "city_status", "city_geometry"}
SOURCE_ALIASES = {"neighbourhood_numberr": "neighbourhood_number"}


MILL_CLASS_FIELDS = ("mill_class_1", "mill_class_2", "mill_class_3")


def distinct_class_values(records, fields):
    values = set()
    for field in fields:
        values.update(records.exclude(**{field + "__isnull": True}).exclude(**{field: ""})
                      .order_by().values_list(field, flat=True).distinct())
    return sorted(values, key=lambda value: (value.casefold(), value))


@lru_cache(maxsize=None)
def source_fields(model):
    return tuple(field for field in model._meta.local_fields if not field.primary_key)

def source_values(raw, fields):
    values = {}
    for field in fields:
        name = field.name[5:] if field.name in ATLAS_COLLISIONS else field.name
        value = raw.get(name, raw.get(SOURCE_ALIASES.get(name)))
        values[field.name] = convert_source_value(field, value)
    return values


def convert_source_value(field, value):
    if value is None or value == "":
        return None
    try:
        if isinstance(field, models.BigIntegerField):
            number = Decimal(str(value))
            if number.is_finite() and -(2**63) <= number < 2**63 and number == number.to_integral_value():
                return int(number)
        elif isinstance(field, models.FloatField):
            number = float(value)
            if isfinite(number):
                return number
        elif isinstance(field, models.DateTimeField):
            timestamp = parse_datetime(value)
            if timestamp is not None:
                return timestamp if timestamp.tzinfo else timestamp.replace(tzinfo=EDMONTON)
        elif isinstance(field, models.BooleanField):
            return {"true": True, "false": False, "y": True, "n": False, "1": True, "0": False}.get(str(value).lower())
        elif isinstance(field, models.TextField):
            return value if isinstance(value, str) else None
        elif isinstance(field, models.JSONField):
            return value
    except (InvalidOperation, ValueError, TypeError, OverflowError):
        return None
    return None
