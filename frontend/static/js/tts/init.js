/**
 * TTS: keyboard shortcut, DOM-ready initialization, and the window.tts
public API. Loaded last so every referenced sibling is defined.
 */

"use strict";

/**
 * Keyboard shortcuts
 */
document.addEventListener("keydown", (e) => {
  if (
    e.target.tagName === "INPUT" ||
    e.target.tagName === "TEXTAREA" ||
    e.target.tagName === "SELECT"
  ) {
    return;
  }

  if (e.key === "s" || e.key === "S") {
    e.preventDefault();
    const tts = getTTS();
    if (tts && !tts.isSpeaking() && !isServerLoading) {
      speakCurrentChapter();
    }
  } else if (e.key === "x" || e.key === "X") {
    e.preventDefault();
    const tts = getTTS();
    if (tts) tts.stop();
  } else if (e.key === " ") {
    e.preventDefault();
    pauseResume();
  } else if (e.key === "[") {
    e.preventDefault();
    const rateInput = document.getElementById("speed-selector");
    if (rateInput) {
      const newRate = Math.max(0.5, parseFloat(rateInput.value) - 0.1);
      rateInput.value = newRate.toFixed(1);
      updateRate(newRate);
    }
  } else if (e.key === "]") {
    e.preventDefault();
    const rateInput = document.getElementById("speed-selector");
    if (rateInput) {
      const newRate = Math.min(2.0, parseFloat(rateInput.value) + 0.1);
      rateInput.value = newRate.toFixed(1);
      updateRate(newRate);
    }
  }
});

// Initialize when DOM is ready
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initTTS);
} else {
  initTTS();
}

// Export public API
window.tts = {
  speak: (text, options) => getTTS()?.speak(text, options),
  pause: () => getTTS()?.pause(),
  resume: () => getTTS()?.resume(),
  stop: () => getTTS()?.stop(),
  toggle,
  pauseResume,
  isSpeaking: () => getTTS()?.isSpeaking() || false,
  isLoading: () => isServerLoading,
  segmentSentencesAndWords,
  highlightWord,
  clearHighlights,
  // Reuse updateRate (writes localStorage + updates the rate display).
  // The previous body called getTTS()?.setRate(), which no engine
  // implements — setRate has thrown for every engine since the API was
  // added, and nothing in the shipped UI called it, so it went unnoticed.
  setRate: updateRate,
  speakCurrentChapter,
  speakText,
  getEngine: () => getCurrentEngineName(),
  setEngine: (engine) => {
    currentEngine = engine;
    localStorage.setItem("dawnstar_tts_engine", engine);
    getTTS()?.stop();
    updateVoiceList();
  },
  getRate: () =>
    parseFloat(localStorage.getItem("dawnstar_tts_rate") || "1.0"),
  // Playback controls (spec 006 v1.2)
  setSentenceInterval: setTTSSentenceInterval,
  getSentenceInterval: getTTSSentenceInterval,
  setCharFilter: setTTSCharFilter,
  getCharFilter: () =>
    localStorage.getItem("dawnstar_tts_char_filter") || "",
  armSleepTimer: armTTSSleepTimer,
  cancelSleepTimer: cancelTTSSleepTimer,
  setVolume: (volume) => {
    if (audioElement) {
      audioElement.volume = Math.max(0, Math.min(1, volume / 100));
    }
  },
  getVoices: () => {
    const engine = getCurrentEngineName();
    if (engine === ENGINE_EDGETTS) return edgeTTSVoices;
    if (engine === ENGINE_GTTS) return gttsVoices;
    return webSpeechTTS?.getVoices() || [];
  },
  ENGINES: {
    EDGETTS: ENGINE_EDGETTS,
    BROWSER: ENGINE_BROWSER,
    GTTS: ENGINE_GTTS,
  },
};

// Export global functions
window.updateVoice = updateVoice;

window.updateRate = updateRate;
