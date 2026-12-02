"use strict";

/**
 * Audiobooks page: sidebar, loading overlay, and notification helpers.
 */

function toggleSidebar() {
    const sidebar = document.getElementById("sidebar");
    if (!sidebar) return;
    sidebar.classList.toggle("collapsed");
    localStorage.setItem("sidebar-collapsed", sidebar.classList.contains("collapsed"));
}

function initializeSidebarState() {
    const sidebar = document.getElementById("sidebar");
    if (sidebar && localStorage.getItem("sidebar-collapsed") === "true") {
        sidebar.classList.add("collapsed");
    }
}

function abShowLoading(text) {
    const overlay = document.getElementById("loading-overlay");
    if (overlay) overlay.classList.remove("hidden");
    const label = document.getElementById("loading-text");
    if (label && text) label.textContent = text;
}

function abHideLoading() {
    const overlay = document.getElementById("loading-overlay");
    if (overlay) overlay.classList.add("hidden");
}

function abNotify(message, type = "info") {
    if (typeof window.notify === "function") {
        window.notify(message, { type });
    } else {
        console.warn(message);
    }
}

function abError(message) {
    abNotify(message, "error");
}
