"""Small shared utility helpers used across modules."""

from __future__ import annotations

import hashlib
import socket


def find_available_port(preferred: int, host: str = "0.0.0.0", attempts: int = 100) -> int:
    """Return the first TCP port at or above ``preferred`` that can be bound.

    Used by the dev entry points so startup never fails with "address already
    in use" when another app (or an installed eLibrary instance) owns the
    configured port.

    Args:
        preferred: Port to try first.
        host: Interface to bind when probing (defaults to all interfaces).
        attempts: How many consecutive ports to probe.

    Returns:
        The first bindable port.

    Raises:
        RuntimeError: If no port in the range can be bound.
    """
    for port in range(preferred, min(preferred + attempts, 65536)):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
                sock.bind((host, port))
        except OSError:
            continue
        return port
    last = min(preferred + attempts - 1, 65535)
    raise RuntimeError(f"No free port found in {preferred}-{last}")


def hash_path(path: str) -> str:
    """Return a stable 32-char hex key for a filesystem path.

    Maps a book/NAS path to a deterministic key used for cache directories and
    generated asset filenames. Equivalent to ``sha256(path.encode())[:32]``.

    Args:
        path: Filesystem path to hash.

    Returns:
        A 32-character lowercase hex string.
    """
    return hashlib.sha256(path.encode("utf-8")).hexdigest()[:32]
