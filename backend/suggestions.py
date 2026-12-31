import json
from graphlib import TopologicalSorter
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

MAX_FIELDS = 32
VOCABULARY = frozenset(json.loads(Path(__file__).with_name("vocabulary.json").read_text("utf-8")))
FieldId = Annotated[str, Field(pattern=r"^f([1-9]|[12][0-9]|3[0-2])$")]
Role = Literal["amount", "balance", "fee", "debit", "remaining", "shortfall", "ignore", "unknown"]


class StrictObject(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


class Candidate(StrictObject):
    id: FieldId
    frame: str = Field(pattern=r"^s([1-9]|[12][0-9]|3[0-2])$")
    screen: Literal["input", "confirmation", "receipt", "error", "other"]
    label: str
    kind: Literal["rub", "negative_rub"]

    @field_validator("label")
    @classmethod
    def safe_label(cls, label: str) -> str:
        words = label.split(" ", 12) if label else []
        if len(words) > 12 or not VOCABULARY.issuperset(words):
            raise ValueError("invalid_label")
        return label


class SuggestionRequest(StrictObject):
    fields: list[Candidate] = Field(min_length=1, max_length=MAX_FIELDS)

    @model_validator(mode="after")
    def check_selection(self):
        screens = {}
        for index, field in enumerate(self.fields, 1):
            if field.id != f"f{index}":
                raise ValueError("invalid_sequence")
            if screens.setdefault(field.frame, field.screen) != field.screen:
                raise ValueError("inconsistent_frame")
        return self


class Assignment(StrictObject):
    id: FieldId
    role: Role
    dependsOn: list[FieldId] = Field(max_length=MAX_FIELDS)


# Edges point from a proposed role to its possible sources. Repeated inputs
# may point to a primary input. Actual money calculations never use this graph.
SOURCES = {
    "amount": {"amount"},
    "balance": {"balance"},
    "fee": {"amount"},
    "debit": {"amount", "fee"},
    "remaining": {"balance", "debit"},
    "shortfall": {"balance", "debit"},
    "ignore": set(),
    "unknown": set(),
}


class SuggestionResponse(StrictObject):
    fields: list[Assignment] = Field(min_length=1, max_length=MAX_FIELDS)
    doubts: list[FieldId] = Field(max_length=MAX_FIELDS)

    @model_validator(mode="after")
    def check_graph(self):
        roles = {field.id: field.role for field in self.fields}
        if len(roles) != len(self.fields):
            raise ValueError("duplicate_field")
        doubts = set(self.doubts)
        if len(doubts) != len(self.doubts) or not doubts.issubset(roles):
            raise ValueError("invalid_doubts")
        graph = TopologicalSorter()
        for field in self.fields:
            sources = field.dependsOn
            if len(set(sources)) != len(sources):
                raise ValueError("duplicate_dependency")
            if any(roles.get(ref) not in SOURCES[field.role] for ref in sources):
                raise ValueError("invalid_dependency")
            graph.add(field.id, *sources)
        graph.prepare()  # CycleError is a ValueError, handled by Pydantic.
        return self

    def check_coverage(self, selection: SuggestionRequest) -> None:
        if {f.id for f in self.fields} != {f.id for f in selection.fields}:
            raise ValueError("unexpected_fields")
