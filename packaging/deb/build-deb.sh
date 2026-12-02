#!/bin/bash
# build-deb.sh: Build a .deb package for eLibrary Manager.
#
# Usage: ./packaging/deb/build-deb.sh
# Output: build/elibrary-manager_<version>_amd64.deb

set -euo pipefail

# --- Configuration ---
PKG_NAME="elibrary-manager"
PKG_ARCH="amd64"
PKG_MAINTAINER="eLibrary Manager <noreply@elibrary-manager.local>"
PKG_DESCRIPTION="Lightweight ebook and audiobook collection manager with AI-powered
 chapter summarization. Reads EPUB, PDF, MOBI, FB2, CBZ, and Markdown files and
 plays M4B, M4A, MP3, FLAC, OGG, OPUS, and AAC audiobooks. Provides a web-based
 reader/player with bookmarking, note-taking, text-to-speech, OPDS catalogs,
 chapter markers, playback progress, and Audible metadata sync."
# Target system Python: the venv symlinks, pyvenv.cfg home and the apt
# Depends all reference this interpreter. Debian trixie ships 3.13; set
# ELIBRARY_TARGET_PY=3.12 to build for a bookworm-era target instead.
TARGET_PY="${ELIBRARY_TARGET_PY:-3.13}"
PKG_DEPENDS="python${TARGET_PY}, libgl1, libglib2.0-0, xdg-utils"
# Service runs as this user. Set ELIBRARY_RUN_USER (e.g. =em) at build time for
# personal installs that must read a user-owned library under /home; the build
# then runs the service as that user with ProtectHome off. Default is the
# sandboxed 'elibrary' system user.
RUN_USER="${ELIBRARY_RUN_USER:-elibrary}"
# Optional library directory for personal installs (e.g. books under $HOME).
# Defaults to the unit's /var/lib/elibrary-manager/library when empty.
LIBRARY_PATH_OVERRIDE="${ELIBRARY_LIBRARY_PATH:-}"
PKG_SECTION="web"
PKG_PRIORITY="optional"

# --- Paths ---
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
BUILD_DIR="$PROJECT_ROOT/build"

# Version: explicit argument wins; otherwise read it from pyproject.toml so
# the package can never drift from the project version (the stale hardcoded
# 0.1.0 shipped long after the project reached 0.3.0).
PKG_VERSION="${1:-$(python3 -c "import tomllib; print(tomllib.load(open('$PROJECT_ROOT/pyproject.toml','rb'))['project']['version'])" 2>/dev/null || echo 0.3.0)}"

PKG_DIR="$BUILD_DIR/${PKG_NAME}_${PKG_VERSION}_${PKG_ARCH}"
INSTALL_ROOT="$PKG_DIR/opt/elibrary-manager"

echo "=== Building ${PKG_NAME}_${PKG_VERSION}_${PKG_ARCH}.deb ==="
echo "Project root: $PROJECT_ROOT"
echo ""

# --- Step 1: Clean build directory ---
echo "[1/12] Cleaning build directory..."
rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR"

# --- Step 2: Create directory structure ---
echo "[2/12] Creating directory structure..."
mkdir -p "$INSTALL_ROOT/app"
mkdir -p "$INSTALL_ROOT/frontend"
mkdir -p "$INSTALL_ROOT/.venv"
mkdir -p "$PKG_DIR/var/lib/elibrary-manager/dawnstar_data"
mkdir -p "$PKG_DIR/var/lib/elibrary-manager/static_covers"
mkdir -p "$PKG_DIR/var/lib/elibrary-manager/static_book_images"
mkdir -p "$PKG_DIR/var/lib/elibrary-manager/audiobooks"
mkdir -p "$PKG_DIR/var/lib/elibrary-manager/static_audiobook_covers"
mkdir -p "$PKG_DIR/var/lib/elibrary-manager/library"
mkdir -p "$PKG_DIR/var/log/elibrary-manager"
mkdir -p "$PKG_DIR/etc/elibrary-manager"
mkdir -p "$PKG_DIR/DEBIAN"
mkdir -p "$PKG_DIR/usr/share/applications"
mkdir -p "$PKG_DIR/usr/bin"
mkdir -p "$PKG_DIR/usr/share/icons/hicolor/scalable/apps"
mkdir -p "$PKG_DIR/usr/share/icons/hicolor/256x256/apps"
mkdir -p "$PKG_DIR/usr/lib/systemd/system"

