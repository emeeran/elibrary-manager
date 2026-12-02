"use strict";

/**
 * Audiobooks page: upload/edit modals, favorites, and Audible lookups.
 */

function openUploadModal() {
    const modal = document.getElementById("ab-upload-modal");
    if (modal) modal.classList.remove("hidden");
}

function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.add("hidden");
}

function initializeAudiobookModals() {
    document.querySelectorAll(".modal-overlay").forEach((overlay) => {
        overlay.addEventListener("click", (event) => {
            if (event.target === overlay) overlay.classList.add("hidden");
        });
    });
}

function _editValue(id) {
    const element = document.getElementById(id);
    return element ? element.value.trim() : "";
}

function _setEditValue(id, value) {
    const element = document.getElementById(id);
    if (element) element.value = value == null ? "" : String(value);
}

function _setAudibleStatus(message, isError = false) {
    const status = document.getElementById("ab-audible-status");
    if (!status) return;
    status.textContent = message;
    status.style.color = isError ? "var(--danger-text, #b02a37)" : "var(--text-secondary, #5a5a5a)";
}

/** Populate and open the edit/details modal for one audiobook. */
async function openEditModal(id) {
    try {
        const detail = await apiGet(`/api/audiobooks/${id}`);
        _setEditValue("ab-edit-id", detail.id);
        _setEditValue("ab-edit-title", detail.title);
        _setEditValue("ab-edit-author", detail.author);
        _setEditValue("ab-edit-narrator", detail.narrator);
        _setEditValue("ab-edit-asin", detail.asin);
        _setEditValue("ab-edit-series", detail.series);
        _setEditValue("ab-edit-series-index", detail.series_index);
        _setEditValue("ab-edit-publisher", detail.publisher);
        _setEditValue("ab-edit-publish-date", detail.publish_date);
        _setEditValue("ab-edit-language", detail.language);
        _setEditValue("ab-edit-description", detail.description);
        const favorite = document.getElementById("ab-edit-favorite");
        if (favorite) favorite.checked = Boolean(detail.is_favorite);
        _setAudibleStatus("");
        const modal = document.getElementById("ab-edit-modal");
        if (modal) modal.classList.remove("hidden");
    } catch (error) {
        console.error("Failed to open audiobook:", error);
        abError("Failed to load audiobook details");
    }
}

function _readEditPayload() {
    const toNull = (value) => (value ? value : null);
    const seriesIndex = parseFloat(_editValue("ab-edit-series-index"));
    const favorite = document.getElementById("ab-edit-favorite");
    return {
        title: _editValue("ab-edit-title"),
        author: toNull(_editValue("ab-edit-author")),
        narrator: toNull(_editValue("ab-edit-narrator")),
        asin: toNull(_editValue("ab-edit-asin").toUpperCase()),
        series: toNull(_editValue("ab-edit-series")),
        series_index: Number.isFinite(seriesIndex) ? seriesIndex : null,
        publisher: toNull(_editValue("ab-edit-publisher")),
        publish_date: toNull(_editValue("ab-edit-publish-date")),
        language: toNull(_editValue("ab-edit-language")),
        description: toNull(_editValue("ab-edit-description")),
        is_favorite: favorite ? favorite.checked : false,
    };
}

async function saveAudiobookEdits(event) {
    event.preventDefault();
    const id = _editValue("ab-edit-id");
    if (!id) return;
    const payload = _readEditPayload();
    if (!payload.title) {
        abError("A title is required.");
        return;
    }
    try {
        await apiPut(`/api/audiobooks/${id}`, payload);
        closeModal("ab-edit-modal");
        abNotify("Audiobook details saved.", "success");
        await loadAudiobooks();
    } catch (error) {
        console.error("Failed to save audiobook:", error);
        abError(error.message || "Failed to save audiobook details");
    }
}

async function toggleFavorite(id) {
    const item = Audiobooks.items.find((entry) => entry.id === id);
    if (!item) return;
    try {
        await apiPut(`/api/audiobooks/${id}`, { is_favorite: !item.is_favorite });
        item.is_favorite = !item.is_favorite;
        renderAudiobookGrid(Audiobooks.items);
        abNotify(item.is_favorite ? "Added to favorites." : "Removed from favorites.", "success");
    } catch (error) {
        console.error("Failed to toggle favorite:", error);
        abError("Failed to update favorite");
    }
}

async function deleteAudiobook() {
    const id = _editValue("ab-edit-id");
    if (!id) return;
    if (!window.confirm("Remove this audiobook from the library? The audio file is not deleted.")) {
        return;
    }
    try {
        await apiDelete(`/api/audiobooks/${id}`);
        closeModal("ab-edit-modal");
        abNotify("Audiobook removed from the library.", "success");
        await loadAudiobooks();
    } catch (error) {
        console.error("Failed to delete audiobook:", error);
        abError(error.message || "Failed to remove audiobook");
    }
}

async function lookupAudible() {
    const asin = _editValue("ab-edit-asin").toUpperCase();
    if (!asin) {
        _setAudibleStatus("Enter an Audible ASIN first.", true);
        return;
    }
    _setAudibleStatus("Looking up…");
    try {
        const metadata = await apiPost("/api/audiobooks/audible/lookup", { asin });
        if (metadata.title) _setEditValue("ab-edit-title", metadata.title);
        if (metadata.authors && metadata.authors.length) {
            _setEditValue("ab-edit-author", metadata.authors.join(", "));
        }
        if (metadata.narrators && metadata.narrators.length) {
            _setEditValue("ab-edit-narrator", metadata.narrators.join(", "));
        }
        if (metadata.series) _setEditValue("ab-edit-series", metadata.series);
        if (metadata.series_index != null) _setEditValue("ab-edit-series-index", metadata.series_index);
        if (metadata.publisher) _setEditValue("ab-edit-publisher", metadata.publisher);
        if (metadata.publish_date) _setEditValue("ab-edit-publish-date", metadata.publish_date);
        if (metadata.language) _setEditValue("ab-edit-language", metadata.language);
        if (metadata.description) _setEditValue("ab-edit-description", metadata.description);
        const duration = metadata.duration_seconds
            ? ` · ${formatDuration(metadata.duration_seconds)}`
            : "";
        _setAudibleStatus(`Found “${metadata.title}”${duration}. Review, then Save.`);
    } catch (error) {
        console.error("Audible lookup failed:", error);
        _setAudibleStatus(error.message || "Audible lookup failed.", true);
    }
}

async function syncFromAudible() {
    const id = _editValue("ab-edit-id");
    if (!id) return;
    const asin = _editValue("ab-edit-asin").toUpperCase();
    if (!asin) {
        _setAudibleStatus("Enter an Audible ASIN first.", true);
        return;
    }
    _setAudibleStatus("Syncing from Audible…");
    try {
        // Persist the ASIN (and any other edits) before syncing.
        await apiPut(`/api/audiobooks/${id}`, _readEditPayload());
        const result = await apiPost(`/api/audiobooks/${id}/audible-sync`, {});
        closeModal("ab-edit-modal");
        abNotify(`Synced “${result.metadata.title}” from Audible.`, "success");
        await loadAudiobooks();
    } catch (error) {
        console.error("Audible sync failed:", error);
        _setAudibleStatus(error.message || "Audible sync failed.", true);
    }
}
