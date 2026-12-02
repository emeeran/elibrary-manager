"""Tests for audiobook support (spec 016).

Audiobook parsing is exercised against genuinely valid (tiny) MP3 frames with
ID3 tags and CHAP chapters written by mutagen — no network and no binary
fixtures in the repo. Audible catalog calls are monkeypatched at the module
entry point so the suite never reaches the network.
"""

from __future__ import annotations

import io
from pathlib import Path

import pytest
from app.config import get_config
from app.models import Audiobook
from app.parsers.audio_parser import AudioParser, asin_from_filename
from app.repositories import AudiobookRepository
from app.schemas import AudiobookCreate
from app.services import audible_service
from app.services.audible_service import AudibleService
from app.services.audiobook_service import AudiobookService

pytestmark = pytest.mark.asyncio

# Valid MPEG-1 Layer III frames (mutagen reads these as a real MP3).
_MP3_FRAME = b"\xff\xfb\x90\x64" + b"\x00" * 413


def _write_mp3(
    path: Path,
    *,
    title: str = "Tiny Audiobook",
    author: str = "Ada Author",
    asin: str = "B08G9PRS1K",
    narrator: str = "Nora Narrator",
    with_cover: bool = False,
) -> Path:
    """Write a tiny but valid MP3 with ID3 tags and two CHAP chapters."""
    path.write_bytes(_MP3_FRAME * 20)

    from mutagen.id3 import APIC, CHAP, ID3, TIT2, TPE1, TXXX
    from mutagen.mp3 import MP3

    audio = MP3(str(path))
    tags = ID3()
    tags.add(TIT2(encoding=3, text=[title]))
    tags.add(TPE1(encoding=3, text=[author]))
    tags.add(TXXX(encoding=3, desc="ASIN", text=[asin]))
    tags.add(TXXX(encoding=3, desc="NARRATOR", text=[narrator]))

    first = CHAP()
    first.element_id = "ch1"
    first.start_time = 0
    first.end_time = 1000
    first.sub_frames = [TIT2(encoding=3, text=["Opening"])]
    tags.add(first)

    second = CHAP()
    second.element_id = "ch2"
    second.start_time = 1000
    second.end_time = 2500
    second.sub_frames = [TIT2(encoding=3, text=["Closing"])]
    tags.add(second)

    if with_cover:
        from PIL import Image

        buffer = io.BytesIO()
        Image.new("RGB", (8, 8), (20, 40, 80)).save(buffer, format="PNG")
        tags.add(APIC(encoding=3, mime="image/png", type=3, desc="Cover", data=buffer.getvalue()))

    audio.tags = tags
    audio.save()
    return path


async def _seed(db_session, path: Path, **overrides) -> Audiobook:
    """Insert an audiobook row directly through the repository."""
    data = AudiobookCreate(
        title=overrides.pop("title", "Seeded Audiobook"),
        path=str(path),
        format=overrides.pop("format", "MP3"),
        duration_seconds=overrides.pop("duration_seconds", 120.0),
        file_size=overrides.pop("file_size", 100),
        **overrides,
    )
    audiobook = await AudiobookRepository(db_session).create(data)
    await db_session.flush()
    return audiobook


_AUDIBLE_PAYLOAD = {
    "product": {
        "asin": "B08G9PRS1K",
        "title": "Project Hail Mary",
        "subtitle": "A Novel",
        "authors": [{"name": "Andy Weir"}],
        "narrators": [{"name": "Ray Porter"}],
        "publisher_name": "Audible Studios",
        "publisher_summary": "<p>Ryland Grace is <b>alone</b>.</p>",
        "release_date": "2021-05-04",
        "language": "english",
        "runtime_length_min": 969,
        "product_images": {"500": "https://m.media-amazon.com/cover.jpg"},
        "series": [{"name": "Hail Mary", "sequence": "1"}],
    }
}


# --------------------------------------------------------------------- #
# Parser
# --------------------------------------------------------------------- #


