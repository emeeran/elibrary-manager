"""Audiobook indexing, playback, and Audible metadata sync (spec 016)."""

from __future__ import annotations

import asyncio
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_config
from app.exceptions import (
    ResourceNotFoundError,
    UploadTooLargeError,
    ValidationError,
)
from app.logging_config import get_logger
from app.models import Audiobook
from app.parsers.audio_parser import AudioParser
from app.repositories import AudiobookRepository
from app.schemas import (
    AudibleMetadataResponse,
    AudiobookCreate,
    AudiobookDetailResponse,
    AudiobookListResponse,
    AudiobookProgressUpdate,
    AudiobookResponse,
    AudiobookUpdate,
)
from app.services.audible_service import AudibleMetadata, AudibleService
from app.utils import hash_path

logger = get_logger(__name__)

_MEDIA_TYPES: dict[str, str] = {
    ".m4b": "audio/mp4",
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
    ".aax": "audio/mp4",
    ".aaxc": "audio/mp4",
    ".mp3": "audio/mpeg",
    ".flac": "audio/flac",
    ".ogg": "audio/ogg",
    ".oga": "audio/ogg",
    ".opus": "audio/ogg",
    ".aac": "audio/aac",
}

_UPLOAD_CHUNK = 1024 * 1024


def _media_type(path: str) -> str:
    """Return the HTTP media type for an audio file."""
    return _MEDIA_TYPES.get(Path(path).suffix.lower(), "application/octet-stream")


def _signature_ok(ext: str, header: bytes) -> bool:
    """Check that an upload's magic bytes match its claimed extension."""
    if ext in {".m4b", ".m4a", ".mp4", ".aax", ".aaxc"}:
        return header[4:8] == b"ftyp"
    if ext == ".mp3":
        return header.startswith(b"ID3") or (
            len(header) >= 2 and header[0] == 0xFF and (header[1] & 0xE0) == 0xE0
        )
    if ext == ".flac":
        return header.startswith(b"fLaC")
    if ext in {".ogg", ".oga", ".opus"}:
        return header.startswith(b"OggS")
    if ext == ".aac":
        # ADTS sync word: 12 bits set.
        return len(header) >= 2 and header[0] == 0xFF and (header[1] & 0xF0) == 0xF0
    return False


