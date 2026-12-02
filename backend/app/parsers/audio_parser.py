"""Audiobook metadata and chapter extraction (spec 016).

Uses ``mutagen`` to read tags, duration, embedded cover art, and chapter
markers from audiobook containers:

* M4B/M4A/MP4/AAX/AAXC — MP4 atoms (``chpl`` chapters, ``covr`` covers)
* MP3 — ID3 frames (``CHAP`` chapters, ``APIC`` covers, ``TXXX`` ASIN)
* FLAC — Vorbis comments + ``PICTURE`` blocks
* OGG/OPUS — Vorbis comments + ``METADATA_BLOCK_PICTURE``

The parser is synchronous (mutagen does blocking file I/O); callers run it via
``asyncio.to_thread``. AAX/AAXC files are recognized and indexed, but they are
DRM-protected — eLM does not remove DRM, so they are flagged ``drm_protected``.
"""

from __future__ import annotations

import base64
import re
from dataclasses import dataclass, field
from io import BytesIO
from pathlib import Path
from typing import Any

from app.exceptions import EbookParsingError
from app.logging_config import get_logger

logger = get_logger(__name__)

_EXT_FORMAT: dict[str, str] = {
    ".m4b": "M4B",
    ".m4a": "M4A",
    ".mp4": "MP4",
    ".mp3": "MP3",
    ".flac": "FLAC",
    ".ogg": "OGG",
    ".oga": "OGG",
    ".opus": "OPUS",
    ".aac": "AAC",
    ".aax": "AAX",
    ".aaxc": "AAXC",
}

DRM_EXTENSIONS = frozenset({".aax", ".aaxc"})

_ASIN_IN_FILENAME = re.compile(r"(?<![A-Z0-9])(B0[A-Z0-9]{8})(?![A-Z0-9])", re.IGNORECASE)

_MAX_EMBEDDED_COVER_BYTES = 5 * 1024 * 1024
_COVER_MAX_EDGE = 800


@dataclass
class AudioChapter:
    """A chapter marker extracted from an audio container."""

    title: str
    start_seconds: float
    end_seconds: float | None = None


@dataclass
class AudioMetadata:
    """Normalized audiobook metadata produced by :class:`AudioParser`."""

    title: str
    format: str
    duration_seconds: float = 0.0
    author: str | None = None
    narrator: str | None = None
    asin: str | None = None
    series: str | None = None
    series_index: float | None = None
    publisher: str | None = None
    publish_date: str | None = None
    description: str | None = None
    language: str | None = None
    drm_protected: bool = False
    chapters: list[AudioChapter] = field(default_factory=list)
    cover_data: bytes | None = None
    cover_mime: str | None = None


def _norm_key(key: Any) -> str:
    """Normalize a tag key to lowercase alphanumerics for fuzzy matching."""
    return re.sub(r"[^a-z0-9]", "", str(key).lower())


def _as_text(value: Any) -> str | None:
    """Convert a mutagen tag value to trimmed text, or None."""
    if value is None:
        return None
    if isinstance(value, bytes):
        try:
            value = value.decode("utf-8", errors="ignore")
        except Exception:
            return None
    if isinstance(value, (list, tuple)):
        parts = [_as_text(item) for item in value]
        text = ", ".join(part for part in parts if part)
    else:
        text = str(value)
    text = text.strip().strip("\x00")
    return text or None


def _pick(fields: dict[str, list[str]], *names: str) -> str | None:
    """Pick the first value whose normalized key matches ``names``.

    Exact key matches win over substring matches, so ``series`` does not
    accidentally return ``seriesindex``.
    """
    for name in names:
        for value in fields.get(name, []):
            if value:
                return value
    for name in names:
        for key, values in fields.items():
            if name in key:
                for value in values:
                    if value:
                        return value
    return None


def _num(value: str | None) -> float | None:
    """Parse a leading number from a string."""
    if not value:
        return None
    match = re.search(r"\d+(?:\.\d+)?", value)
    return float(match.group(0)) if match else None


def _compress_cover(data: bytes, mime: str | None) -> tuple[bytes, str]:
    """Downscale embedded cover art to a sane size; fall back to raw bytes."""
    try:
        from PIL import Image

        image: Image.Image = Image.open(BytesIO(data))
        with image:
            image.thumbnail((_COVER_MAX_EDGE, _COVER_MAX_EDGE))
            if image.mode not in ("RGB", "L"):
                image = image.convert("RGB")
            out = BytesIO()
            image.save(out, format="JPEG", quality=85)
            return out.getvalue(), "image/jpeg"
    except Exception:
        return data, mime or _sniff_image_mime(data)


