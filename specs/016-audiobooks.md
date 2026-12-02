# 016 — Audiobooks

**Status:** Active  
**Version:** 1.0.0  
**Last Updated:** 2026-12-02  
**Depends on:** `001-library-management.md` (app shell/navigation), `007-settings.md` (environment-configured paths)  
**Key Files:** `app/models.py` (Audiobook, AudiobookChapter), `app/parsers/audio_parser.py`, `app/services/audiobook_service.py`, `app/services/audible_service.py`, `app/routes/audiobooks.py`, `frontend/templates/audiobooks.html`, `frontend/static/js/audiobooks/`, `frontend/static/css/main.css` (Audiobooks section)

## Overview

Audiobooks are a **dedicated library** (not `Book` rows): they are large media
files with narrator/ASIN metadata, embedded chapter markers, and seek-based
progress. The module provides:

- Recursive indexing of local audio files (`M4B`, `M4A`, `MP4`, `MP3`, `FLAC`,
  `OGG`, `OPUS`, `AAC`, `AAX`, `AAXC`) from `AUDIOBOOKS_PATH`.
- Tag/chapter/cover extraction through `mutagen`, with a single synthetic
  chapter for files that carry no markers.
- Range-capable HTTP streaming so the browser can seek inside multi-gigabyte
  files without downloading them.
- Audible **metadata** sync by ASIN through Audible's public product-catalog
  endpoint. No Audible/Amazon account credentials are used, and eLM does not
  remove DRM: AAX/AAXC files are indexed and flagged `drm_protected`, but the
  player refuses to play them.
- A dedicated `/audiobooks` page with a persistent player dock, chapter list,
  speed/volume controls, keyboard shortcuts, Media Session integration, and
  debounced progress persistence.

## API Contract

