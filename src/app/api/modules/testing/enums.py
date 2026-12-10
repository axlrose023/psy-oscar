from enum import StrEnum


class MethodicCategory(StrEnum):
    MAIN = "main"
    ADDITIONAL = "additional"
    OTHER = "other"
    CUSTOM = "custom"


class PpvVerdict(StrEnum):
    RECOMMENDED = "recommended"
    RECOMMENDED_WITH_CONDITIONS = "recommended_with_conditions"
    NOT_RECOMMENDED = "not_recommended"
