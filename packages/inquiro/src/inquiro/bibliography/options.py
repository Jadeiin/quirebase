"""The one export options object and its validation."""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from commonmeta.schema_utils import schema_file_path

DEFAULT_CITATION_KEY_FORMULA = "auth.capitalize + year + shorttitle(1).capitalize"


class InvalidExportOptions(ValueError):
    """An export option value is outside its allowed enumeration or shape."""


@lru_cache(maxsize=1)
def _csl_field_names() -> frozenset[str]:
    schema = json.loads(Path(schema_file_path("csl")).read_text(encoding="utf-8"))
    return frozenset(field.casefold() for field in schema["items"]["properties"])


@dataclass(frozen=True)
class BibliographyExportOptions:
    include_abstract: bool = True
    doi_policy: str = "include"
    url_policy: str = "include"
    excluded_fields: tuple[str, ...] = ()
    sort_by: str = "input"
    sort_direction: str = "asc"
    citation_key_formula: str = DEFAULT_CITATION_KEY_FORMULA
    citation_key_force_ascii: bool = False

    def validated(self, *, file_format: str | None = None) -> BibliographyExportOptions:
        if (
            type(self.include_abstract) is not bool
            or type(self.citation_key_force_ascii) is not bool
        ):
            raise InvalidExportOptions("bibliography boolean options must be true or false")
        if not isinstance(self.doi_policy, str) or self.doi_policy not in {"include", "omit"}:
            raise InvalidExportOptions("unknown DOI policy")
        if not isinstance(self.url_policy, str) or self.url_policy not in {
            "include",
            "omit",
            "omit_when_doi",
        }:
            raise InvalidExportOptions("unknown URL policy")
        if not isinstance(self.sort_by, str) or self.sort_by not in {
            "input",
            "citation_key",
            "title",
            "published",
            "publication",
            "author",
        }:
            raise InvalidExportOptions("unknown bibliography sort order")
        if not isinstance(self.sort_direction, str) or self.sort_direction not in {"asc", "desc"}:
            raise InvalidExportOptions("unknown bibliography sort direction")
        if file_format == "commonmeta" and (
            not self.include_abstract
            or self.doi_policy != "include"
            or self.url_policy != "include"
            or self.excluded_fields
        ):
            raise InvalidExportOptions(
                "Commonmeta preserves the complete Work; content exclusions are not supported"
            )
        if (
            not isinstance(self.excluded_fields, tuple)
            or len(self.excluded_fields) > 100
            or any(
                not isinstance(field, str) or field.casefold() not in _csl_field_names()
                for field in self.excluded_fields
            )
        ):
            raise InvalidExportOptions("excluded fields must use standard CSL field names")
        if self.excluded_fields:
            if file_format is not None and file_format not in {"csl", "csl-json"}:
                raise InvalidExportOptions(
                    "field exclusions are supported only for CSL-JSON and citation rendering"
                )
            required = {"id", "type", "citation-key"}
            if required.intersection(field.casefold() for field in self.excluded_fields):
                raise InvalidExportOptions(
                    "cannot exclude required bibliography identity/type fields"
                )
        if not isinstance(self.citation_key_formula, str) or len(self.citation_key_formula) > 1000:
            raise InvalidExportOptions(
                "citation key formula must be a string of at most 1000 characters"
            )
        return self

    def includes_url(self, *, has_doi: bool) -> bool:
        return self.url_policy == "include" or (self.url_policy == "omit_when_doi" and not has_doi)
