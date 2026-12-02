"""Audible catalog metadata lookups (spec 016).

This module talks to Audible's public product-catalog endpoint by ASIN. It is
metadata-only: it does **not** authenticate against an Audible account, and it
does **not** download or decrypt audiobook media. AAX/AAXC DRM removal is out of
scope for eLibrary Manager.

The single network entry point is :func:`fetch_product`, which tests monkeypatch
so the suite never hits the network.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

import httpx
from bs4 import BeautifulSoup

from app.config import get_config
from app.exceptions import AudibleServiceError
from app.logging_config import get_logger

logger = get_logger(__name__)

_MAX_COVER_BYTES = 5 * 1024 * 1024
_RESPONSE_GROUPS = (
    "contributors,product_attrs,product_desc,product_extended_attrs,"
    "media,series,sku"
)


@dataclass
class AudibleMetadata:
    """Normalized metadata returned by an Audible catalog lookup."""

    asin: str
    title: str
    subtitle: str | None = None
    authors: list[str] = field(default_factory=list)
    narrators: list[str] = field(default_factory=list)
    publisher: str | None = None
    publish_date: str | None = None
    description: str | None = None
    language: str | None = None
    duration_seconds: float = 0.0
    cover_url: str | None = None
    series: str | None = None
    series_index: float | None = None


async def fetch_product(asin: str) -> dict[str, Any]:
    """Fetch the raw Audible catalog product JSON for one ASIN.

    Args:
        asin: Audible ASIN (10 alphanumeric characters).

    Returns:
        The decoded JSON object.

    Raises:
        AudibleServiceError: On network failure, non-200 responses, or
            malformed JSON.
    """
    config = get_config()
    base = config.audible_api_base_url.rstrip("/")
    url = f"{base}/1.0/catalog/products/{asin}"

    try:
        async with httpx.AsyncClient(timeout=config.audible_request_timeout) as client:
            response = await client.get(url, params={"response_groups": _RESPONSE_GROUPS})
    except httpx.HTTPError as exc:
        raise AudibleServiceError(
            "Could not reach the Audible catalog", {"asin": asin, "error": str(exc)}
        ) from exc

    if response.status_code == 404:
        raise AudibleServiceError("ASIN not found in the Audible catalog", {"asin": asin})
    if response.status_code != 200:
        raise AudibleServiceError(
            "Audible catalog returned an error",
            {"asin": asin, "status": response.status_code},
        )

    try:
        payload = response.json()
    except ValueError as exc:
        raise AudibleServiceError(
            "Audible catalog returned invalid JSON", {"asin": asin}
        ) from exc
    if not isinstance(payload, dict):
        raise AudibleServiceError("Unexpected Audible catalog response", {"asin": asin})
    return payload


class AudibleService:
    """Normalize Audible catalog responses into :class:`AudibleMetadata`."""

    @staticmethod
    def _names(items: Any) -> list[str]:
        """Extract a list of ``{"name": ...}`` values into strings."""
        names: list[str] = []
        if not isinstance(items, list):
            return names
        for item in items:
            if isinstance(item, dict):
                name = item.get("name")
            else:
                name = item
            if isinstance(name, str) and name.strip():
                names.append(name.strip())
        return names

    @staticmethod
    def _plain_text(value: Any) -> str | None:
        """Strip HTML from Audible's publisher summary."""
        if not isinstance(value, str) or not value.strip():
            return None
        text = BeautifulSoup(value, "html.parser").get_text(" ", strip=True)
        text = " ".join(text.split())
        text = re.sub(r"\s+([,.;:!?])", r"\1", text)
        return text or None

    @staticmethod
    def _cover_url(images: Any) -> str | None:
        """Pick the largest available product image."""
        if not isinstance(images, dict) or not images:
            return None
        candidates: list[tuple[int, str]] = []
        for key, url in images.items():
            if not isinstance(url, str) or not url.startswith(("http://", "https://")):
                continue
            try:
                size = int(key)
            except (TypeError, ValueError):
                size = 0
            candidates.append((size, url))
        return max(candidates, default=(0, None))[1]

    @classmethod
    def parse(cls, asin: str, payload: dict[str, Any]) -> AudibleMetadata:
        """Normalize a raw catalog payload.

        Args:
            asin: The requested ASIN (used when the payload omits it).
            payload: Decoded JSON from :func:`fetch_product`.

        Returns:
            Normalized metadata.

        Raises:
            AudibleServiceError: If no product is present in the payload.
        """
        product = payload.get("product")
        if not isinstance(product, dict):
            products = payload.get("products")
            if isinstance(products, dict):
                product = next(iter(products.values()), None)
            elif isinstance(products, list) and products:
                product = products[0]
        if not isinstance(product, dict):
            raise AudibleServiceError("ASIN not found in the Audible catalog", {"asin": asin})

        series_name: str | None = None
        series_index: float | None = None
        series = product.get("series")
        if isinstance(series, list):
            for entry in series:
                if isinstance(entry, dict) and entry.get("name"):
                    series_name = str(entry["name"]).strip()
                    sequence = entry.get("sequence")
                    try:
                        series_index = float(sequence) if sequence is not None else None
                    except (TypeError, ValueError):
                        series_index = None
                    break

        runtime = product.get("runtime_length_min")
        try:
            duration = float(runtime) * 60.0 if runtime is not None else 0.0
        except (TypeError, ValueError):
            duration = 0.0

        title = str(product.get("title") or "").strip() or asin
        subtitle = product.get("subtitle")
        release_date = product.get("release_date")
        language = product.get("language")

        return AudibleMetadata(
            asin=str(product.get("asin") or asin).upper(),
            title=title,
            subtitle=str(subtitle).strip() if subtitle else None,
            authors=cls._names(product.get("authors")),
            narrators=cls._names(product.get("narrators")),
            publisher=(
                str(product.get("publisher_name")).strip()
                if product.get("publisher_name")
                else None
            ),
            publish_date=str(release_date)[:10] if release_date else None,
            description=cls._plain_text(product.get("publisher_summary")),
            language=str(language).strip() if language else None,
            duration_seconds=duration,
            cover_url=cls._cover_url(product.get("product_images")),
            series=series_name,
            series_index=series_index,
        )

    @classmethod
    async def lookup(cls, asin: str) -> AudibleMetadata:
        """Fetch and normalize metadata for one ASIN."""
        asin = asin.strip().upper()
        if not asin:
            raise AudibleServiceError("An ASIN is required", {})
        payload = await fetch_product(asin)
        return cls.parse(asin, payload)

    @staticmethod
    async def download_cover(url: str) -> tuple[bytes, str] | None:
        """Download cover art, capped in size, or return None on failure."""
        if not url.startswith(("http://", "https://")):
            return None
        config = get_config()
        try:
            async with httpx.AsyncClient(timeout=config.audible_request_timeout) as client:
                response = await client.get(url)
                response.raise_for_status()
        except httpx.HTTPError:
            logger.warning("Could not download Audible cover", exc_info=True)
            return None
        data = response.content
        if not data or len(data) > _MAX_COVER_BYTES:
            return None
        mime = response.headers.get("content-type", "").split(";")[0].strip()
        return data, mime if mime.startswith("image/") else "image/jpeg"
