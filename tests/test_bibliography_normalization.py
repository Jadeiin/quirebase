from __future__ import annotations

import json
from copy import deepcopy
from dataclasses import asdict, replace
from uuid import uuid4

import pytest
from import_helpers import bibliography_import
from sqlalchemy import select
from test_http import authenticated_async_client

from quirebase.core.errors import SizeLimitExceeded, ValidationFailure, WorkspaceUnavailable
from quirebase.library import (
    BibliographyImportDiagnostic,
    BibliographyImportRecord,
    commit_import_batch,
    get_import_batch_preview,
    stage_import_batch,
)
from quirebase.models import ImportBatch, Item, User

pytestmark = pytest.mark.anyio


def normalized_payload():
    return {
        "format": "commonmeta",
        "records": [
            {
                "data": {"id": "urn:uuid:source", "type": "Book", "title": "Valid record"},
                "row": 1,
            }
        ],
        "diagnostics": [],
        "source": {"format": "bibtex", "converter": "citation-js", "version": "0.9.0"},
    }


@pytest.mark.parametrize(
    "mutation",
    [
        lambda payload: payload.update(format="auto"),
        lambda payload: payload.update(format="bibtex"),
        lambda payload: payload.pop("source"),
        lambda payload: payload["records"][0].update(data=[]),
        lambda payload: payload["records"][0].update(row=0),
        lambda payload: payload["records"][0].update(row=True),
        lambda payload: payload["records"][0].update(citation_key=123),
        lambda payload: payload["records"][0].update(unknown="value"),
        lambda payload: payload.update(records=payload["records"] * 1001),
        lambda payload: payload.update(
            diagnostics=[{"message": "Bad", "severity": "error"}] * 2001
        ),
        lambda payload: payload.update(diagnostics=[{"message": "Bad", "severity": "info"}]),
    ],
)
async def test_normalized_http_contract_rejects_invalid_envelopes(
    async_db, async_session_factory, tmp_path, monkeypatch, mutation
):
    client, seed, _ = await authenticated_async_client(
        async_db, async_session_factory, tmp_path, monkeypatch
    )
    payload = normalized_payload()
    mutation(payload)
    try:
        response = await client.post(
            f"/api/v1/workspaces/{seed.workspace_id}/imports/bibliography", json=payload
        )
        assert response.status_code == 422, response.text
        assert list(await async_db.scalars(select(ImportBatch))) == []
    finally:
        await client.aclose()


async def test_original_multipart_bibliography_is_rejected(
    async_db, async_session_factory, tmp_path, monkeypatch
):
    client, seed, _ = await authenticated_async_client(
        async_db, async_session_factory, tmp_path, monkeypatch
    )
    try:
        response = await client.post(
            f"/api/v1/workspaces/{seed.workspace_id}/imports/bibliography",
            files={"bibliography": ("references.bib", b"@article{x,title={Example}}")},
        )
        assert response.status_code == 422
    finally:
        await client.aclose()


async def test_bibliography_domain_boundary_enforces_limits_and_authorization(
    async_db, async_session_factory, tmp_path, monkeypatch
):
    client, seed, _ = await authenticated_async_client(
        async_db, async_session_factory, tmp_path, monkeypatch
    )
    try:
        actor = await async_db.get(User, seed.created_by)
        valid = bibliography_import(normalized_payload()["records"][0]["data"])
        for invalid in [
            replace(valid, records=valid.records * 1001),
            replace(valid, diagnostics=(BibliographyImportDiagnostic("Bad", "error"),) * 2001),
            replace(valid, format="auto"),
            replace(valid, records=(replace(valid.records[0], row=0),)),
        ]:
            with pytest.raises(ValidationFailure):
                await stage_import_batch(async_db, actor, seed.workspace_id, invalid)
        with pytest.raises(WorkspaceUnavailable):
            await stage_import_batch(async_db, actor, uuid4(), valid)
        assert list(await async_db.scalars(select(ImportBatch))) == []
    finally:
        await client.aclose()


async def test_normalized_http_body_limit_counts_wire_bytes_including_whitespace(
    async_db, async_session_factory, tmp_path, monkeypatch
):
    client, seed, _ = await authenticated_async_client(
        async_db, async_session_factory, tmp_path, monkeypatch
    )
    try:
        payload = json.dumps(normalized_payload()).encode("utf-8")
        body = payload + b" " * (10 * 1024 * 1024 - len(payload))
        endpoint = f"/api/v1/workspaces/{seed.workspace_id}/imports/bibliography"
        accepted = await client.post(
            endpoint, content=body, headers={"Content-Type": "application/json"}
        )
        assert accepted.status_code == 201, accepted.text
        assert len(accepted.json()["records"]) == 1
        rejected = await client.post(
            endpoint, content=body + b" ", headers={"Content-Type": "application/json"}
        )
        assert rejected.status_code == 413, rejected.text
        assert rejected.json()["code"] == "content_too_large"
        assert len(list(await async_db.scalars(select(ImportBatch)))) == 1
    finally:
        await client.aclose()


