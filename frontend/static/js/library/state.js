/**
 * Library page: shared state, icons, and HTML escaping.

Loaded first. Top-level `const`/`let` in a classic script are visible to all
subsequently-loaded classic scripts (shared global lexical environment), and
`function` declarations additionally become properties of `window` — which is
what the inline `onclick` handlers in library.html resolve against.
 */


// Library Page JavaScript for eBook Manager
// Pixel-Perfect Icecream UI Clone

// Globals from the lib/ classic scripts (loaded before this file):
// api.js (fetch wrappers), notify.js (window.showNotification via the
// delegating wrapper near the bottom of this file).

let currentPage = 1;

const pageSize = 24;

let currentFilters = {};

let currentView = "grid";

let totalBooks = 0;

let loadedCount = 0;

let isLoadingMore = false;

// Precomputed SVG icons (avoid rebuilding strings per book)
const SVG_EDIT =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>';

const SVG_IMAGE =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z"/></svg>';

const SVG_DELETE =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>';

const SVG_TAG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M17.63 5.84C17.27 5.33 16.67 5 16 5L5 5.01C3.9 5.01 3 5.9 3 7v10c0 1.1.9 1.99 2 1.99L16 19c.67 0 1.27-.33 1.63-.84L22 12l-4.37-6.16z"/></svg>';

const SVG_LOCK =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z"/></svg>';

const SVG_CALIBRE =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M18 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 4h5v8l-2.5-1.5L6 12V4z"/></svg>';

const SVG_INFO =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M11 7h2v2h-2zm0 4h2v6h-2zm1-9C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z"/></svg>';

const SVG_RESTORE =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M20.54 5.23l-1.39-1.68C18.88 3.21 18.47 3 18 3H6c-.47 0-.88.21-1.16.55L3.46 5.23C3.17 5.57 3 6.02 3 6.5V19c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V6.5c0-.48-.17-.93-.46-1.27zM12 17.5L7.5 13H11v-4h2v4h3.5L12 17.5zM5.12 5l.81-1h12l.94 1H5.12z"/></svg>';

// Fast HTML escape using lookup table
const _escMap = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const _escRe = /[&<>"']/g;

function escapeHtml(text) {
  return text.replace(_escRe, (c) => _escMap[c]);
}

// Content-match snippets from the last search (spec 012): {book_id(String): html}
let contentSnippets = null;

// Keyset cursor for the next page (D4); null when paginating by page or at end.
let nextCursor = null;