class AudiobookService:
    """Service layer for the audiobook library (spec 016)."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.repo = AudiobookRepository(session)
        self.parser = AudioParser()
        self.config = get_config()

    # ------------------------------------------------------------------ #
    # Responses
    # ------------------------------------------------------------------ #

    @staticmethod
    def to_response(audiobook: Audiobook) -> AudiobookResponse:
        """Convert an ORM row to the summary schema."""
        return AudiobookResponse.model_validate(audiobook)

    @staticmethod
    def to_detail_response(audiobook: Audiobook) -> AudiobookDetailResponse:
        """Convert an ORM row (with chapters loaded) to the detail schema."""
        return AudiobookDetailResponse.model_validate(audiobook)

    # ------------------------------------------------------------------ #
    # Reads
    # ------------------------------------------------------------------ #

    async def list_audiobooks(
        self,
        page: int = 1,
        page_size: int = 50,
        search: str | None = None,
        favorites_only: bool = False,
        include_deleted: bool = False,
        sort_by: str = "added_date",
        sort_dir: str = "desc",
    ) -> AudiobookListResponse:
        """Return a paginated audiobook listing."""
        page = max(page, 1)
        page_size = min(max(page_size, 1), 500)
        skip = (page - 1) * page_size
        items, total = await self.repo.list_with_count(
            skip=skip,
            limit=page_size,
            search=search,
            favorites_only=favorites_only,
            include_deleted=include_deleted,
            sort_by=sort_by,
            sort_dir=sort_dir,
        )
        return AudiobookListResponse(
            audiobooks=[self.to_response(item) for item in items],
            total=total,
            page=page,
            page_size=page_size,
        )

    async def get(self, audiobook_id: int) -> AudiobookDetailResponse:
        """Return one audiobook with its chapters."""
        return self.to_detail_response(await self.repo.get_by_id_or_404(audiobook_id))

    async def get_chapters(self, audiobook_id: int) -> list[dict[str, Any]]:
        """Return chapter markers for one audiobook."""
        chapters = await self.repo.get_chapters(audiobook_id)
        return [
            {
                "id": chapter.id,
                "chapter_index": chapter.chapter_index,
                "title": chapter.title,
                "start_seconds": chapter.start_seconds,
                "end_seconds": chapter.end_seconds,
            }
            for chapter in chapters
        ]

    # ------------------------------------------------------------------ #
    # Indexing
    # ------------------------------------------------------------------ #

    async def scan(self, directory: str | None = None) -> dict[str, Any]:
        """Index every supported audio file under a directory.

        Args:
            directory: Directory to scan; defaults to ``AUDIOBOOKS_PATH``.

        Returns:
            Counts of scanned/imported/skipped/errored files.
        """
        root = os.path.realpath(self.config.audiobooks_path)
        target = os.path.realpath(directory or self.config.audiobooks_path)
        if not await asyncio.to_thread(os.path.isdir, target):
            raise ValidationError(
                "Audiobook directory does not exist", {"directory": target}
            )
        if os.path.commonpath([target, root]) != root:
            raise ValidationError(
                "Audiobook scans must stay inside the configured audiobook folder",
                {"directory": target, "audiobooks_path": root},
            )

        files = await asyncio.to_thread(self._walk, target)
        scanned = imported = skipped = errors = 0
        for path in files:
            scanned += 1
            if await self.repo.get_by_path(path) is not None:
                skipped += 1
                continue
            try:
                await self.import_path(path)
                imported += 1
            except Exception:
                errors += 1
                logger.warning("Failed to index audiobook: %s", path, exc_info=True)

        return {
            "path": target,
            "scanned": scanned,
            "imported": imported,
            "skipped": skipped,
            "errors": errors,
        }

    def _walk(self, root: str) -> list[str]:
        """Return supported audio files under ``root`` (blocking)."""
        found: list[str] = []
        for dirpath, _dirnames, filenames in os.walk(root):
            for filename in filenames:
                if Path(filename).suffix.lower() in AudioParser.SUPPORTED_FORMATS:
                    found.append(os.path.join(dirpath, filename))
        return found

    async def import_path(self, path: str) -> Audiobook:
        """Index a single audio file (idempotent on path)."""
        absolute = os.path.abspath(path)
        if Path(absolute).suffix.lower() not in AudioParser.SUPPORTED_FORMATS:
            raise ValidationError(
                "Unsupported audiobook format", {"path": absolute}
            )
        if not await asyncio.to_thread(os.path.isfile, absolute):
            raise ResourceNotFoundError("Audiobook file not found", {"path": absolute})

        existing = await self.repo.get_by_path(absolute)
        if existing is not None:
            return existing

        metadata = await asyncio.to_thread(self.parser.extract, absolute)
        cover_path = None
        if metadata.cover_data:
            cover_path = await asyncio.to_thread(
                self._write_cover, metadata.cover_data, metadata.cover_mime, absolute
            )

        data = AudiobookCreate(
            title=metadata.title,
            author=metadata.author,
            narrator=metadata.narrator,
            asin=metadata.asin,
            series=metadata.series,
            series_index=metadata.series_index,
            publisher=metadata.publisher,
            publish_date=metadata.publish_date,
            description=metadata.description,
            language=metadata.language,
            path=absolute,
            cover_path=cover_path,
            format=metadata.format,
            duration_seconds=metadata.duration_seconds,
            file_size=await asyncio.to_thread(os.path.getsize, absolute),
            total_chapters=len(metadata.chapters),
            drm_protected=metadata.drm_protected,
        )
        audiobook = await self.repo.create(data)
        chapters = [
            (
                index,
                chapter.title[:500],
                chapter.start_seconds,
                chapter.end_seconds,
            )
            for index, chapter in enumerate(metadata.chapters)
        ]
        await self.repo.replace_chapters(audiobook.id, chapters)
        await self.session.refresh(audiobook)
        logger.info("Indexed audiobook: %s", audiobook.title)
        return audiobook

    def _write_cover(self, data: bytes, mime: str | None, key: str) -> str:
        """Write (and downscale) cover art, returning a filename."""
        from io import BytesIO

        from PIL import Image

        try:
            image: Image.Image = Image.open(BytesIO(data))
            with image:
                image.thumbnail((800, 800))
                if image.mode not in ("RGB", "L"):
                    image = image.convert("RGB")
                out = BytesIO()
                image.save(out, format="JPEG", quality=85)
                payload = out.getvalue()
        except Exception:
            payload = data

        os.makedirs(self.config.audiobook_covers_path, exist_ok=True)
        filename = f"{hash_path(key)}.jpg"
        with open(os.path.join(self.config.audiobook_covers_path, filename), "wb") as handle:
            handle.write(payload)
        return filename

    async def save_upload(self, upload: UploadFile) -> str:
        """Persist an uploaded audio file and return its path.

        Streams to disk in 1 MiB chunks so a multi-gigabyte M4B is never held
        in memory. Enforces ``AUDIOBOOK_MAX_UPLOAD_SIZE_MB`` and magic-byte
        signature checks.
        """
        filename = os.path.basename(upload.filename or "")
        ext = Path(filename).suffix.lower()
        if ext not in AudioParser.SUPPORTED_FORMATS:
            raise ValidationError(
                "Unsupported audiobook format", {"filename": filename, "format": ext}
            )
        if not filename:
            raise ValidationError("A filename is required", {})

        os.makedirs(self.config.audiobooks_path, exist_ok=True)
        target = self._unique_path(self.config.audiobooks_path, filename)
        max_bytes = self.config.audiobook_max_upload_size_mb * 1024 * 1024
        written = 0

        header = await upload.read(16)
        if not _signature_ok(ext, header):
            raise ValidationError(
                "File contents do not match the audio extension", {"filename": filename}
            )

        try:
            with open(target, "wb") as handle:
                handle.write(header)
                written += len(header)
                while True:
                    chunk = await upload.read(_UPLOAD_CHUNK)
                    if not chunk:
                        break
                    written += len(chunk)
                    if written > max_bytes:
                        raise UploadTooLargeError(
                            "Audiobook exceeds the configured upload size limit",
                            {"limit_mb": self.config.audiobook_max_upload_size_mb},
                        )
                    handle.write(chunk)
        except Exception:
            if os.path.exists(target):
                os.remove(target)
            raise
        finally:
            await upload.close()

        return target

    @staticmethod
    def _unique_path(directory: str, filename: str) -> str:
        """Return a non-conflicting path inside ``directory``."""
        stem = Path(filename).stem
        suffix = Path(filename).suffix
        candidate = os.path.join(directory, filename)
        counter = 1
        while os.path.exists(candidate):
            candidate = os.path.join(directory, f"{stem} ({counter}){suffix}")
            counter += 1
        return candidate

    # ------------------------------------------------------------------ #
    # Mutations
    # ------------------------------------------------------------------ #

    async def update(self, audiobook_id: int, data: AudiobookUpdate) -> AudiobookDetailResponse:
        """Update editable metadata."""
        audiobook = await self.repo.update(audiobook_id, data)
        return self.to_detail_response(audiobook)

    async def delete(self, audiobook_id: int) -> None:
        """Soft-delete an audiobook."""
        await self.repo.soft_delete(audiobook_id)

    async def restore(self, audiobook_id: int) -> AudiobookDetailResponse:
        """Restore a soft-deleted audiobook."""
        return self.to_detail_response(await self.repo.restore(audiobook_id))

    async def update_progress(
        self, audiobook_id: int, payload: AudiobookProgressUpdate
    ) -> AudiobookResponse:
        """Persist a playback position and derived progress percentage."""
        audiobook = await self.repo.get_by_id_or_404(audiobook_id)
        duration = payload.duration_seconds or audiobook.duration_seconds
        position = max(payload.position_seconds, 0.0)
        if payload.progress is not None:
            progress = payload.progress
        elif duration > 0:
            progress = (position / duration) * 100.0
        else:
            progress = 0.0

        audiobook.last_position_seconds = position
        audiobook.progress = min(max(progress, 0.0), 100.0)
        audiobook.last_played_date = datetime.now(UTC)
        if payload.duration_seconds and payload.duration_seconds > 0:
            audiobook.duration_seconds = payload.duration_seconds
        await self.session.flush()
        await self.session.refresh(audiobook)
        return self.to_response(audiobook)

    # ------------------------------------------------------------------ #
    # Streaming
    # ------------------------------------------------------------------ #

    async def stream_target(self, audiobook_id: int) -> tuple[str, str]:
        """Resolve an audiobook to ``(absolute_path, media_type)``.

        Raises ``ResourceNotFoundError`` if the file has moved or been removed.
        """
        audiobook = await self.repo.get_by_id_or_404(audiobook_id)
        if not await asyncio.to_thread(os.path.isfile, audiobook.path):
            raise ResourceNotFoundError(
                "Audiobook file is missing from storage", {"path": audiobook.path}
            )
        return audiobook.path, _media_type(audiobook.path)

    # ------------------------------------------------------------------ #
    # Audible metadata sync
    # ------------------------------------------------------------------ #

    async def lookup_audible(self, asin: str) -> AudibleMetadataResponse:
        """Preview Audible metadata for an ASIN without saving it."""
        metadata = await AudibleService.lookup(asin)
        return self._audible_response(metadata)

    async def sync_audible(
        self, audiobook_id: int
    ) -> tuple[AudiobookDetailResponse, AudibleMetadataResponse]:
        """Fill an audiobook's metadata from Audible by its ASIN."""
        audiobook = await self.repo.get_by_id_or_404(audiobook_id)
        if not audiobook.asin:
            raise ValidationError(
                "Audiobook has no ASIN to look up", {"audiobook_id": audiobook_id}
            )
        metadata = await AudibleService.lookup(audiobook.asin)
        await self._apply_audible(audiobook, metadata)
        await self.session.flush()
        await self.session.refresh(audiobook)
        return self.to_detail_response(audiobook), self._audible_response(metadata)

    async def sync_all_audible(self) -> dict[str, Any]:
        """Sync every non-deleted audiobook that has an ASIN.

        Lookups run with a small concurrency cap so a large library does not
        hammer the catalog endpoint. Per-item failures are reported, not fatal.
        """
        items = await self.repo.list_with_asin()
        semaphore = asyncio.Semaphore(3)
        synced = 0
        errors: list[str] = []

        async def sync_one(audiobook: Audiobook) -> None:
            nonlocal synced
            async with semaphore:
                try:
                    metadata = await AudibleService.lookup(audiobook.asin or "")
                    await self._apply_audible(audiobook, metadata)
                    synced += 1
                except Exception as exc:
                    logger.warning(
                        "Audible sync failed for %s", audiobook.asin, exc_info=True
                    )
                    errors.append(f"{audiobook.title}: {exc}")

        await asyncio.gather(*(sync_one(item) for item in items))
        await self.session.flush()
        return {"synced": synced, "failed": len(errors), "errors": errors}

    async def _apply_audible(self, audiobook: Audiobook, metadata: AudibleMetadata) -> None:
        """Overwrite an audiobook's metadata with an Audible lookup result."""
        if metadata.title:
            audiobook.title = metadata.title[:500]
        if metadata.authors:
            audiobook.author = ", ".join(metadata.authors)[:300]
        if metadata.narrators:
            audiobook.narrator = ", ".join(metadata.narrators)[:300]
        if metadata.publisher:
            audiobook.publisher = metadata.publisher[:300]
        if metadata.publish_date:
            audiobook.publish_date = metadata.publish_date[:50]
        if metadata.description:
            audiobook.description = metadata.description[:40000]
        if metadata.language:
            audiobook.language = metadata.language[:30]
        if metadata.series:
            audiobook.series = metadata.series[:255]
        if metadata.series_index is not None:
            audiobook.series_index = metadata.series_index
        if metadata.duration_seconds > 0:
            audiobook.duration_seconds = metadata.duration_seconds
        if metadata.cover_url:
            cover = await AudibleService.download_cover(metadata.cover_url)
            if cover:
                data, _mime = cover
                audiobook.cover_path = await asyncio.to_thread(
                    self._write_cover, data, _mime, f"audible:{audiobook.asin}"
                )

    @staticmethod
    def _audible_response(metadata: AudibleMetadata) -> AudibleMetadataResponse:
        """Convert the service dataclass to its API schema."""
        return AudibleMetadataResponse(
            asin=metadata.asin,
            title=metadata.title,
            subtitle=metadata.subtitle,
            authors=metadata.authors,
            narrators=metadata.narrators,
            publisher=metadata.publisher,
            publish_date=metadata.publish_date,
            description=metadata.description,
            language=metadata.language,
            duration_seconds=metadata.duration_seconds,
            cover_url=metadata.cover_url,
            series=metadata.series,
            series_index=metadata.series_index,
        )
