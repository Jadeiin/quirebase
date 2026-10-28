from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class IdentifiersImportRequest(BaseModel):
    identifiers: list[Annotated[str, Field(min_length=1, max_length=500)]] = Field(
        min_length=1, max_length=50
    )
    provider: str = "auto"


class _BibliographyInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class BibliographySourceRequest(_BibliographyInput):
    format: str = Field(min_length=1, max_length=100)
    converter: str = Field(min_length=1, max_length=100)
    version: str = Field(min_length=1, max_length=100)
    filename: str | None = Field(default=None, min_length=1, max_length=1024)


class BibliographyRecordRequest(_BibliographyInput):
    data: dict[str, Any]
    row: int = Field(ge=1)
    citation_key: str | None = None
    source_id: str | None = Field(default=None, min_length=1, max_length=1024)


class BibliographyDiagnosticRequest(_BibliographyInput):
    message: str = Field(min_length=1, max_length=4000)
    severity: Literal["warning", "error"]
    row: int | None = Field(default=None, ge=1)
    code: str | None = Field(default=None, min_length=1, max_length=128)


class BibliographyImportRequest(_BibliographyInput):
    format: Literal["csl-json", "commonmeta"]
    records: list[BibliographyRecordRequest] = Field(max_length=1000)
    diagnostics: list[BibliographyDiagnosticRequest] = Field(max_length=2000)
    source: BibliographySourceRequest