# --- Step 3: Create clean venv ---
echo "[3/12] Creating clean virtual environment..."
cd "$PROJECT_ROOT"
# Build a fresh venv with only production dependencies.
# Pin the SYSTEM target interpreter — the one the launcher symlinks to.
# Bare `--python $TARGET_PY` can resolve to uv's managed standalone CPython,
# whose pyvenv.cfg `home` redirects stdlib/lib-dynload lookup away from /usr;
# the Debian binary then can't find shared stdlib modules at service start
# (observed: ModuleNotFoundError: _contextvars → crash loop). An explicit
# path forces the system interpreter and keeps home = /usr/bin.
SYSTEM_PY="/usr/bin/python${TARGET_PY}"
if [ -x "$SYSTEM_PY" ]; then
    uv venv "$INSTALL_ROOT/.venv" --python "$SYSTEM_PY" --clear
else
    echo "  WARNING: $SYSTEM_PY not found — falling back to uv-managed $TARGET_PY"
    echo "  (pyvenv.cfg is normalized below so the package still resolves the"
    echo "  target system interpreter)"
    uv venv "$INSTALL_ROOT/.venv" --python "$TARGET_PY" --clear
fi

# When the venv was built from uv's managed CPython, its pyvenv.cfg 'home'
# points into ~/.local/share/uv — a path that does not exist on the target.
# Repoint it to /usr/bin (where Depends: python${TARGET_PY} puts the
# interpreter on Debian) so stdlib and lib-dynload resolve on the installed system. Same
# CPython version/ABI, so the installed wheels remain valid.
if grep -q "home = " "$INSTALL_ROOT/.venv/pyvenv.cfg" 2>/dev/null; then
    sed -i "s|^home = .*|home = /usr/bin|" "$INSTALL_ROOT/.venv/pyvenv.cfg"
fi

# Export production-only requirements (no dev deps, no hashes)
REQUIREMENTS_FILE=$(mktemp)
if uv export --no-dev --no-hashes > "$REQUIREMENTS_FILE" 2>/dev/null && [ -s "$REQUIREMENTS_FILE" ]; then
    echo "  Installing from uv export..."
    uv pip install --python "$INSTALL_ROOT/.venv/bin/python" -r "$REQUIREMENTS_FILE"
else
    echo "  uv export failed, falling back to direct install..."
    # Mirrors pyproject.toml's dependency list (no [standard] extras — those
    # pulled sentry-sdk/fastapi-cloud-cli/typer/rich into the runtime).
    uv pip install --python "$INSTALL_ROOT/.venv/bin/python" \
        "fastapi>=0.104.0" \
        "uvicorn>=0.24.0" \
        "uvloop>=0.19" \
        "python-multipart>=0.0.9" \
        "python-dotenv>=1.0.0" \
        "sqlalchemy[asyncio]>=2.0.23" \
        "aiosqlite>=0.19.0" \
        "ebooklib>=0.18" \
        "beautifulsoup4>=4.12.2" \
        "jinja2>=3.1.2" \
        "google-genai>=0.3.0" \
        "openai>=1.0.0" \
        "httpx>=0.25.2" \
        "pillow>=10.1.0" \
        "pydantic>=2.5.0" \
        "pydantic-settings>=2.1.0" \
        "pymupdf>=1.24.0" \
        "pymobi>=0.1.3" \
        "gtts>=2.5.0" \
        "edge-tts>=7.3.0" \
        "cryptography>=42.0.0" \
        "bcrypt>=4.0.0" \
        "nh3>=0.3.5" \
        "alembic>=1.18.4" \
        "cachetools>=5.3.0" \
        "mutagen>=1.47.0"
fi
rm -f "$REQUIREMENTS_FILE"

# --- Step 4: Copy backend code ---
echo "[4/12] Copying backend code..."
cp -r "$PROJECT_ROOT/backend/app/." "$INSTALL_ROOT/app/"

