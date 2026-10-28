"""Temporary input adapters and semantic guards for commonmeta-py 0.311.

Keep source conversion defects here, outside Providers and Library policy.
The support matrix and upstream reproducers live in docs/architecture/
item-metadata-json.md and docs/upstream/commonmeta-py-0.311/.
"""

from __future__ import annotations

from copy import deepcopy
from typing import Any
from urllib.parse import quote, urlsplit
from uuid import uuid4

from commonmeta.author_utils import get_authors
from commonmeta.readers.openalex_reader import read_openalex
from commonmeta.schema_utils import json_schema_errors

from inquiro.identifiers import canonical_doi, parse_doi


def reader_input(payload: Any, source: str) -> tuple[Any, str]:
    """Prepare upstream input and its reader, preserving facts before lossy conversion."""
    if source == "csl":
        return _csl_input(payload), source
    if source in {"crossref", "datacite", "openalex"}:
        return _native_provider_input(payload, source)
    return payload, source


def _doi_reader_uri(value: str) -> str:
    # UPSTREAM(commonmeta-py 0.311): readers lowercase non-ASCII DOI characters.
    # Encode the URI first so upstream case folding touches ASCII escapes only;
    # our comparison parser decodes the URI without folding non-ASCII letters.
    if not isinstance(value, str):
        raise TypeError("DOI must be a string")
    parsed = parse_doi(canonical_doi(value), "doi")
    if parsed is None:
        raise ValueError("record DOI is not a valid DOI")
    return f"https://doi.org/{quote(parsed.value, safe='/')}"


def _native_provider_input(payload: dict, source: str) -> tuple[dict, str]:
    if not isinstance(payload, dict):
        raise TypeError("provider record must be a JSON object")
    result = deepcopy(payload)
    key = "DOI" if source == "crossref" else "doi"
    # UPSTREAM(commonmeta-py 0.311): native readers emit raw URI paths and lowercase
    # non-ASCII DOI text. Escape before conversion, including literal percent signs.
    # URI-only lowercasing also keeps hexadecimal escapes identical for deduplication.
    if result.get(key):
        result[key] = _doi_reader_uri(result[key]).lower()
    if source != "openalex":
        return result, source
    identifiers = result.get("ids") or {}
    if not isinstance(identifiers, dict):
        raise TypeError("OpenAlex ids must be a JSON object")
    if identifiers.get("doi"):
        identifiers["doi"] = _doi_reader_uri(identifiers["doi"]).lower()
    # UPSTREAM(commonmeta-py 0.311): the OpenAlex reader uses resolved author
    # profile names instead of this work's byline, which can credit a different
    # name or append a duplicate during sync. Keep its ID/affiliation mapping.
    for credit in result.get("authorships") or []:
        raw_name = credit.get("raw_author_name")
        if isinstance(raw_name, str) and raw_name.strip():
            credit["author"] = {
                **(credit.get("author") or {}),
                "display_name": raw_name.strip(),
            }
    work = read_openalex(result)
    if doi := identifiers.get("doi"):
        # UPSTREAM(commonmeta-py 0.311): OpenAlex's secondary DOI normalizer drops
        # longer prefixes that the existing Inquiro parser accepts. Preserve that
        # confirmed identity after upstream field mapping, before serialization.
        rows = work.get("identifiers") or []
        if not any(row["identifier_type"] == "DOI" and row["identifier"] == doi for row in rows):
            work["identifiers"] = [*rows, {"identifier_type": "DOI", "identifier": doi}]
    return work, "commonmeta"


def _csl_input(payload: dict) -> dict:
    if error := json_schema_errors(payload, "csl"):
        raise ValueError(f"Invalid CSL-JSON record: {error}")
    # UPSTREAM(commonmeta-py 0.311): these reader mappings change the Work type.
    if payload.get("type") in {"article-magazine", "article-newspaper"}:
        raise ValueError("this CSL type has an unreliable upstream conversion; use Commonmeta")
    result = deepcopy(payload)
    # UPSTREAM(commonmeta-py 0.311): the CSL reader prioritizes local record keys
    # over an explicit DOI and can mistake opaque keys for ROR identifiers.
    if doi := payload.get("DOI"):
        result["id"] = _doi_reader_uri(doi)
    elif not isinstance(payload["id"], str) or not urlsplit(payload["id"]).scheme:
        result["id"] = f"urn:uuid:{uuid4()}"

    issued = result.get("issued", {})
    endpoints = issued.get("date-parts", [])
    if len(endpoints) > 1:
        common = []
        # UPSTREAM(commonmeta-py 0.311): the reader keeps only the first endpoint,
        # inventing day precision. Retain only a shared year/month instead.
        for left, right in zip(endpoints[0][:2], endpoints[1][:2], strict=False):
            if left != right:
                break
            common.append(left)
        if common:
            issued["date-parts"] = [common]
        else:
            result.pop("issued", None)
    return result


def csl_contributors(payload: dict) -> list[dict]:
    """Retain CSL's explicit entity types and name facts through upstream utilities."""
    contributors = []
    # UPSTREAM(commonmeta-py 0.311): from_csl supplies a top-level type that
    # get_authors ignores, loses particles/suffixes and assigns Author to editors.
    # Commonmeta has no separate particle/suffix fields: retain particles in
    # the corresponding name parts and suffixes in the complete credited name.
    for field, role in (("author", "Author"), ("editor", "Editor")):
        for name in payload.get(field, []):
            literal = name.get("literal")
            source: dict[str, Any]
            if literal is not None:
                source = {"creatorName": {"type": "Organization", "#text": literal}}
            else:
                family = " ".join(
                    part for part in (name.get("non-dropping-particle"), name.get("family")) if part
                )
                given = " ".join(
                    part for part in (name.get("given"), name.get("dropping-particle")) if part
                )
                full_name = " ".join(part for part in (given, family, name.get("suffix")) if part)
                source = {
                    "creatorName": {"type": "Person", "#text": full_name},
                    "familyName": family,
                    "givenName": given,
                }
            credits = get_authors([source | {"contributor_roles": [role]}])
            if literal is None and name.get("suffix"):
                for credit in credits:
                    credit["person"]["name"] = full_name
            contributors.extend(credits)
    return contributors