async def test_mp3_metadata_and_chapters(tmp_path: Path) -> None:
    path = _write_mp3(tmp_path / "book.mp3", with_cover=True)

    metadata = AudioParser().extract(str(path))

    assert metadata.title == "Tiny Audiobook"
    assert metadata.author == "Ada Author"
    assert metadata.narrator == "Nora Narrator"
    assert metadata.asin == "B08G9PRS1K"
    assert metadata.format == "MP3"
    assert metadata.duration_seconds > 0
    assert [chapter.title for chapter in metadata.chapters] == ["Opening", "Closing"]
    assert metadata.chapters[0].start_seconds == 0
    assert metadata.chapters[1].start_seconds == 1.0
    assert metadata.cover_data is not None
    assert metadata.cover_mime == "image/jpeg"
    assert metadata.drm_protected is False


async def test_asin_from_filename() -> None:
    assert asin_from_filename("/books/Project Hail Mary [B08G9PRS1K].m4b") == "B08G9PRS1K"
    assert asin_from_filename("/books/No Asin Here.m4b") is None


async def test_aax_is_flagged_drm() -> None:
    assert AudioParser.format_for_path("book.aaxc") == "AAXC"
    assert ".aaxc" in AudioParser.SUPPORTED_FORMATS
    assert ".aax" in AudioParser.SUPPORTED_FORMATS


async def test_missing_file_raises(tmp_path: Path) -> None:
    from app.exceptions import EbookParsingError

    with pytest.raises(EbookParsingError):
        AudioParser().extract(str(tmp_path / "missing.mp3"))


async def test_unreadable_aaxc_still_indexes_as_drm(tmp_path: Path) -> None:
    path = tmp_path / "Encrypted [B08G9PRS1K].aaxc"
    path.write_bytes(b"not-a-real-container")

    metadata = AudioParser().extract(str(path))

    assert metadata.drm_protected is True
    assert metadata.format == "AAXC"
    assert metadata.title == "Encrypted [B08G9PRS1K]"
    assert metadata.asin == "B08G9PRS1K"
    assert len(metadata.chapters) == 1


# --------------------------------------------------------------------- #
# Scan / import
# --------------------------------------------------------------------- #


async def test_scan_imports_and_skips_duplicates(
    db_session, tmp_path: Path, monkeypatch
) -> None:
    config = get_config()
    scan_dir = tmp_path / "audiobooks"
    covers_dir = tmp_path / "covers"
    scan_dir.mkdir()
    covers_dir.mkdir()
    monkeypatch.setattr(config, "audiobooks_path", str(scan_dir))
    monkeypatch.setattr(config, "audiobook_covers_path", str(covers_dir))

    _write_mp3(scan_dir / "one.mp3", title="First Book", with_cover=True)
    _write_mp3(scan_dir / "two.mp3", title="Second Book", with_cover=True)
    (scan_dir / "notes.txt").write_text("not audio")

    service = AudiobookService(db_session)
    first = await service.scan()
    assert first == {
        "path": str(scan_dir),
        "scanned": 2,
        "imported": 2,
        "skipped": 0,
        "errors": 0,
    }

    rows = (await service.list_audiobooks(page_size=10)).audiobooks
    assert {row.title for row in rows} == {"First Book", "Second Book"}
    assert all(row.total_chapters == 2 for row in rows)
    assert all(row.narrator == "Nora Narrator" for row in rows)
    assert all(row.cover_path for row in rows)

    second = await service.scan()
    assert second["imported"] == 0
    assert second["skipped"] == 2


async def test_import_path_rejects_non_audio(db_session, tmp_path: Path) -> None:
    from app.exceptions import ValidationError

    text = tmp_path / "book.txt"
    text.write_text("hello")
    with pytest.raises(ValidationError):
        await AudiobookService(db_session).import_path(str(text))


# --------------------------------------------------------------------- #
# API: list / detail / update / progress / delete / restore
# --------------------------------------------------------------------- #


