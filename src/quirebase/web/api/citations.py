from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query
from fastapi.responses import Response

from quirebase.library import (
    BibliographyExport,
    get_item_citation_response,
    get_item_citation_text_response,
)
from quirebase.web.api.dependencies import ApiUser, Database
from quirebase.web.api.export_schemas import BibliographyExportQuery

router = APIRouter(tags=["Citations"])


@router.get("/items/{item_id}/bibliography", response_model=BibliographyExport)
async def export_item_bibliography(
    workspace_id: UUID,
    item_id: UUID,
    user: ApiUser,
    db: Database,
    response: Response,
    data: Annotated[BibliographyExportQuery, Query()],
) -> BibliographyExport:
    response.headers["Cache-Control"] = "private, no-store"
    return await get_item_citation_response(
        db,
        user,
        workspace_id,
        item_id,
        data.file_format,
        style_key=data.style,
        options=data.to_options(),
    )


@router.get(
    "/items/{item_id}/citation/content",
    response_class=Response,
    responses={
        200: {
            "content": {
                "text/plain": {"schema": {"type": "string"}},
                "text/html": {"schema": {"type": "string"}},
            }
        }
    },
)
async def citation_text(
    workspace_id: UUID,
    item_id: UUID,
    user: ApiUser,
    db: Database,
    style: str = "apa",
    output: str = "text",
):
    rendered, media_type = await get_item_citation_text_response(
        db, user, workspace_id, item_id, style_key=style, output=output
    )
    return Response(rendered, media_type=f"{media_type}; charset=utf-8")
