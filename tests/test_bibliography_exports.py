from __future__ import annotations

import pytest
from test_http import authenticated_async_client
from workspace_helpers import provision_initial_workspace

from quirebase.models import Item, User

pytestmark = pytest.mark.anyio


@pytest.mark.parametrize("direction", ["asc", "desc"])
async def test_selection_sort_preserves_keys_and_distinct_items_with_the_same_work(
    async_db, async_session_factory, tmp_path, monkeypatch, direction
):
    client, seed, _ = await authenticated_async_client(
        async_db, async_session_factory, tmp_path, monkeypatch
    )
    base = f"/api/v1/workspaces/{seed.workspace_id}/items"
    ids = []
    try:
        for title, key in [("Zeta", "dup"), ("Alpha", "dup"), ("Middle", None)]:
            created = await client.post(
                base,
                json={
                    "metadata": {
                        "id": "https://doi.org/10.1234/shared",
                        "type": "JournalArticle",
                        "title": title,
                    },
                    "citation_key": key,
                },
            )
            assert created.status_code == 201, created.text
            ids.append(created.json()["id"])
        options = {
            "file_format": "csl-json",
            "item_ids": [ids[0], ids[1], ids[0], ids[2]],
            "sort_by": "title",
            "sort_direction": direction,
            "citation_key_formula": "shorttitle(1).lower",
            "citation_key_force_ascii": True,
        }
        response = await client.post(f"{base}/bibliography", json=options)
        assert response.status_code == 200, response.text
        records = response.json()["records"]
        expected = [("Alpha", "dupa"), ("Middle", "middle"), ("Zeta", "dup")]
        assert [(row["title"], row["id"]) for row in records] == (
            expected if direction == "asc" else expected[::-1]
        )
        assert all(row["id"] == row["citation-key"] for row in records)
        assert [
            (await client.get(f"{base}/{item_id}")).json()["citation_key"] for item_id in ids
        ] == ["dup", "dup", None]
        response = await client.post(
            f"{base}/bibliography", json=options | {"sort_by": "input", "sort_direction": "desc"}
        )
        assert [row["title"] for row in response.json()["records"]] == ["Zeta", "Alpha", "Middle"]
    finally:
        await client.aclose()


@pytest.mark.parametrize("endpoint", ["item", "workspace"])
@pytest.mark.parametrize("extra", [{"encoding": "unicode"}, {"unexpected": "value"}])
async def test_export_query_rejects_unknown_and_writer_only_options(
    async_db, async_session_factory, tmp_path, monkeypatch, endpoint, extra
):
    client, seed, _ = await authenticated_async_client(
        async_db, async_session_factory, tmp_path, monkeypatch
    )
    base = f"/api/v1/workspaces/{seed.workspace_id}"
    path = f"{base}/items/{seed.id}/bibliography" if endpoint == "item" else f"{base}/bibliography"
    try:
        response = await client.get(path, params={"file_format": "csl-json", **extra})
        assert response.status_code == 422
    finally:
        await client.aclose()


@pytest.mark.parametrize("endpoint", ["item", "workspace", "selection"])
async def test_export_rejects_removed_year_sort(
    async_db, async_session_factory, tmp_path, monkeypatch, endpoint
):
    client, seed, _ = await authenticated_async_client(
        async_db, async_session_factory, tmp_path, monkeypatch
    )
    base = f"/api/v1/workspaces/{seed.workspace_id}"
    options = {"file_format": "csl-json", "sort_by": "year"}
    try:
        if endpoint == "selection":
            response = await client.post(
                f"{base}/items/bibliography", json=options | {"item_ids": [str(seed.id)]}
            )
        else:
            path = (
                f"{base}/items/{seed.id}/bibliography"
                if endpoint == "item"
                else f"{base}/bibliography"
            )
            response = await client.get(path, params=options)
        assert response.status_code == 422
        assert any(error["path"][-1] == "sort_by" for error in response.json()["fields"])
    finally:
        await client.aclose()


async def test_export_scopes_do_not_expose_other_workspace_items(
    async_db, async_session_factory, tmp_path, monkeypatch
):
    client, seed, _ = await authenticated_async_client(
        async_db, async_session_factory, tmp_path, monkeypatch
    )
    outsider = User(username="export-other-workspace", password_hash="unused")
    async_db.add(outsider)
    await async_db.flush()
    workspace = await provision_initial_workspace(async_db, outsider)
    private = Item(
        workspace_id=workspace.id,
        created_by=outsider.id,
        work={"id": "urn:private:work", "type": "Document", "title": "Private export"},
    )
    async_db.add(private)
    await async_db.commit()
    base = f"/api/v1/workspaces/{seed.workspace_id}"
    try:
        single = await client.get(
            f"{base}/items/{private.id}/bibliography", params={"file_format": "commonmeta"}
        )
        assert single.status_code == 404
        selected = await client.post(
            f"{base}/items/bibliography",
            json={"file_format": "commonmeta", "item_ids": [str(seed.id), str(private.id)]},
        )
        assert selected.status_code == 422
        whole = await client.get(f"{base}/bibliography", params={"file_format": "commonmeta"})
        assert whole.status_code == 200
        assert whole.json() == {"format": "commonmeta", "records": [seed.work], "content": None}
        other_workspace = await client.get(
            f"/api/v1/workspaces/{workspace.id}/bibliography", params={"file_format": "commonmeta"}
        )
        assert other_workspace.status_code == 404
        assert (
            "Private export" not in single.text + selected.text + whole.text + other_workspace.text
        )
    finally:
        await client.aclose()