async def test_audiobook_crud_and_progress(client, db_session, tmp_path: Path) -> None:
    path = tmp_path / "seed.mp3"
    path.write_bytes(b"0123456789")
    seeded = await _seed(db_session, path)

    listing = await client.get("/api/audiobooks")
    assert listing.status_code == 200
    body = listing.json()
    assert body["total"] == 1
    assert body["audiobooks"][0]["id"] == seeded.id

    detail = await client.get(f"/api/audiobooks/{seeded.id}")
    assert detail.status_code == 200
    assert detail.json()["chapters"] == []

    updated = await client.put(
        f"/api/audiobooks/{seeded.id}",
        json={
            "author": "Ursula Author",
            "narrator": "Nate Narrator",
            "asin": "B08G9PRS1K",
            "series": "Earthsea",
            "series_index": 2,
        },
    )
    assert updated.status_code == 200
    assert updated.json()["author"] == "Ursula Author"
    assert updated.json()["narrator"] == "Nate Narrator"
    assert updated.json()["series_index"] == 2

    progress = await client.post(
        f"/api/audiobooks/{seeded.id}/progress",
        json={"position_seconds": 60, "duration_seconds": 120},
    )
    assert progress.status_code == 200
    assert progress.json()["progress"] == pytest.approx(50.0)
    assert progress.json()["last_position_seconds"] == pytest.approx(60.0)

    deleted = await client.delete(f"/api/audiobooks/{seeded.id}")
    assert deleted.status_code == 204
    assert (await client.get("/api/audiobooks")).json()["total"] == 0
    assert (await client.get("/api/audiobooks?include_deleted=true")).json()["total"] == 1

    restored = await client.post(f"/api/audiobooks/{seeded.id}/restore")
    assert restored.status_code == 200
    assert restored.json()["is_deleted"] is False


async def test_stream_honors_range(client, db_session, tmp_path: Path) -> None:
    path = tmp_path / "range.mp3"
    path.write_bytes(b"0123456789")
    seeded = await _seed(db_session, path)

    partial = await client.get(
        f"/api/audiobooks/{seeded.id}/stream", headers={"Range": "bytes=2-5"}
    )
    assert partial.status_code == 206
    assert partial.content == b"2345"
    assert partial.headers["content-range"] == "bytes 2-5/10"
    assert partial.headers["accept-ranges"] == "bytes"

    full = await client.get(f"/api/audiobooks/{seeded.id}/stream")
    assert full.status_code == 200
    assert full.content == b"0123456789"


async def test_stream_missing_file_returns_404(client, db_session, tmp_path: Path) -> None:
    seeded = await _seed(db_session, tmp_path / "gone.mp3")
    response = await client.get(f"/api/audiobooks/{seeded.id}/stream")
    assert response.status_code == 404


# --------------------------------------------------------------------- #
# Upload
# --------------------------------------------------------------------- #


async def test_upload_indexes_audiobook(client, tmp_path: Path, monkeypatch) -> None:
    config = get_config()
    upload_dir = tmp_path / "uploads"
    covers_dir = tmp_path / "covers"
    upload_dir.mkdir()
    covers_dir.mkdir()
    monkeypatch.setattr(config, "audiobooks_path", str(upload_dir))
    monkeypatch.setattr(config, "audiobook_covers_path", str(covers_dir))

    source = _write_mp3(tmp_path / "source.mp3")
    files = {"file": ("uploaded.mp3", source.read_bytes(), "audio/mpeg")}

    response = await client.post("/api/audiobooks/upload", files=files)
    assert response.status_code == 201
    body = response.json()
    assert body["audiobook"]["title"] == "Tiny Audiobook"
    assert body["audiobook"]["total_chapters"] == 2
    assert (upload_dir / "uploaded.mp3").exists()


async def test_upload_rejects_oversize(client, tmp_path: Path, monkeypatch) -> None:
    config = get_config()
    upload_dir = tmp_path / "uploads"
    upload_dir.mkdir()
    monkeypatch.setattr(config, "audiobooks_path", str(upload_dir))
    monkeypatch.setattr(config, "audiobook_covers_path", str(tmp_path / "covers"))
    monkeypatch.setattr(config, "audiobook_max_upload_size_mb", 0)

    source = _write_mp3(tmp_path / "source.mp3")
    files = {"file": ("big.mp3", source.read_bytes(), "audio/mpeg")}

    response = await client.post("/api/audiobooks/upload", files=files)
    assert response.status_code == 413
    assert not (upload_dir / "big.mp3").exists()


