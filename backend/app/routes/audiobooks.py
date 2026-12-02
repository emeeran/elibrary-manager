"""Audiobook routes (spec 016).

All routes live under ``/api/audiobooks`` and are session-gated by
``AuthMiddleware``; mutating methods additionally pass the CSRF origin check.

Audio bytes are served by Starlette's ``FileResponse``, which honors HTTP
``Range`` requests (206 partial content) so the browser can seek inside large
M4B files without downloading them first.
"""

from __future__ import annotations

import os

from fastapi import APIRouter, Depends, File, Query, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.exceptions import ValidationError
from app.logging_config import get_logger
from app.schemas import (
    AudibleLookupRequest,
    AudibleMetadataResponse,
    AudibleSyncAllResponse,
    AudibleSyncResponse,
    AudiobookChapterResponse,
    AudiobookDetailResponse,
    AudiobookListResponse,
    AudiobookProgressUpdate,
    AudiobookResponse,
    AudiobookScanResponse,
    AudiobookUpdate,
    AudiobookUploadResponse,
)
from app.services.audiobook_service import AudiobookService

logger = get_logger(__name__)

router = APIRouter(prefix="/api/audiobooks", tags=["audiobooks"])


@router.get("", response_model=AudiobookListResponse)
async def list_audiobooks(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=500),
    search: str | None = Query(None, max_length=200),
    favorites_only: bool = Query(False),
    include_deleted: bool = Query(False),
    sort_by: str = Query(
        "added_date",
        pattern="^(added_date|title|author|progress|last_played|duration)$",
    ),
    sort_dir: str = Query("desc", pattern="^(asc|desc)$"),
    db: AsyncSession = Depends(get_db),
) -> AudiobookListResponse:
    """List audiobooks with optional search and sorting."""
    service = AudiobookService(db)
    return await service.list_audiobooks(
        page=page,
        page_size=page_size,
        search=search,
        favorites_only=favorites_only,
        include_deleted=include_deleted,
        sort_by=sort_by,
        sort_dir=sort_dir,
    )


@router.post("/scan", response_model=AudiobookScanResponse)
async def scan_audiobooks(
    directory: str | None = Query(None, max_length=1000),
    db: AsyncSession = Depends(get_db),
) -> AudiobookScanResponse:
    """Index audio files under ``AUDIOBOOKS_PATH`` (or an explicit directory)."""
    service = AudiobookService(db)
    result = await service.scan(directory)
    return AudiobookScanResponse(**result)


@router.post("/upload", response_model=AudiobookUploadResponse, status_code=201)
async def upload_audiobook(
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
) -> AudiobookUploadResponse:
    """Upload an audio file into the audiobook library and index it."""
    service = AudiobookService(db)
    path = await service.save_upload(file)
    try:
        audiobook = await service.import_path(path)
    except Exception:
        # Do not leave an unreadable upload behind when parsing fails.
        if os.path.exists(path):
            os.remove(path)
        raise
    return AudiobookUploadResponse(
        audiobook=AudiobookService.to_response(audiobook),
        message="Audiobook uploaded and indexed",
    )


@router.post("/audible/lookup", response_model=AudibleMetadataResponse)
async def lookup_audible(payload: AudibleLookupRequest, db: AsyncSession = Depends(get_db)) -> AudibleMetadataResponse:
    """Preview Audible catalog metadata for an ASIN (no library change)."""
    service = AudiobookService(db)
    return await service.lookup_audible(payload.asin)


@router.post("/audible/sync-all", response_model=AudibleSyncAllResponse)
async def sync_all_audible(db: AsyncSession = Depends(get_db)) -> AudibleSyncAllResponse:
    """Sync metadata for every audiobook that has an ASIN."""
    service = AudiobookService(db)
    result = await service.sync_all_audible()
    return AudibleSyncAllResponse(**result)


@router.get("/{audiobook_id}", response_model=AudiobookDetailResponse)
async def get_audiobook(
    audiobook_id: int, db: AsyncSession = Depends(get_db)
) -> AudiobookDetailResponse:
    """Return one audiobook with its chapter markers."""
    service = AudiobookService(db)
    return await service.get(audiobook_id)


@router.put("/{audiobook_id}", response_model=AudiobookDetailResponse)
async def update_audiobook(
    audiobook_id: int,
    payload: AudiobookUpdate,
    db: AsyncSession = Depends(get_db),
) -> AudiobookDetailResponse:
    """Update audiobook metadata."""
    service = AudiobookService(db)
    return await service.update(audiobook_id, payload)


@router.delete("/{audiobook_id}", status_code=204)
async def delete_audiobook(audiobook_id: int, db: AsyncSession = Depends(get_db)) -> None:
    """Soft-delete an audiobook (the file is left untouched)."""
    service = AudiobookService(db)
    await service.delete(audiobook_id)


@router.post("/{audiobook_id}/restore", response_model=AudiobookDetailResponse)
async def restore_audiobook(
    audiobook_id: int, db: AsyncSession = Depends(get_db)
) -> AudiobookDetailResponse:
    """Restore a soft-deleted audiobook."""
    service = AudiobookService(db)
    return await service.restore(audiobook_id)


@router.get("/{audiobook_id}/chapters", response_model=list[AudiobookChapterResponse])
async def list_chapters(
    audiobook_id: int, db: AsyncSession = Depends(get_db)
) -> list[dict]:
    """Return chapter markers for an audiobook."""
    service = AudiobookService(db)
    return await service.get_chapters(audiobook_id)


@router.post("/{audiobook_id}/progress", response_model=AudiobookResponse)
async def update_progress(
    audiobook_id: int,
    payload: AudiobookProgressUpdate,
    db: AsyncSession = Depends(get_db),
) -> AudiobookResponse:
    """Persist the playback position (seconds) and progress percentage."""
    service = AudiobookService(db)
    return await service.update_progress(audiobook_id, payload)


@router.post("/{audiobook_id}/audible-sync", response_model=AudibleSyncResponse)
async def sync_audiobook(
    audiobook_id: int, db: AsyncSession = Depends(get_db)
) -> AudibleSyncResponse:
    """Fill one audiobook's metadata from the Audible catalog by ASIN."""
    service = AudiobookService(db)
    audiobook, metadata = await service.sync_audible(audiobook_id)
    return AudibleSyncResponse(audiobook=audiobook, metadata=metadata)


@router.get("/{audiobook_id}/stream")
async def stream_audiobook(
    audiobook_id: int, db: AsyncSession = Depends(get_db)
) -> FileResponse:
    """Stream an audiobook file with HTTP Range support for seeking.

    ``FileResponse`` emits ``Accept-Ranges: bytes`` and answers ``Range``
    requests with ``206 Partial Content``. DRM-protected AAX/AAXC files are
    served as-is but cannot be decoded by the browser; the UI flags them.
    """
    service = AudiobookService(db)
    path, media_type = await service.stream_target(audiobook_id)
    if not os.path.isfile(path):  # defense in depth
        raise ValidationError("Audiobook file is missing", {"audiobook_id": audiobook_id})
    return FileResponse(
        path,
        media_type=media_type,
        headers={"Cache-Control": "no-cache"},
    )
