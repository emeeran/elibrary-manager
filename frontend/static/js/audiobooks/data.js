"use strict";

/**
 * Audiobooks page: server data loading, scanning, syncing, and uploads.
 */

async function loadAudiobooks() {
    abShowLoading("Loading audiobooks...");
    try {
        const [sortBy, sortDir] = Audiobooks.sort.split(":");
        const params = new URLSearchParams({
            page: "1",
            page_size: "500",
            sort_by: sortBy,
            sort_dir: sortDir,
        });
        if (Audiobooks.filter) params.set("search", Audiobooks.filter);
        const data = await apiGet(`/api/audiobooks?${params.toString()}`);
        Audiobooks.items = data.audiobooks || [];
        renderAudiobookGrid(Audiobooks.items);
        updateAudiobookCount(Number(data.total) || 0);
    } catch (error) {
        console.error("Failed to load audiobooks:", error);
        abError("Failed to load audiobooks");
    } finally {
        abHideLoading();
    }
}

async function scanAudiobooks() {
    abShowLoading("Scanning audiobook folder...");
    try {
        const result = await apiPost("/api/audiobooks/scan", {});
        const { scanned, imported, skipped, errors, path } = result;
        abNotify(
            `Scanned ${scanned} file${scanned === 1 ? "" : "s"} in ${path}: ` +
                `${imported} imported, ${skipped} already indexed, ${errors} error${errors === 1 ? "" : "s"}.`,
            errors > 0 ? "warning" : "success",
        );
        await loadAudiobooks();
    } catch (error) {
        console.error("Audiobook scan failed:", error);
        abError(error.message || "Audiobook scan failed");
    } finally {
        abHideLoading();
    }
}

async function syncAllAudible() {
    abShowLoading("Syncing metadata from Audible...");
    try {
        const result = await apiPost("/api/audiobooks/audible/sync-all", {});
        const { synced, failed } = result;
        if (synced === 0 && failed === 0) {
            abNotify("No audiobooks with an ASIN to sync.", "info");
        } else {
            abNotify(
                `Audible sync: ${synced} updated, ${failed} failed.`,
                failed > 0 ? "warning" : "success",
            );
        }
        await loadAudiobooks();
    } catch (error) {
        console.error("Audible sync failed:", error);
        abError(error.message || "Audible sync failed");
    } finally {
        abHideLoading();
    }
}

async function handleUpload(event) {
    event.preventDefault();
    const input = document.getElementById("ab-file-input");
    const button = document.getElementById("ab-upload-submit");
    const file = input && input.files ? input.files[0] : null;
    if (!file) {
        abError("Choose an audio file first.");
        return;
    }

    const formData = new FormData();
    formData.append("file", file);

    if (button) {
        button.disabled = true;
        button.textContent = "Uploading...";
    }
    try {
        const response = await apiFetch("/api/audiobooks/upload", { method: "POST", body: formData }, 0);
        if (!response.ok) {
            let message = "Upload failed";
            try {
                const payload = await response.json();
                message = payload.message || payload.detail || message;
            } catch {
                // Non-JSON error body.
            }
            throw new Error(message);
        }
        closeModal("ab-upload-modal");
        if (input) input.value = "";
        const label = document.getElementById("ab-file-text");
        if (label) label.textContent = "Drop file here or click to browse";
        abNotify("Audiobook uploaded and indexed.", "success");
        await loadAudiobooks();
    } catch (error) {
        console.error("Upload failed:", error);
        abError(error.message || "Upload failed");
    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = "Upload";
        }
    }
}

function initializeAudiobookFileInput() {
    const input = document.getElementById("ab-file-input");
    const label = document.getElementById("ab-file-text");
    if (!input || !label) return;
    input.addEventListener("change", () => {
        label.textContent = input.files && input.files[0] ? input.files[0].name : "Drop file here or click to browse";
    });
}
