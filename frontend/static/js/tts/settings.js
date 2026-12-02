/**
 * TTS: sentence interval, character filter, sleep timer, and media
session integration.
 */

"use strict";

// ------------------------------------------------------------------ //
// Playback controls (spec 006 v1.2, Moon+ parity)                     //
// ------------------------------------------------------------------ //

/**
 * Configured pause between spoken segments in ms (AC-006.24).
 * @returns {number} interval in ms, 0 = off
 */
function getTTSSentenceInterval() {
  const v = parseInt(
    localStorage.getItem("dawnstar_tts_sentence_interval"),
    10,
  );
  return Number.isFinite(v) && v > 0 ? Math.min(v, 2000) : 0;
}

/**
 * Set the sentence interval and persist it.
 * @param {number} ms - Interval in ms (0 = off, max 2000)
 */
function setTTSSentenceInterval(ms) {
  const v = Math.max(0, Math.min(2000, parseInt(ms, 10) || 0));
  localStorage.setItem("dawnstar_tts_sentence_interval", String(v));
  const display = document.getElementById("tts-sentence-interval-value");
  if (display) display.textContent = v === 0 ? "Off" : `${v} ms`;
  if (window.IcecreamReader) window.syncSettingsToServer();
}

/**
 * Strip every character of the configured filter from text before
 * synthesis (AC-006.25).
 * @param {string} text - Text about to be spoken
 * @returns {string} filtered text
 */
function applyTTSCharFilter(text) {
  const filter = localStorage.getItem("dawnstar_tts_char_filter") || "";
  if (!filter || !text) return text;
  const escaped = filter.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`[${escaped}]`, "g"), "");
}

/**
 * Set the character filter and persist it (AC-006.25).
 * @param {string} chars - Characters to strip before speaking
 */
function setTTSCharFilter(chars) {
  localStorage.setItem("dawnstar_tts_char_filter", (chars || "").slice(0, 100));
  if (window.IcecreamReader) window.syncSettingsToServer();
}

// Sleep timer (AC-006.26) — session-scoped by design.
let _ttsSleepTimerId = null;

/**
 * Arm (or re-arm) the TTS sleep timer.
 * @param {number} minutes - Minutes until playback stops; 0 cancels
 */
function armTTSSleepTimer(minutes) {
  if (_ttsSleepTimerId) {
    clearTimeout(_ttsSleepTimerId);
    _ttsSleepTimerId = null;
  }
  const mins = parseInt(minutes, 10) || 0;
  if (mins <= 0) {
    window.notify?.("TTS sleep timer off", { type: "info" });
    return;
  }
  _ttsSleepTimerId = setTimeout(() => {
    _ttsSleepTimerId = null;
    getTTS()?.stop();
    window.notify?.(`TTS stopped — sleep timer (${mins} min) elapsed`, {
      type: "info",
    });
  }, mins * 60 * 1000);
  window.notify?.(`TTS will stop in ${mins} min`, { type: "info" });
}

/**
 * Cancel the armed sleep timer without stopping playback.
 */
function cancelTTSSleepTimer() {
  if (_ttsSleepTimerId) {
    clearTimeout(_ttsSleepTimerId);
    _ttsSleepTimerId = null;
    window.notify?.("TTS sleep timer cancelled", { type: "info" });
  }
}

// Media Session integration (AC-006.27): hardware media keys / OS media
// controls drive the current TTS session.
const _mediaSessionSupported =
  typeof navigator !== "undefined" && "mediaSession" in navigator;

/**
 * Bind play/pause/stop media-session actions to the live TTS instance.
 * @param {string} title - Track title shown in the OS media UI
 */
function _bindMediaSession(title) {
  if (!_mediaSessionSupported) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: title || "eLibrary Read Aloud",
      artist: "eLibrary Manager",
    });
    navigator.mediaSession.setActionHandler("play", () =>
      getTTS()?.resume(),
    );
    navigator.mediaSession.setActionHandler("pause", () =>
      getTTS()?.pause(),
    );
    navigator.mediaSession.setActionHandler("stop", () => getTTS()?.stop());
  } catch {
    // MediaSession API quirks (e.g. unsupported action) are non-fatal.
  }
}

/**
 * Clear media-session metadata and handlers when TTS stops.
 */
function _clearMediaSession() {
  if (!_mediaSessionSupported) return;
  try {
    navigator.mediaSession.metadata = null;
    navigator.mediaSession.setActionHandler("play", null);
    navigator.mediaSession.setActionHandler("pause", null);
    navigator.mediaSession.setActionHandler("stop", null);
  } catch {
    // Non-fatal.
  }
}
