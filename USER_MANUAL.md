# eLibrary Manager — User Manual

A self-hosted web application for managing and reading large ebook collections, with AI-powered chapter summarization, text-to-speech, Calibre/OPDS integration, and an Icecream eBook Reader–style interface.

---

## 1. Installation

### Prerequisites

- **Python 3.12+**
- **[uv](https://docs.astral.sh/uv/)** package manager
- For Docker deployment: Docker + Docker Compose

### Local install

```bash
git clone https://github.com/emeeran/eLibrary-Manager.git
cd eLibrary-Manager

# Install all dependencies into a managed virtualenv
uv sync

# Create your configuration
cp .env.example .env
```

Edit `.env`. The two settings that matter most:

```bash
# AI summaries: either of these (GEMINI_API_KEY wins if both are set)
GEMINI_API_KEY=your-google-ai-studio-key
# GOOGLE_API_KEY=your-google-ai-studio-key

# Login account
ADMIN_USERNAME=admin
ADMIN_PASSWORD=choose-a-password
```

### Docker install

```bash
cp .env.example .env      # edit as above
docker-compose up -d
docker-compose logs -f elibrary
```

The app listens on **http://localhost:8000**. Ebooks are read from `./library`, the database lives in `./dawnstar_data`, and covers are extracted to `./static_covers`.

### First login

Open http://localhost:8000 and sign in with `ADMIN_USERNAME` / `ADMIN_PASSWORD`. Sessions are HMAC-signed cookies; logging out or changing the password invalidates all previous sessions.

### Supported formats

EPUB, PDF, MOBI, CBZ, FB2, and Markdown (`.md`). Audiobooks are a separate
library: M4B, M4A, MP4, MP3, FLAC, OGG, OPUS, and AAC (AAX/AAXC are indexed for
metadata only — see §5).

---

## 2. Running the app

| Command | What it does |
|---------|--------------|
| `make dev` | Development server with auto-reload; auto-picks a free port from `APP_PORT` |
| `make run` | Alias for `make dev` |
| `./run-dev.sh` | Binds `127.0.0.1` and picks the first free port (or set `ELIBRARY_DEV_PORT`) |
| `./start.sh` | Loads `.env`, picks a free port from `APP_PORT`, opens the browser |
| `make test` | Test suite with HTML coverage report |
| `make lint` / `make format` | Ruff + MyPy / Black + Ruff |
| `make docker-up` / `make docker-down` / `make docker-logs` | Compose lifecycle |
| `make deb` / `make deb-install` | Build and install the Debian package (includes a systemd unit) |

---

## 3. Adding books

1. **Drop files into the library folder.** Copy ebooks into the directory configured by `LIBRARY_PATH` (default `./library`). The scanner indexes them and extracts covers into `COVERS_PATH`.
2. **Upload via the web UI.** Uploads are size-limited by `MAX_UPLOAD_SIZE_MB` (default 100 MB).
3. **Import a Calibre library.** From the app, start a Calibre import — it runs in the background and reports progress via live events; a sync monitor keeps the import up to date afterwards (see specs 011/013).
4. **Download from an OPDS catalog** (see §7).
5. **Add audiobooks** by dropping audio files into `AUDIOBOOKS_PATH` or using
   the Audiobooks page (see §5).

---

## 4. Reading

Open any book card to enter the reader.

- **Themes:** Day (`#ffffff` background), Sepia (`#f4ecd8`), Night (`#1e1e1e`).
- **Progress:** Your position is saved automatically and restored on the next session.
- **Bookmarks, notes, highlights:** Create them while reading. Annotations can also be embedded back into the EPUB file itself.
- **Full-text search:** Search across book content (SQLite full-text search).
- **Auto-scroll:** Hands-free scrolling in the reader.
- **Open externally:** The `/open` route hands the file to your system's default viewer (spec 014), and Calibre-Web deep links jump from Calibre-Web straight into the eLibrary reader (spec 013).

### AI features (per chapter)

- **Summaries:** Generated on demand and cached in the database — regenerating is instant.
- **Transform:** Translate or define selected text.
- **Ask:** Grounded Q&A about the current book.

Providers are tried in priority order when `AI_DEFAULT_PROVIDER=auto`:

```
1. Google Gemini      (GOOGLE_API_KEY / GEMINI_API_KEY)
2. Ollama Cloud       (OLLAMA_CLOUD_URL, default https://api.ollama.ai)
3. Ollama Local       (OLLAMA_LOCAL_URL, default http://localhost:11434)
```

Fallback is automatic on failure when `AI_ENABLE_FALLBACK=true`; per-provider rate limits, timeouts (`AI_REQUEST_TIMEOUT`), and retries (`AI_MAX_RETRIES`) are configurable.

### Text-to-Speech

Two engines are available: **EdgeTTS** (neural voices) and **gTTS**. Select engine and voice from the reader's TTS controls.

---

## 5. Listening to audiobooks

Audiobooks live in their own section: click **Audiobooks** in the library
sidebar (or open `/audiobooks`).

**Adding audiobooks**

1. **Folder scan** — copy files into `AUDIOBOOKS_PATH` (default `./audiobooks`)
   and press the scan button. Subfolders are included.
2. **Upload** — press the upload button on the Audiobooks page. Uploads are
   capped by `AUDIOBOOK_MAX_UPLOAD_SIZE_MB` (default 2048 MB) and the file
   contents are checked against the extension.

Supported containers: M4B, M4A, MP4, MP3, FLAC, OGG, OPUS, and AAC. Embedded
chapter markers (M4B `chpl`, MP3 `CHAP`) become the chapter list; files without
markers appear as one full-length chapter. Covers are extracted into
`AUDIOBOOK_COVERS_PATH`.

**Playback**

Click a card to open the player dock. It supports play/pause, seeking, ±30-second
skips, previous/next chapter, a chapter list, 0.75×–2× speed, and volume. Your
position and percentage are saved automatically (debounced, on tab hide, and on
navigation), and OS media keys work through the Media Session API. Space toggles
play/pause; ←/→ skip 15 seconds when focus is not in a form field.

**Audible metadata**

If a file has an Audible **ASIN** (in its tags or filename), open its details
and use **Look up on Audible** / **Sync from Audible**, or press the header sync
button to update every audiobook that has an ASIN. This uses Audible's public
catalog endpoint for **metadata only** — no Audible/Amazon login is required and
no credentials are stored. Set `AUDIBLE_API_BASE_URL` for a non-US marketplace.

**DRM**

AAX/AAXC files are encrypted. eLibrary Manager indexes their metadata and marks
them **DRM**, but it does **not** remove DRM, so they cannot be played here.
Import a DRM-free M4B/M4A copy instead.

---

## 6. Organizing the library

- **Grid and table views**, sorting, and filtering by title, author, format, favorites, recency, series, reading status, and category.
- **Categories:** Managed via the categories API/page; books can also be auto-categorized (hybrid rule-based + AI).
- **Series, reading status, word count:** Tracked per book.
- **Reading goals:** Set a daily goal (default 30 minutes) in settings; the dashboard shows goal progress and session stats.
- **Hidden books:** Hide any book behind its own password (stored as a bcrypt hash). Unlock is rate-limited and locks out after 5 failed attempts; an admin can bulk-reveal all hidden books.
- **Maintenance:** Backup/restore, book QA checks, and soft delete from the maintenance page.

---

## 7. OPDS network catalogs

Register an OPDS catalog (URL + optional credentials) and browse it from the app. Credentials are stored server-side and never exposed to the browser. Download entries directly into your library.

---

## 8. NAS storage

To keep the collection on a network share, **mount the share yourself** (SMB/NFS), then point the app at it:

```bash
NAS_ENABLED=true
NAS_MOUNT_PATH=/mnt/nas/books   # an existing mount point
NAS_CACHE_DIR=./nas_cache       # offline read cache
```

The app validates the mount, probes its health (5s timeout by default), and caches files for offline access. It does not mount the share for you.

---

## 9. Configuration reference

All settings are environment variables (or `.env` entries). See the table in [README.md](README.md#configuration) for the complete, current list. Security-critical notes:

- **`SECRET_KEY` is required in production** (`APP_ENV=production`); it signs session cookies and encrypts settings secrets.
- Prefer `ADMIN_PASSWORD_HASH` (bcrypt) over plaintext `ADMIN_PASSWORD`.
- `GEMINI_API_KEY` takes priority over `GOOGLE_API_KEY`.

---

## 10. Troubleshooting / FAQ

**The page asks for a login I never set.**
Authentication is always on. Set `ADMIN_USERNAME` / `ADMIN_PASSWORD` in `.env` and restart.

**AI summaries fail or are slow.**
Check that `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) is set, or configure a local Ollama at `OLLAMA_LOCAL_URL`. Watch the log level (`LOG_LEVEL=DEBUG`) for provider fallback messages. Without any working provider, only Ollama-local-dependent features stop; reading itself is unaffected.

**A book is missing from the library.**
Make sure the file is inside `LIBRARY_PATH` and in a supported format (EPUB/PDF/MOBI/CBZ/FB2/MD), then rescan. Check that the NAS mount is healthy if `NAS_ENABLED=true`.

**An audiobook is missing or won't play.**
Confirm the file is inside `AUDIOBOOKS_PATH` and in a supported container, then
press scan on the Audiobooks page. AAX/AAXC files are DRM-protected and cannot be
played; the DRM badge on their cards is expected. If the file moved, re-scan the
folder.

**`docker-compose logs -f dawnstar` fails.**
The compose service is named `elibrary` — use `docker-compose logs -f elibrary`.

**App won't start / port already in use.**
`make dev` and `./run-dev.sh` pick the next free port automatically; alternatively change `APP_PORT`.

**I locked myself out of a hidden book.**
Unlock attempts lock out after 5 failures; an admin can reveal all hidden books via the admin bulk action.

**Database schema errors after upgrading.**
Run the migrations: `uv run alembic upgrade head`.

---

## 11. Where things live

| Path | Purpose |
|------|---------|
| `library/` | Your ebooks (`LIBRARY_PATH`) |
| `audiobooks/` | Your audiobooks (`AUDIOBOOKS_PATH`) |
| `dawnstar_data/` | SQLite database + WAL |
| `static_covers/` | Extracted cover images |
| `static_book_images/` | Extracted book images |
| `static_audiobook_covers/` | Extracted audiobook covers (`AUDIOBOOK_COVERS_PATH`) |
| `specs/` | Formal feature specifications (source of truth for behavior) |
| `docs/` | API reference, architecture, deployment docs |
