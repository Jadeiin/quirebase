from __future__ import annotations

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from quirebase.library import DEFAULT_CITATION_KEY_FORMULA, BibliographyExportOptions


class BibliographyExportQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")

    file_format: Literal["csl-json", "commonmeta", "csl"]
    style: str = "apa"
    include_abstract: bool = True
    doi_policy: Literal["include", "omit"] = "include"
    url_policy: Literal["include", "omit", "omit_when_doi"] = "include"
    excluded_fields: list[str] = Field(default_factory=list)
    sort_by: Literal["input", "citation_key", "title", "published", "publication", "author"] = (
        "input"
    )
    sort_direction: Literal["asc", "desc"] = "asc"
    citation_key_formula: str = Field(default="", max_length=1000)
    citation_key_force_ascii: bool = False

    def to_options(self) -> BibliographyExportOptions:
        return BibliographyExportOptions(
            include_abstract=self.include_abstract,
            doi_policy=self.doi_policy,
            url_policy=self.url_policy,
            excluded_fields=tuple(self.excluded_fields),
            sort_by=self.sort_by,
            sort_direction=self.sort_direction,
            citation_key_formula=self.citation_key_formula.strip() or DEFAULT_CITATION_KEY_FORMULA,
            citation_key_force_ascii=self.citation_key_force_ascii,
        )


class BibliographyExportRequest(BibliographyExportQuery):
    item_ids: list[UUID] = Field(default_factory=list)


class DocumentArchiveRequest(BaseModel):
    item_ids: list[UUID]
    include_annotations: bool = False
    include_supplements: bool = False
    timezone: str = ""


class CitationKeyPreviewView(BaseModel):
    key: str


class AnnotationExportCreatedView(BaseModel):
    id: str
    state: str
    status_url: str