def _sniff_image_mime(data: bytes) -> str:
    """Best-effort image MIME detection."""
    if data.startswith(b"\xff\xd8"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG"):
        return "image/png"
    if data.startswith(b"GIF8"):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return "image/jpeg"


def asin_from_filename(path: str) -> str | None:
    """Extract an Audible ASIN embedded in a filename, when present."""
    match = _ASIN_IN_FILENAME.search(Path(path).stem)
    return match.group(1).upper() if match else None


class AudioParser:
    """Extract metadata, chapters, and covers from audiobook files."""

    SUPPORTED_FORMATS = frozenset(_EXT_FORMAT)

    @staticmethod
    def format_for_path(path: str) -> str:
        """Return the uppercase container label for a file path."""
        return _EXT_FORMAT.get(Path(path).suffix.lower(), "M4B")

    def extract(self, path: str) -> AudioMetadata:
        """Read an audiobook file and return normalized metadata.

        Args:
            path: Absolute path to an audio file.

        Returns:
            Normalized metadata including chapters and cover bytes.

        Raises:
            EbookParsingError: If the file is missing, unsupported, or mutagen
                cannot read the container.
        """
        ext = Path(path).suffix.lower()
        if ext not in _EXT_FORMAT:
            raise EbookParsingError(
                f"Unsupported audiobook format: {ext}", {"path": path, "format": ext}
            )
        if not Path(path).is_file():
            raise EbookParsingError(f"Audiobook file not found: {path}", {"path": path})

        try:
            from mutagen import File as MutagenFile
        except ImportError as exc:  # pragma: no cover - dependency is declared
            raise EbookParsingError(
                "Audio metadata support is unavailable (mutagen is not installed)",
                {"path": path},
            ) from exc

        try:
            audio = MutagenFile(path)
        except Exception as exc:
            if ext in DRM_EXTENSIONS:
                logger.info("Indexing DRM container without tags: %s", path)
                return self._fallback(path, ext)
            raise EbookParsingError(
                f"Could not read audio container: {Path(path).name}",
                {"path": path, "error": str(exc)},
            ) from exc
        if audio is None or getattr(audio, "info", None) is None:
            if ext in DRM_EXTENSIONS:
                return self._fallback(path, ext)
            raise EbookParsingError(
                f"Unrecognized audio container: {Path(path).name}", {"path": path}
            )

        duration = float(getattr(audio.info, "length", 0.0) or 0.0)
        fields, cover_data, cover_mime = self._read_fields(audio)
        chapters = self._read_chapters(audio, duration)

        title = _pick(fields, "title", "nam", "tit2") or Path(path).stem.replace("_", " ").strip()
        author = _pick(
            fields,
            "artist",
            "art",
            "author",
            "albumartist",
            "aart",
            "composer",
            "wrt",
            "tpe1",
            "tcom",
        )
        narrator = _pick(fields, "narrator", "narratedby", "readby")
        asin = _pick(fields, "asin", "audibleasin") or asin_from_filename(path)
        if asin:
            asin = re.sub(r"[^A-Z0-9]", "", asin.upper())[:10]
            asin = asin if len(asin) == 10 else None

        series = _pick(fields, "series", "mvnm", "seriestitle")
        series_index = _num(
            _pick(fields, "seriesindex", "seriespart", "seriesnumber", "mvin", "part")
        )
        publisher = _pick(fields, "publisher", "pub", "label")
        publish_date = _pick(fields, "date", "day", "releasedate", "publishdate", "year")
        description = _pick(fields, "description", "desc", "ldes", "comment", "comm", "summary")
        language = _pick(fields, "language", "lang")

        if cover_data is not None and len(cover_data) > _MAX_EMBEDDED_COVER_BYTES:
            cover_data = None
        if cover_data is not None:
            cover_data, cover_mime = _compress_cover(cover_data, cover_mime)

        return AudioMetadata(
            title=title[:500],
            format=_EXT_FORMAT[ext],
            duration_seconds=max(duration, 0.0),
            author=author[:300] if author else None,
            narrator=narrator[:300] if narrator else None,
            asin=asin[:20] if asin else None,
            series=series[:255] if series else None,
            series_index=series_index,
            publisher=publisher[:300] if publisher else None,
            publish_date=publish_date[:50] if publish_date else None,
            description=description[:40000] if description else None,
            language=language[:30] if language else None,
            drm_protected=ext in DRM_EXTENSIONS,
            chapters=chapters,
            cover_data=cover_data,
            cover_mime=cover_mime,
        )

    @staticmethod
    def _fallback(path: str, ext: str) -> AudioMetadata:
        """Metadata-only result for an unreadable DRM container."""
        title = Path(path).stem.replace("_", " ").strip() or Path(path).name
        return AudioMetadata(
            title=title[:500],
            format=_EXT_FORMAT[ext],
            asin=asin_from_filename(path),
            drm_protected=True,
            chapters=[AudioChapter("Full audiobook", 0.0, None)],
        )

    # ------------------------------------------------------------------ #
    # Tag reading
    # ------------------------------------------------------------------ #

    def _read_fields(self, audio: Any) -> tuple[dict[str, list[str]], bytes | None, str | None]:
        """Return normalized text fields plus embedded cover bytes/mime."""
        tags = getattr(audio, "tags", None)
        fields: dict[str, list[str]] = {}
        cover_data: bytes | None = None
        cover_mime: str | None = None

        if tags is None:
            return fields, cover_data, cover_mime

        # ID3 (MP3) exposes frame objects through ``items()``; feeding those to
        # ``_as_text`` would store frame reprs. Handle ID3 exclusively below.
        is_id3 = tags.__class__.__module__.startswith("mutagen.id3")

        # MP4/FLAC/OGG tags: dict-like with text or bytes values.
        if not is_id3 and hasattr(tags, "items"):
            for raw_key, raw_value in tags.items():
                key = _norm_key(raw_key)
                if key in {"covr", "coverart"}:
                    continue
                values = raw_value if isinstance(raw_value, list) else [raw_value]
                for value in values:
                    text = _as_text(value)
                    if text:
                        fields.setdefault(key, []).append(text)

        # ID3-specific frames (MP3) — frame IDs and structured frames.
        if hasattr(tags, "getall"):
            for frame_id in ("TIT2", "TPE1", "TPE2", "TCOM", "TALB", "TDRC", "TCON"):
                frame = tags.get(frame_id)
                text = _as_text(getattr(frame, "text", None)) if frame is not None else None
                if text:
                    fields.setdefault(_norm_key(frame_id), []).append(text)
            for frame in tags.getall("TXXX"):
                key = _norm_key(getattr(frame, "desc", ""))
                for text in getattr(frame, "text", []) or []:
                    value = _as_text(text)
                    if key and value:
                        fields.setdefault(key, []).append(value)
            for frame in tags.getall("COMM"):
                text = _as_text(getattr(frame, "text", None))
                if text:
                    fields.setdefault("comment", []).append(text)
            for frame in tags.getall("USLT"):
                text = _as_text(getattr(frame, "text", None))
                if text:
                    fields.setdefault("lyrics", []).append(text)
            for frame in tags.getall("APIC"):
                data = getattr(frame, "data", None)
                if data:
                    cover_data = data
                    cover_mime = getattr(frame, "mime", None)
                    break

        # FLAC pictures.
        pictures = getattr(audio, "pictures", None)
        if pictures:
            picture = pictures[0]
            cover_data = getattr(picture, "data", None)
            cover_mime = getattr(picture, "mime", None)

        # OGG embeds a base64 FLAC picture block.
        picture_block = fields.get("metadatablockpicture") or fields.get("metadata_block_picture")
        if cover_data is None and picture_block:
            try:
                from mutagen.flac import Picture

                picture = Picture(base64.b64decode(picture_block[0]))
                cover_data = picture.data
                cover_mime = picture.mime
            except Exception:
                logger.debug("Could not decode embedded OGG cover", exc_info=True)

        # MP4 cover atom.
        if cover_data is None and tags is not None:
            covr = tags.get("covr") if hasattr(tags, "get") else None
            if covr:
                first = covr[0]
                cover_data = bytes(getattr(first, "data", first))
                image_format = getattr(first, "imageformat", None)
                cover_mime = "image/png" if image_format == 14 else "image/jpeg"

        return fields, cover_data, cover_mime

    # ------------------------------------------------------------------ #
    # Chapters
    # ------------------------------------------------------------------ #

    def _read_chapters(self, audio: Any, duration: float) -> list[AudioChapter]:
        """Read embedded chapters, falling back to one full-file chapter."""
        chapters: list[AudioChapter] = []

        mp4_chapters = getattr(audio, "chapters", None)
        if mp4_chapters:
            for chapter in mp4_chapters:
                chapters.append(
                    AudioChapter(
                        title=_as_text(getattr(chapter, "title", None)) or "Chapter",
                        start_seconds=max(float(getattr(chapter, "start", 0.0) or 0.0), 0.0),
                    )
                )

        tags = getattr(audio, "tags", None)
        if not chapters and tags is not None and hasattr(tags, "getall"):
            for frame in tags.getall("CHAP"):
                title = "Chapter"
                sub_frames = getattr(frame, "sub_frames", None) or []
                # ID3Tags is dict-like but iterates keys, so use ``values()``.
                if hasattr(sub_frames, "values"):
                    candidates = list(sub_frames.values())
                elif isinstance(sub_frames, dict):
                    candidates = list(sub_frames.values())
                else:
                    candidates = list(sub_frames)
                for sub in candidates:
                    if getattr(sub, "FrameID", None) == "TIT2":
                        title = _as_text(getattr(sub, "text", None)) or title
                        break
                start_ms = float(getattr(frame, "start_time", 0) or 0)
                end_ms = float(getattr(frame, "end_time", 0) or 0)
                chapters.append(
                    AudioChapter(
                        title=title,
                        start_seconds=max(start_ms / 1000.0, 0.0),
                        end_seconds=(end_ms / 1000.0) if end_ms > start_ms else None,
                    )
                )

        chapters.sort(key=lambda chapter: chapter.start_seconds)
        if not chapters:
            if duration > 0:
                chapters = [AudioChapter("Full audiobook", 0.0, duration)]
            return chapters

        for index, chapter in enumerate(chapters):
            chapter.start_seconds = max(chapter.start_seconds, 0.0)
            if chapter.end_seconds is None or chapter.end_seconds <= chapter.start_seconds:
                if index + 1 < len(chapters):
                    chapter.end_seconds = chapters[index + 1].start_seconds
                else:
                    chapter.end_seconds = duration if duration > chapter.start_seconds else None
        return chapters