async def test_upload_rejects_non_audio(client, tmp_path: Path, monkeypatch) -> None:
    config = get_config()
    upload_dir = tmp_path / "uploads"
    upload_dir.mkdir()
    monkeypatch.setattr(config, "audiobooks_path", str(upload_dir))
    files = {"file": ("notes.txt", b"plain text", "text/plain")}

    response = await client.post("/api/audiobooks/upload", files=files)
    assert response.status_code == 400


# --------------------------------------------------------------------- #
# Audible metadata sync
# --------------------------------------------------------------------- #


async def test_audible_payload_normalization() -> None:
    metadata = AudibleService.parse("B08G9PRS1K", _AUDIBLE_PAYLOAD)
    assert metadata.title == "Project Hail Mary"
    assert metadata.authors == ["Andy Weir"]
    assert metadata.narrators == ["Ray Porter"]
    assert metadata.publisher == "Audible Studios"
    assert metadata.publish_date == "2021-05-04"
    assert metadata.description == "Ryland Grace is alone."
    assert metadata.duration_seconds == 969 * 60
    assert metadata.series == "Hail Mary"
    assert metadata.series_index == 1.0
    assert metadata.cover_url == "https://m.media-amazon.com/cover.jpg"


async def test_audible_lookup_route(client, monkeypatch) -> None:
    async def fake_fetch(asin: str) -> dict:
        return _AUDIBLE_PAYLOAD

    monkeypatch.setattr(audible_service, "fetch_product", fake_fetch)

    response = await client.post(
        "/api/audiobooks/audible/lookup", json={"asin": "B08G9PRS1K"}
    )
    assert response.status_code == 200
    assert response.json()["title"] == "Project Hail Mary"


async def test_sync_audiobook_from_audible(client, db_session, tmp_path: Path, monkeypatch) -> None:
    async def fake_fetch(asin: str) -> dict:
        return _AUDIBLE_PAYLOAD

    async def no_cover(url: str):
        return None

    monkeypatch.setattr(audible_service, "fetch_product", fake_fetch)
    monkeypatch.setattr(AudibleService, "download_cover", no_cover)

    seeded = await _seed(db_session, tmp_path / "hail.mp3", asin="B08G9PRS1K")

    response = await client.post(f"/api/audiobooks/{seeded.id}/audible-sync")
    assert response.status_code == 200
    body = response.json()
    assert body["metadata"]["title"] == "Project Hail Mary"
    assert body["audiobook"]["author"] == "Andy Weir"
    assert body["audiobook"]["narrator"] == "Ray Porter"
    assert body["audiobook"]["series"] == "Hail Mary"

    refreshed = await db_session.get(Audiobook, seeded.id)
    assert refreshed is not None
    assert refreshed.publisher == "Audible Studios"


async def test_sync_all_audible(client, db_session, tmp_path: Path, monkeypatch) -> None:
    async def fake_fetch(asin: str) -> dict:
        return _AUDIBLE_PAYLOAD

    async def no_cover(url: str):
        return None

    monkeypatch.setattr(audible_service, "fetch_product", fake_fetch)
    monkeypatch.setattr(AudibleService, "download_cover", no_cover)

    await _seed(db_session, tmp_path / "a.mp3", asin="B08G9PRS1K")
    await _seed(db_session, tmp_path / "b.mp3", asin="B08G9PRS1K")
    await _seed(db_session, tmp_path / "c.mp3")

    response = await client.post("/api/audiobooks/audible/sync-all")
    assert response.status_code == 200
    body = response.json()
    assert body["synced"] == 2
    assert body["failed"] == 0


async def test_sync_without_asin_is_rejected(client, db_session, tmp_path: Path) -> None:
    seeded = await _seed(db_session, tmp_path / "noasin.mp3")
    response = await client.post(f"/api/audiobooks/{seeded.id}/audible-sync")
    assert response.status_code == 400


# --------------------------------------------------------------------- #
# Page
# --------------------------------------------------------------------- #


async def test_audiobooks_page_renders(client) -> None:
    response = await client.get("/audiobooks")
    assert response.status_code == 200
    assert "Audiobooks" in response.text