All routes live under `/api/audiobooks` (session-gated by `AuthMiddleware`;
CSRF applies to `POST`/`PUT`/`DELETE`). The page route `/audiobooks` renders the
Jinja template.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/audiobooks` | Paginated list (`page`, `page_size`, `search`, `favorites_only`, `include_deleted`, `sort_by`, `sort_dir`) |
| `POST` | `/api/audiobooks/scan` | Recursively index `AUDIOBOOKS_PATH` (or `?directory=`) |
| `POST` | `/api/audiobooks/upload` | Multipart upload (streamed to disk, size/signature checked) |
| `POST` | `/api/audiobooks/audible/lookup` | Preview Audible metadata for `{asin}` without saving |
| `POST` | `/api/audiobooks/audible/sync-all` | Sync every non-deleted audiobook that has an ASIN |
| `GET` | `/api/audiobooks/{id}` | Detail plus chapter markers |
| `PUT` | `/api/audiobooks/{id}` | Edit metadata |
| `DELETE` | `/api/audiobooks/{id}` | Soft-delete (file untouched) |
| `POST` | `/api/audiobooks/{id}/restore` | Clear the soft-delete flag |
| `GET` | `/api/audiobooks/{id}/chapters` | Chapter markers |
| `POST` | `/api/audiobooks/{id}/progress` | Persist `{position_seconds, duration_seconds?, progress?}` |
| `POST` | `/api/audiobooks/{id}/audible-sync` | Fill metadata from Audible by the stored ASIN |
| `GET` | `/api/audiobooks/{id}/stream` | Audio bytes with HTTP `Range` support (`206`) |

## Data Model

Two new tables (migration `o2p3q4r5s6t7_add_audiobooks`):

`audiobooks`:

| Column | Type | Notes |
|---|---|---|
| `id` | Integer PK | |
| `title` | String(500) | indexed |
| `author`, `narrator` | String(300), nullable | `author` indexed |
| `path` | String(1000) | unique, absolute path |
| `cover_path` | String(1000), nullable | filename under `AUDIOBOOK_COVERS_PATH` |
| `format` | String(20) | `M4B`/`M4A`/`MP4`/`MP3`/`FLAC`/`OGG`/`OPUS`/`AAC`/`AAX`/`AAXC` |
| `duration_seconds`, `file_size` | Float / Integer | |
| `total_chapters` | Integer | denormalized for list rendering |
| `asin` | String(20), nullable | indexed |
| `publisher`, `publish_date`, `language`, `series` | String, nullable | `series` indexed |
| `description` | Text, nullable | |
| `series_index` | Float, nullable | |
| `drm_protected` | Boolean | true for AAX/AAXC |
| `progress` | Float | 0–100, indexed |
| `last_position_seconds` | Float | resume position |
| `is_favorite`, `is_deleted` | Boolean | soft delete; indexed |
| `added_date`, `last_played_date`, `updated_at` | DateTime | |

`audiobook_chapters`:

| Column | Type | Notes |
|---|---|---|
| `id` | Integer PK | |
| `audiobook_id` | Integer FK | `ON DELETE CASCADE`, indexed |
| `chapter_index` | Integer | unique with `audiobook_id` |
| `title` | String(500) | |
| `start_seconds`, `end_seconds` | Float / Float nullable | |

## Acceptance Criteria

### Indexing & Parsing

- **AC-1:** `AudioParser` supports `.m4b`, `.m4a`, `.mp4`, `.mp3`, `.flac`,
  `.ogg`, `.oga`, `.opus`, `.aac`, `.aax`, `.aaxc`; unknown extensions are
  rejected with `EbookParsingError`.
- **AC-2:** Metadata extraction populates title, author, narrator, ASIN,
  series/index, publisher, publish date, description, language, duration,
  format, and file size; missing title falls back to the filename stem.
- **AC-3:** Chapters are read from MP4 `chpl` atoms and ID3 `CHAP` frames;
  when none exist, one synthetic chapter spans the whole file.
- **AC-4:** Covers are read from MP4 `covr`, ID3 `APIC`, FLAC `PICTURE`, and OGG
  `METADATA_BLOCK_PICTURE`, then downscaled to ≤800 px JPEG under
  `AUDIOBOOK_COVERS_PATH`.
- **AC-5:** An ASIN is taken from tags or from a `B0XXXXXXXX` token in the
  filename and uppercased/sanitized to exactly 10 characters.
- **AC-6:** AAX/AAXC rows are indexed with `drm_protected=true`; when mutagen
  cannot read the encrypted container, a metadata-only fallback (filename
  title, ASIN, one synthetic chapter) still indexes it. eLM performs no DRM
  removal.
- **AC-7:** `POST /api/audiobooks/scan` walks the directory recursively, indexes
  new paths only (idempotent by `path`), ignores other extensions, and returns
  `path/scanned/imported/skipped/errors`.
- **AC-8:** `POST /api/audiobooks/upload` writes in 1 MiB chunks (never loads the
  file into memory), enforces `AUDIOBOOK_MAX_UPLOAD_SIZE_MB`, verifies magic
  bytes against the extension, picks a non-conflicting filename, and removes
  the partial file if indexing fails.

### Streaming & Progress

- **AC-9:** `GET /api/audiobooks/{id}/stream` returns Starlette `FileResponse`
  with the container's media type, `Accept-Ranges: bytes`, and `206` partial
  responses for `Range` requests; a missing file returns `404`.
- **AC-10:** `POST /api/audiobooks/{id}/progress` stores
  `last_position_seconds`, derives `progress` from duration when omitted, and
  stamps `last_played_date`.
- **AC-11:** `DELETE` soft-deletes (file untouched) and `POST /restore` clears
  the flag; list queries exclude deleted rows unless `include_deleted=true`.
- **AC-12:** List supports search over title/author/narrator/series, favorites
  filtering, pagination, and sorting by added date, title, author, progress,
  last played, or duration.

### Audible Metadata

- **AC-13:** `AudibleService.lookup` calls
  `{AUDIBLE_API_BASE_URL}/1.0/catalog/products/{asin}` and normalizes title,
  subtitle, authors, narrators, publisher, release date, description (HTML
  stripped), language, runtime, images, and series.
- **AC-14:** `POST /api/audiobooks/{id}/audible-sync` uses the stored ASIN,
  updates metadata, downloads the cover when available, and returns both the
  updated audiobook and the normalized metadata.
- **AC-15:** `POST /api/audiobooks/audible/sync-all` syncs only non-deleted rows
  with an ASIN, caps concurrency at 3, and reports per-item failures without
  aborting the batch.
- **AC-16:** Audible network/HTTP/parse failures map to `502`; a missing ASIN
  maps to `400`.

### Frontend

- **AC-17:** The library sidebar exposes an **Audiobooks** entry that navigates
  to the dedicated `/audiobooks` page; the page has its own sidebar, theme
  pre-paint, search, sort, scan, upload, and "Sync Audible" actions.
- **AC-18:** Grid cards show cover (or a generated fallback), title, author,
  narrator, duration, format badge, DRM badge, favorite toggle, and progress.
- **AC-19:** The player dock provides play/pause, seek slider, ±30 s skip,
  previous/next chapter, chapter panel, 0.75×–2× speed, and volume; preferences
  persist in `localStorage` (`dawnstar_ab_rate`, `dawnstar_ab_volume`).
- **AC-20:** Progress is saved on a 2 s debounce, on tab hide, and on
  `beforeunload` via `sendBeacon` (falling back to `POST`); OS media keys are
  wired through the Media Session API.
- **AC-21:** Selecting a DRM-protected audiobook shows an explanatory error and
  does not create an audio element.
- **AC-22:** Keyboard shortcuts (Space play/pause, ←/→ −15/+15 s) work outside
  form fields; the layout is responsive and follows `data-theme` tokens.

### Security & Configuration

- **AC-23:** All API routes are session-gated; mutating routes pass the
  CSRF origin check; scan/upload/Audible endpoints are rate-limited.
- **AC-24:** Uploads are bounded by `AUDIOBOOK_MAX_UPLOAD_SIZE_MB` (default
  2048) with `413` on overflow; paths are shell-free and traversals are
  basename-sanitized.
- **AC-25:** `AUDIOBOOKS_PATH`, `AUDIOBOOK_COVERS_PATH`,
  `AUDIOBOOK_MAX_UPLOAD_SIZE_MB`, `AUDIBLE_API_BASE_URL`, and
  `AUDIBLE_REQUEST_TIMEOUT` are declared in `AppConfig` and `.env.example`.
- **AC-26:** Migration `o2p3q4r5s6t7_add_audiobooks` creates both tables and
  indexes and has a working downgrade.

## Security

- No Audible/Amazon credentials are collected or stored; lookups hit the public
  catalog endpoint only.
- DRM removal/decryption is explicitly out of scope. AAX/AAXC are metadata-only
  entries and the UI blocks playback.
- Streaming resolves bytes only for rows already registered in the database, so
  an uploaded or scanned path cannot be used to read arbitrary files.
- Audiobook covers are served from `/audiobook-covers/`, which is included in
  the CSP's `img-src 'self'` allowance. Audio streams use same-origin URLs under
  `media-src 'self'`.

## Test Coverage

`tests/test_audiobooks.py` (19 tests; real tiny MP3 frames + ID3 `CHAP`/`APIC`
written by mutagen; Audible fetches monkeypatched — no network):

| Test | AC |
|---|---|
| `test_mp3_metadata_and_chapters` | AC-1, AC-2, AC-3, AC-4 |
| `test_asin_from_filename` | AC-5 |
| `test_aax_is_flagged_drm` | AC-1, AC-6 |
| `test_unreadable_aaxc_still_indexes_as_drm` | AC-6 |
| `test_missing_file_raises` | AC-1 |
| `test_scan_imports_and_skips_duplicates` | AC-4, AC-7 |
| `test_import_path_rejects_non_audio` | AC-1, AC-7 |
| `test_audiobook_crud_and_progress` | AC-10, AC-11, AC-12 |
| `test_stream_honors_range` | AC-9 |
| `test_stream_missing_file_returns_404` | AC-9 |
| `test_upload_indexes_audiobook` | AC-8 |
| `test_upload_rejects_oversize` | AC-8, AC-24 |
| `test_upload_rejects_non_audio` | AC-8 |
| `test_audible_payload_normalization` | AC-13 |
| `test_audible_lookup_route` | AC-13, AC-16 |
| `test_sync_audiobook_from_audible` | AC-14 |
| `test_sync_all_audible` | AC-15 |
| `test_sync_without_asin_is_rejected` | AC-16 |
| `test_audiobooks_page_renders` | AC-17 |
| Migration upgrade/downgrade (manual, verified) | AC-26 |
| Frontend player interactions (AC-18–AC-22) | — | GAP (requires Playwright/E2E) |

## Open Items / Future Work

- **Player E2E tests** — the frontend ACs are browser-only; add Playwright
  coverage with the Vitest/frontend-testing roadmap.
- **Resumable scans** — scanning runs inside the request; very large folders
  could move to the SSE scan-progress pattern used by the ebook library.
- **Chapter editing** — no UI to add/edit markers yet.
- **Audible regional catalogs** — set `AUDIBLE_API_BASE_URL` per marketplace
  (e.g. `https://api.audible.co.uk`); a marketplace picker is future work.
- **DRM** — intentionally unsupported; import DRM-free M4B/M4A copies.
