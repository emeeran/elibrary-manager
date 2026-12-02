"use strict";

/**
 * Audiobooks page: shared mutable state and small formatters.
 *
 * Loaded first. Classic script: top-level declarations are visible to the
 * sibling modules, and top-level `function` declarations become window
 * properties for the inline handlers in audiobooks.html.
 */
const Audiobooks = {
    items: [],
    current: null,
    chapters: [],
    audio: null,
    playing: false,
    rate: parseFloat(storageGetRaw("dawnstar_ab_rate", "1")) || 1,
    volume: parseInt(storageGetRaw("dawnstar_ab_volume", "80"), 10),
    saveTimer: null,
    saveDelay: 2000,
    filter: "",
    sort: "added_date:desc",
    pendingSeek: 0,
};

/** Cover URL for an audiobook, or null when it has no extracted cover. */
function abCoverUrl(item) {
    if (!item || !item.cover_path) return null;
    return `/audiobook-covers/${encodeURIComponent(item.cover_path)}`;
}

/** Human duration: "12h 34m", "34m", "45s". */
function formatDuration(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    if (hours > 0) return `${hours}h ${minutes}m`;
    if (minutes > 0) return `${minutes}m`;
    return `${total}s`;
}

/** Clock duration for the seek bar: "1:23:45" or "4:05". */
function formatClock(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const pad = (value) => String(value).padStart(2, "0");
    return hours > 0 ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${minutes}:${pad(secs)}`;
}

/** Index of the chapter containing the current playback position. */
function abCurrentChapterIndex() {
    const audio = Audiobooks.audio;
    if (!audio || !Audiobooks.chapters.length) return 0;
    const time = audio.currentTime || 0;
    for (let i = Audiobooks.chapters.length - 1; i >= 0; i -= 1) {
        const chapter = Audiobooks.chapters[i];
        if (time >= (chapter.start_seconds || 0)) return i;
    }
    return 0;
}