async def test_direct_library_import_enforces_the_total_utf8_byte_boundary(
    async_db, async_session_factory, tmp_path, monkeypatch
):
    client, seed, _ = await authenticated_async_client(
        async_db, async_session_factory, tmp_path, monkeypatch
    )
    try:
        actor = await async_db.get(User, seed.created_by)
        work = normalized_payload()["records"][0]["data"]
        # Every Work stays below 1 MiB, so this exercises the complete envelope
        # limit independently of the per-Work check. Unicode must count as bytes.
        data = bibliography_import(
            [work | {"description": "é" * 500_000} for _ in range(10)]
            + [work | {"description": ""}]
        )
        remaining = 10 * 1024 * 1024 - len(
            json.dumps(asdict(data), ensure_ascii=False).encode("utf-8")
        )
        final = replace(data.records[-1], data=work | {"description": "x" * remaining})
        data = replace(data, records=(*data.records[:-1], final))
        oversized = replace(final, data=final.data | {"description": "x" * (remaining + 1)})
        with pytest.raises(SizeLimitExceeded, match="10 MiB"):
            await stage_import_batch(
                async_db,
                actor,
                seed.workspace_id,
                replace(data, records=(*data.records[:-1], oversized)),
            )
        assert list(await async_db.scalars(select(ImportBatch))) == []
        preview = await stage_import_batch(async_db, actor, seed.workspace_id, data)
        assert len(preview.records) == 11
        assert preview.errors == ()
    finally:
        await client.aclose()


async def test_work_utf8_byte_limit_is_inclusive_and_keeps_valid_siblings(
    async_db, async_session_factory, tmp_path, monkeypatch
):
    client, seed, _ = await authenticated_async_client(
        async_db, async_session_factory, tmp_path, monkeypatch
    )
    try:
        work = normalized_payload()["records"][0]["data"] | {"description": ""}
        remaining = 1024 * 1024 - len(json.dumps(work, ensure_ascii=False).encode("utf-8"))
        work["description"] = "é" * (remaining // 2) + "x" * (remaining % 2)
        payload = normalized_payload()
        payload["records"] = [
            {"data": work, "row": 1},
            {"data": work | {"description": work["description"] + "x"}, "row": 2},
            {"data": work | {"description": "Valid sibling"}, "row": 3},
        ]
        response = await client.post(
            f"/api/v1/workspaces/{seed.workspace_id}/imports/bibliography", json=payload
        )
        assert response.status_code == 201, response.text
        preview = response.json()
        assert [record["row"] for record in preview["records"]] == [1, 3]
        assert preview["records"][0]["metadata"]["description"] == work["description"]
        assert [(error["row"], error["code"]) for error in preview["errors"]] == [
            (2, "invalid_item")
        ]
        assert "1 MiB" in preview["errors"][0]["message"]
    finally:
        await client.aclose()


async def test_normalized_records_preserve_provenance_and_isolate_bad_work_and_keys(
    async_db, async_session_factory, tmp_path, monkeypatch
):
    client, seed, _ = await authenticated_async_client(
        async_db, async_session_factory, tmp_path, monkeypatch
    )
    try:
        actor = await async_db.get(User, seed.created_by)
        value = normalized_payload()["records"][0]["data"]
        original = deepcopy(value)
        data = bibliography_import(value)
        data = replace(
            data,
            records=(
                BibliographyImportRecord(value, 4, "StableKey", "source-key"),
                BibliographyImportRecord(value, 5, "x" * 129),
                BibliographyImportRecord(value | {"title": ""}, 6),
                BibliographyImportRecord(value | {"type": "UnknownType"}, 7),
            ),
            diagnostics=(
                BibliographyImportDiagnostic("Original parser warning", "warning", row=2),
            ),
        )
        preview = await stage_import_batch(async_db, actor, seed.workspace_id, data)
        assert len(preview.records) == 1
        record = preview.records[0]
        assert (record.row, record.source_id, record.citation_key) == (4, "source-key", "StableKey")
        assert record.bibliography_source == data.source
        assert [(error.row, error.code) for error in preview.errors] == [
            (2, None),
            (5, "invalid_item"),
            (6, "invalid_item"),
            (7, "invalid_record"),
        ]
        batch_id = preview.id
        async_db.expunge_all()
        actor = await async_db.get(User, actor.id)
        reloaded = await get_import_batch_preview(async_db, actor, seed.workspace_id, batch_id)
        assert reloaded.records == preview.records
        ids = await commit_import_batch(async_db, actor, seed.workspace_id, batch_id)
        assert await commit_import_batch(async_db, actor, seed.workspace_id, batch_id) == ids
        item = await async_db.get(Item, ids[0])
        assert item.work == original and item.citation_key == "StableKey"
        assert (await async_db.get(ImportBatch, batch_id)).records == []
    finally:
        await client.aclose()
