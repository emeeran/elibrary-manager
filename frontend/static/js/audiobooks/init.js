"use strict";

/**
 * Audiobooks page: bootstrap, search/sort wiring, and keyboard shortcuts.
 */

function initializeAudiobookSearch() {
    const input = document.getElementById("ab-search");
    if (!input) return;
    input.addEventListener(
        "input",
        debounce(() => {
            Audiobooks.filter = input.value.trim();
            loadAudiobooks();
        }, 300),
    );
}

function initializeAudiobookSort() {
    const select = document.getElementById("ab-sort");
    if (!select) return;
    select.value = Audiobooks.sort;
    select.addEventListener("change", () => {
        Audiobooks.sort = select.value;
        loadAudiobooks();
    });
}

function initializePlayerDefaults() {
    const volume = document.getElementById("abp-volume");
    if (volume) volume.value = String(Audiobooks.volume);
    const rate = document.getElementById("abp-rate");
    if (rate) rate.value = String(Audiobooks.rate);
}

function initializeAudiobookShortcuts() {
    document.addEventListener("keydown", (event) => {
        const tag = event.target && event.target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target.isContentEditable) {
            return;
        }
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        if (!Audiobooks.audio) return;

        if (event.code === "Space") {
            event.preventDefault();
            togglePlay();
        } else if (event.key === "ArrowLeft") {
            event.preventDefault();
            skipBy(-15);
        } else if (event.key === "ArrowRight") {
            event.preventDefault();
            skipBy(15);
        }
    });
}

function initializeAudiobookVisibilityFlush() {
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden" && Audiobooks.audio) {
            clearTimeout(Audiobooks.saveTimer);
            saveProgressNow();
        }
    });
    window.addEventListener("beforeunload", () => {
        if (Audiobooks.audio) saveProgressNow();
    });
}

document.addEventListener("DOMContentLoaded", () => {
    initializeSidebarState();
    initializeAudiobookModals();
    initializeGridDelegation();
    initializeAudiobookFileInput();
    initializeAudiobookSearch();
    initializeAudiobookSort();
    initializePlayerDefaults();
    initializeAudiobookShortcuts();
    initializeAudiobookVisibilityFlush();
    loadAudiobooks();
});
