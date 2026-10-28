from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, File, Request, UploadFile, status

from quirebase.core.errors import SizeLimitExceeded
from quirebase.library import (
    BibliographyImport,
    BibliographyImportDiagnostic,
    BibliographyImportRecord,
    BibliographyImportSource,
    ImportBatchPreview,
    commit_import_batch,
    discard_import_batch,
    get_import_batch_preview,
    retry_pdf_import_batch,
    stage_identifiers_import_batch,
    stage_import_batch,
    stage_pdf_import_batch,
)
from quirebase.operations.settings import get_effective_settings_model
from quirebase.web.api.common import OkView
from quirebase.web.api.dependencies import ApiUser, Database
from quirebase.web.api.import_schemas import BibliographyImportRequest, IdentifiersImportRequest
from quirebase.web.uploads import upload_chunks

router = APIRouter(tags=["Imports"])


@router.post(
    "/imports/bibliography",
    response_model=ImportBatchPreview,
    status_code=status.HTTP_201_CREATED,
)
async def stage_bibliography_import(
    workspace_id: UUID,
    user: ApiUser,
    db: Database,
    data: BibliographyImportRequest,
    request: Request,
):
    if len(await request.body()) > 10 * 1024 * 1024:
        raise SizeLimitExceeded("normalized bibliography imports are limited to 10 MiB")
    return await stage_import_batch(
        db,
        user,
        workspace_id,
        BibliographyImport(
            format=data.format,
            records=tuple(
                BibliographyImportRecord(
                    data=record.data,
                    row=record.row,
                    citation_key=record.citation_key,
                    source_id=record.source_id,
                )
                for record in data.records
            ),
            diagnostics=tuple(
                BibliographyImportDiagnostic(
                    message=diagnostic.message,
                    severity=diagnostic.severity,
                    row=diagnostic.row,
                    code=diagnostic.code,
                )
                for diagnostic in data.diagnostics
            ),
            source=BibliographyImportSource(
                format=data.source.format,
                converter=data.source.converter,
                version=data.source.version,
                filename=data.source.filename,
            ),
        ),
    )


@router.post(
    "/imports/identifiers",
    response_model=ImportBatchPreview,
    status_code=status.HTTP_201_CREATED,
)
async def stage_identifiers_import(
    workspace_id: UUID, data: IdentifiersImportRequest, user: ApiUser, db: Database
):
    return await stage_identifiers_import_batch(
        db,
        user,
        workspace_id,
        data.identifiers,
        data.provider,
        settings=await get_effective_settings_model(db),
    )


@router.post(
    "/imports/pdfs",
    response_model=ImportBatchPreview,
    status_code=status.HTTP_202_ACCEPTED,
)
async def stage_pdf_import(
    workspace_id: UUID,
    user: ApiUser,
    db: Database,
    pdfs: Annotated[list[UploadFile], File()],
):
    return await stage_pdf_import_batch(
        db,
        user,
        workspace_id,
        [(upload_chunks(pdf), pdf.filename or "") for pdf in pdfs],
        settings=await get_effective_settings_model(db),
    )


@router.get("/imports/{batch_id}", response_model=ImportBatchPreview)
async def import_batch(workspace_id: UUID, batch_id: UUID, user: ApiUser, db: Database):
    return await get_import_batch_preview(db, user, workspace_id, batch_id)


@router.post("/imports/{batch_id}/retry", response_model=ImportBatchPreview)
async def retry_import_batch(workspace_id: UUID, batch_id: UUID, user: ApiUser, db: Database):
    return await retry_pdf_import_batch(db, user, workspace_id, batch_id)


@router.post("/imports/{batch_id}/commit", response_model=OkView)
async def commit_staged_import(
    workspace_id: UUID, batch_id: UUID, user: ApiUser, db: Database
) -> OkView:
    await commit_import_batch(db, user, workspace_id, batch_id)
    return OkView()


@router.delete("/imports/{batch_id}", response_model=OkView)
async def discard_staged_import(
    workspace_id: UUID, batch_id: UUID, user: ApiUser, db: Database
) -> OkView:
    await discard_import_batch(db, user, workspace_id, batch_id)
    return OkView()
