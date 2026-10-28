"""Local interchange through commonmeta-py; format limitations are explicit."""

from __future__ import annotations

import json
import unicodedata
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any
from uuid import uuid4

from commonmeta.schema_utils import schema_file_path

from inquiro.bibliography.keys import evaluate_citation_key_formula, suffixed_citation_key
from inquiro.bibliography.options import BibliographyExportOptions
from inquiro.work import (
    _writer_work,
    read_work,
    validate_work,
    work_schema,
)

BIBLIOGRAPHY_FORMATS = ("csl-json", "commonmeta")


@dataclass(frozen=True)
class ParsedRecord:
    work: dict
    citation_key: str | None = None
    row: int | None = None


@lru_cache(maxsize=1)
def _json_bibliography_types() -> dict[str, list[str]]:
    # Use the same bundled schemas as Work and CSL record validation. Detection
    # checks only the discriminator so malformed siblings retain row diagnostics.
    csl_schema = json.loads(Path(schema_file_path("csl")).read_text(encoding="utf-8"))
    return {
        "commonmeta": work_schema()["$defs"]["type"]["enum"],
        "csl-json": csl_schema["items"]["properties"]["type"]["enum"],
    }


def _json_format_votes(rows: list[Any]) -> set[str]:
    return {
        file_format
        for row in rows
        if isinstance(row, dict) and isinstance(row.get("type"), str)
        for file_format, types in _json_bibliography_types().items()
        if row["type"] in types
    }


def detect_bibliography_format(content: str) -> str:
    """Recognize local interchange syntax without fetching metadata or guessing citations."""
    content = content.lstrip("\ufeff \t\r\n")
    try:
        parsed = json.loads(content)
    except json.JSONDecodeError as error:
        raise ValueError(
            "Could not detect JSON bibliography format. Provide CSL-JSON or Commonmeta."
        ) from error
    rows = parsed if isinstance(parsed, list) else [parsed]
    # Examine every typed record so an invalid sibling cannot misclassify the whole
    # file; records without a recognized type stay available for per-row diagnostics.
    formats = _json_format_votes(rows)
    if not formats:
        raise ValueError(
            "Could not detect a JSON bibliography format. Choose CSL-JSON or Commonmeta "
            "explicitly; records without a recognized type are reported as diagnostics."
        )
    if len(formats) > 1:
        raise ValueError("JSON format is ambiguous; choose CSL-JSON or Commonmeta explicitly")
    return formats.pop()


def parse_bibliography_records(
    content: str, file_format: str
) -> tuple[list[ParsedRecord], list[dict]]:
    """Validate normalized JSON records, isolating malformed siblings."""
    if file_format not in BIBLIOGRAPHY_FORMATS:
        raise ValueError("unsupported normalized bibliography format")
    records, diagnostics = [], []
    try:
        parsed = json.loads(content)
    except json.JSONDecodeError as error:
        return [], [{"severity": "error", "code": "invalid_json", "message": str(error)}]
    inputs = parsed if isinstance(parsed, list) else [parsed]
    for row, payload in enumerate(inputs, 1):
        try:
            if not isinstance(payload, dict):
                raise TypeError("a bibliography record must be a JSON object")
            work = payload if file_format == "commonmeta" else read_work(payload, "csl")
            if file_format != "commonmeta" and (not work.get("id") or ":" not in work["id"]):
                work["id"] = f"urn:uuid:{uuid4()}"
            records.append(ParsedRecord(validate_work(work), row=row))
            if file_format == "csl-json":
                diagnostics.append({
                    "row": row,
                    "severity": "warning",
                    "code": "format_limitations",
                    "message": "Commonmeta conversion supports a subset of CSL-JSON; unsupported source attributes are not retained. Use Commonmeta for lossless interchange.",
                })
        except (ValueError, TypeError, KeyError, RecursionError) as error:
            diagnostics.append({
                "row": row,
                "severity": "error",
                "code": "invalid_record",
                "message": str(error),
            })
    if not inputs:
        diagnostics.append({
            "severity": "error",
            "code": "empty_bibliography",
            "message": "No bibliography records found",
        })
    return records, diagnostics


def export_bibliography_records(
    works: list[dict],
    file_format: str,
    *,
    options: BibliographyExportOptions | None = None,
    citation_keys: list[str | None] | None = None,
) -> str:
    if file_format not in BIBLIOGRAPHY_FORMATS:
        raise ValueError(
            f"unsupported bibliography format; supported formats: {', '.join(BIBLIOGRAPHY_FORMATS)}"
        )
    options = (options or BibliographyExportOptions()).validated(file_format=file_format)
    keys = citation_keys if citation_keys is not None else [None] * len(works)
    if len(keys) != len(works):
        raise ValueError("citation key count does not match Work count")
    prepared = []
    used = set()
    for work, key in zip(works, keys, strict=True):
        work = validate_work(work)
        key = key or evaluate_citation_key_formula(
            options.citation_key_formula, work, force_ascii=options.citation_key_force_ascii
        )
        original, position = key, 0
        while unicodedata.normalize("NFKC", key).casefold() in used:
            position += 1
            key = suffixed_citation_key(original, position)
        used.add(unicodedata.normalize("NFKC", key).casefold())
        prepared.append((work, key))
    if options.sort_by != "input":
        present, missing = [], []
        for row in prepared:
            if (value := _export_sort_key(row, options.sort_by)) is None:
                missing.append(row)
            else:
                present.append((value, row))
        present.sort(key=lambda pair: pair[0], reverse=options.sort_direction == "desc")
        prepared = [row for _, row in present] + missing
    if file_format == "commonmeta":
        return json.dumps([work for work, _ in prepared], ensure_ascii=False)
    from inquiro.bibliography.engine import _work_to_csl_json

    return json.dumps(
        [_work_to_csl_json(_writer_work(work), options, item_id=key) for work, key in prepared],
        ensure_ascii=False,
    )


def _export_sort_key(row: tuple[dict, str], sort_by: str) -> str | None:
    work, key = row
    if sort_by == "citation_key":
        return key.casefold()
    if sort_by == "published":
        # Calendar precision is significant; a timestamp shares its date's key.
        return work["date_published"][:10] if work.get("date_published") else None
    if sort_by == "publication":
        return work.get("container", {}).get("title") or None
    if sort_by == "author":
        for role in ("Author", "Editor"):
            for credit in work.get("contributors", []):
                if role not in credit.get("roles", []):
                    continue
                if credit["type"] == "Person":
                    person = credit["person"]
                    value = (
                        person.get("family_name") or person.get("name") or person.get("given_name")
                    )
                else:
                    value = credit["organization"].get("name")
                if value and value.strip(" "):
                    return value
        return None
    return work.get("title")
