# syntax=docker/dockerfile:1
# Multi-stage Dockerfile for Dawnstar eBook Manager
# Stage 1: Builder
FROM python:3.12-slim AS builder

COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

WORKDIR /app

# Copy dependency files first (layer caching)
COPY pyproject.toml uv.lock ./

# Install dependencies without dev packages
RUN uv sync --frozen --no-dev --no-install-project

# Copy application code
COPY backend/app/ backend/app/
COPY frontend/ frontend/

# Minify CSS and JS for production in a throwaway venv, so the minifier
# packages never reach the runtime image. Use recursive globs so the
# modularized reader (`js/reader/*.js`) and shared helpers (`js/lib/*.js`)
# are included.
RUN uv venv /tmp/minify \
    && uv pip install --python /tmp/minify/bin/python csscompressor jsmin \
    && /tmp/minify/bin/python -c "import csscompressor,jsmin;from pathlib import Path;\
[css.write_text(csscompressor.compress(css.read_text())) for css in Path('frontend/static/css').rglob('*.css') if not css.name.endswith('.min.css')];\
[js.write_text(jsmin.jsmin(js.read_text())) for js in Path('frontend/static/js').rglob('*.js') if not js.name.endswith('.min.js')]"

# Stage 2: Runtime
FROM python:3.12-slim

WORKDIR /app

# Create the runtime user before any COPY so `COPY --chown` can name it.
# (A separate `RUN chown -R /app` step would rewrite every file into a new
# layer and nearly double the image size.)
RUN adduser --disabled-password --gecos "" --uid 1000 dawnstar

# Copy the virtualenv and application code (CSS/JS already minified in the
# builder stage).
COPY --from=builder --chown=dawnstar:dawnstar /app/.venv /app/.venv
COPY --from=builder --chown=dawnstar:dawnstar /app/backend /app/backend
COPY --from=builder --chown=dawnstar:dawnstar /app/frontend /app/frontend

# Startup migrations (see the lifespan in app.main) need the Alembic config
# and revision scripts, which live at the repo root — they were never part
# of the image before, so no container could pass the boot check.
COPY alembic.ini ./
COPY alembic/ ./alembic/

# Create data directories and the entrypoint script that fixes volume
# permissions at runtime. A quoted heredoc copies the script verbatim —
# the previous printf form escaped "$@" as "$$@", which the entrypoint
# shell expanded to "<pid>@" so every container died at startup.
RUN mkdir -p /app/library /app/dawnstar_data /app/static_covers /app/static_book_images \
    /app/audiobooks /app/static_audiobook_covers \
    && chown dawnstar:dawnstar /app/library /app/dawnstar_data /app/static_covers \
    /app/static_book_images /app/audiobooks /app/static_audiobook_covers

COPY <<'EOF' /app/entrypoint.sh
#!/bin/sh
# Ensure writable directories exist with correct ownership
for dir in /app/dawnstar_data /app/static_covers /app/static_book_images \
    /app/audiobooks /app/static_audiobook_covers; do
    mkdir -p "$dir" 2>/dev/null
done
exec "$@"
EOF

RUN chmod +x /app/entrypoint.sh && chown dawnstar:dawnstar /app/entrypoint.sh

USER dawnstar

ENV PATH="/app/.venv/bin:$PATH"
ENV PYTHONUNBUFFERED=1
ENV PYTHONPATH=/app/backend

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --retries=3 --start-period=15s \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/api/health')" || exit 1

ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