# --- Step 5: Copy frontend ---
echo "[5/12] Copying frontend..."
cp -r "$PROJECT_ROOT/frontend/." "$INSTALL_ROOT/frontend/"
# Never ship dev tooling: node_modules alone is ~25 MB of eslint/prettier
# packages, and the app serves only static/ and templates/. Also drop any
# bundler output dirs.
rm -rf "$INSTALL_ROOT/frontend/node_modules" \
       "$INSTALL_ROOT/frontend/static/js/dist"

# --- Step 6: Copy alembic ---
echo "[6/12] Copying alembic migrations..."
cp -r "$PROJECT_ROOT/alembic" "$INSTALL_ROOT/"
cp "$PROJECT_ROOT/alembic.ini" "$INSTALL_ROOT/"

# --- Step 7: Copy pyproject.toml (needed for metadata) ---
echo "[7/12] Copying project metadata..."
cp "$PROJECT_ROOT/pyproject.toml" "$INSTALL_ROOT/"

# --- Step 8: Fix venv python symlinks ---
echo "[8/12] Fixing venv python symlinks..."
VENV_BIN="$INSTALL_ROOT/.venv/bin"
# Point symlinks to the target system interpreter (exists via Depends)
if [ -L "$VENV_BIN/python" ]; then
    rm -f "$VENV_BIN/python"
    ln -s "/usr/bin/python${TARGET_PY}" "$VENV_BIN/python"
fi
if [ -L "$VENV_BIN/python3" ]; then
    rm -f "$VENV_BIN/python3"
    ln -s "/usr/bin/python${TARGET_PY}" "$VENV_BIN/python3"
fi
if [ -L "$VENV_BIN/python${TARGET_PY}" ]; then
    rm -f "$VENV_BIN/python${TARGET_PY}"
    ln -s "/usr/bin/python${TARGET_PY}" "$VENV_BIN/python${TARGET_PY}"
fi

# --- Step 9: Strip unnecessary files ---
echo "[9/12] Stripping __pycache__, .pyc, tests..."
find "$INSTALL_ROOT" -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null || true
find "$INSTALL_ROOT" -type f -name '*.pyc' -delete 2>/dev/null || true
find "$INSTALL_ROOT" -type f -name '*.pyo' -delete 2>/dev/null || true
find "$INSTALL_ROOT" -type d -name tests -exec rm -rf {} + 2>/dev/null || true
find "$INSTALL_ROOT" -type d -name '.pytest_cache' -exec rm -rf {} + 2>/dev/null || true
find "$INSTALL_ROOT" -type f -name '.coverage' -delete 2>/dev/null || true
find "$INSTALL_ROOT" -type d -name 'htmlcov' -exec rm -rf {} + 2>/dev/null || true

# --- Step 10: Generate DEBIAN/control ---
echo "[10/12] Generating DEBIAN/control..."
# Compute installed size in KB
INSTALLED_SIZE=$(du -sk "$PKG_DIR" | cut -f1)

cat > "$PKG_DIR/DEBIAN/control" <<EOF
Package: ${PKG_NAME}
Version: ${PKG_VERSION}
Architecture: ${PKG_ARCH}
Maintainer: ${PKG_MAINTAINER}
Description: ${PKG_DESCRIPTION}
Depends: ${PKG_DEPENDS}
Section: ${PKG_SECTION}
Priority: ${PKG_PRIORITY}
Installed-Size: ${INSTALLED_SIZE}
Homepage: https://github.com/emeeran/eLibrary-Manager
EOF

# --- Step 11: Copy maintainer scripts, service, desktop, icon ---
echo "[11/12] Copying maintainer scripts and assets..."
cp "$SCRIPT_DIR/preinst" "$PKG_DIR/DEBIAN/preinst"
cp "$SCRIPT_DIR/postinst" "$PKG_DIR/DEBIAN/postinst"
cp "$SCRIPT_DIR/prerm" "$PKG_DIR/DEBIAN/prerm"
cp "$SCRIPT_DIR/postrm" "$PKG_DIR/DEBIAN/postrm"

# Service
cp "$SCRIPT_DIR/elibrary-manager.service" "$PKG_DIR/usr/lib/systemd/system/"

# Point the packaged service at a specific library directory when requested.
if [ -n "$LIBRARY_PATH_OVERRIDE" ]; then
    sed -i "s|^Environment=LIBRARY_PATH=.*|Environment=LIBRARY_PATH=${LIBRARY_PATH_OVERRIDE}|" \
        "$PKG_DIR/usr/lib/systemd/system/elibrary-manager.service"
    # ProtectSystem=strict makes /home read-only; allow writes for uploads and
    # OPDS downloads ("-" keeps missing dirs non-fatal at service start).
    sed -i "s|^ReadWritePaths=.*|& -${LIBRARY_PATH_OVERRIDE} -$(dirname "$LIBRARY_PATH_OVERRIDE")/uploads|" \
        "$PKG_DIR/usr/lib/systemd/system/elibrary-manager.service"
fi

# Port-aware launcher (reads ELIBRARY_PORT from config.env)
cp "$SCRIPT_DIR/run-server.sh" "$INSTALL_ROOT/run-server.sh"

# Default-viewer bridge (spec 014): desktop double-click -> /open deep link
cp "$SCRIPT_DIR/elibrary-open" "$PKG_DIR/usr/bin/elibrary-open"
chmod 755 "$PKG_DIR/usr/bin/elibrary-open"

# Desktop entry
cp "$SCRIPT_DIR/elibrary-manager.desktop" "$PKG_DIR/usr/share/applications/"

# Icon
cp "$PROJECT_ROOT/frontend/static/images/dawnstar-mark.png" "$PKG_DIR/usr/share/icons/hicolor/256x256/apps/elibrary-manager.png"

# Repoint the service to a real user when ELIBRARY_RUN_USER is set (personal
# installs that must read a user-owned library under /home). Default keeps the
# sandboxed 'elibrary' system user.
if [ "$RUN_USER" != "elibrary" ]; then
    RUN_GROUP="$(id -gn "$RUN_USER" 2>/dev/null || echo "$RUN_USER")"
    sed -i "s/^User=elibrary/User=${RUN_USER}/; s/^Group=elibrary/Group=${RUN_GROUP}/; s/^ProtectHome=true/ProtectHome=false/" \
        "$PKG_DIR/usr/lib/systemd/system/elibrary-manager.service"
    sed -i "s/elibrary:elibrary/${RUN_USER}:${RUN_GROUP}/g; s/root:elibrary/root:${RUN_GROUP}/g" \
        "$PKG_DIR/DEBIAN/postinst"
fi

# --- Step 12: Set permissions ---
echo "[12/12] Setting permissions..."
# Maintainer scripts must be executable
chmod 755 "$PKG_DIR/DEBIAN/preinst"
chmod 755 "$PKG_DIR/DEBIAN/postinst"
chmod 755 "$PKG_DIR/DEBIAN/prerm"
chmod 755 "$PKG_DIR/DEBIAN/postrm"

# Launcher must be executable
chmod 755 "$INSTALL_ROOT/run-server.sh"

# Application files: root:root (only if running as root; --root-owner-group
# handles ownership mapping for non-root builds)
if [ "$(id -u)" -eq 0 ]; then
    chown -R root:root "$PKG_DIR/opt"
    chown -R root:root "$PKG_DIR/usr"
    chown -R root:root "$PKG_DIR/var"
    chown -R root:root "$PKG_DIR/etc"
fi

# Make venv binaries executable
find "$INSTALL_ROOT/.venv/bin" -type f -executable -exec chmod 755 {} + 2>/dev/null || true

# --- Build the package ---
echo ""
echo "Building package..."
dpkg-deb --build --root-owner-group "$PKG_DIR"

DEB_FILE="$BUILD_DIR/${PKG_NAME}_${PKG_VERSION}_${PKG_ARCH}.deb"
echo ""
echo "=== Build complete ==="
echo "Package: $DEB_FILE"
echo "Size: $(du -sh "$DEB_FILE" | cut -f1)"
echo ""
echo "Verify with:"
echo "  dpkg-deb --info $DEB_FILE"
echo "  dpkg-deb --contents $DEB_FILE"
echo "  sudo dpkg -i $DEB_FILE"
