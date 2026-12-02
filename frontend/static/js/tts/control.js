/**
 * TTS: playback control — chapter/text speech, segmentation, voice/rate
updates, toggle and pause/resume.
 */

"use strict";

// Update TTS button state
function updateTTSButtonState(state) {
  const btn = document.getElementById("tts-toggle-btn");
  if (btn) {
    btn.classList.remove("playing", "paused", "loading");
    if (state === "playing") {
      btn.classList.add("playing");
      btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>`;
    } else if (state === "paused") {
      btn.classList.add("paused");
      btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>`;
    } else if (state === "loading") {
      btn.classList.add("loading");
      btn.innerHTML = `<svg class="spin" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 1 1-6.219-8.56"></path></svg>`;
    } else {
      btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>`;
    }
  }

  // Notify reader-specific UI (e.g. reader-icecream.js) of state change
  if (typeof window.updateTTSUI === "function") {
    window.updateTTSUI(state);
  }
}

/**
 * Speak current chapter — splits into sentence chunks for fast first-byte.
 */
async function speakCurrentChapter() {
  const chapterTextEl = document.getElementById("ic-chapter-text");
  if (!chapterTextEl) return;

  const text = chapterTextEl.innerText || chapterTextEl.textContent;
  if (!text || !text.trim()) return;

  // Spec 006 v1.2 (AC-006.25): strip filtered characters before synthesis.
  const plainText = applyTTSCharFilter(text.replace(/\s+/g, " ").trim());

  const rate = parseFloat(localStorage.getItem("dawnstar_tts_rate") || "1.0");
  const voiceValue = localStorage.getItem(
    "dawnstar_tts_voice_" + (getCurrentEngineName() || currentEngine),
  );

  const engine = getCurrentEngineName();
  const tts = getTTS();
  if (!tts) return;

  if (engine === ENGINE_BROWSER) {
    const voiceIndex = parseInt(voiceValue) || 0;
    await tts.speak(plainText, {
      voice: webSpeechTTS?.getVoices()[voiceIndex],
      rate,
    });
  } else {
    // Server TTS: split into ~500-char segments so first chunk plays fast
    const MAX_CHUNK = 500;
    const segments = splitTextIntoSegments(plainText, MAX_CHUNK);
    await tts.speakSegments(segments, { voice: voiceValue, rate });
  }
}

/**
 * Speak arbitrary text with the current engine's saved voice and rate
 * (powering speak-selection / speak-from-cursor).
 */
async function speakText(text) {
  // Spec 006 v1.2 (AC-006.25): strip filtered characters before synthesis.
  const plain = applyTTSCharFilter((text || "").replace(/\s+/g, " ").trim());
  if (!plain) return;
  const rate = parseFloat(localStorage.getItem("dawnstar_tts_rate") || "1.0");
  const voiceValue = localStorage.getItem(
    "dawnstar_tts_voice_" + (getCurrentEngineName() || currentEngine),
  );
  const engine = getCurrentEngineName();
  const tts = getTTS();
  if (!tts) return;
  if (engine === ENGINE_BROWSER) {
    const voiceIndex = parseInt(voiceValue) || 0;
    await tts.speak(plain, {
      voice: webSpeechTTS?.getVoices()[voiceIndex],
      rate,
    });
  } else {
    await tts.speakSegments(splitTextIntoSegments(plain, 500), {
      voice: voiceValue,
      rate,
    });
  }
}

/**
 * Split text into sentence-boundary chunks of roughly maxLen characters.
 */
function splitTextIntoSegments(text, maxLen) {
  const segments = [];
  // Split on sentence boundaries
  const sentences = text.match(/[^.!?]+[.!?]+[\s]*/g) || [text];
  let current = "";

  for (const sentence of sentences) {
    if ((current + sentence).length > maxLen && current.length > 0) {
      segments.push(current.trim());
      current = sentence;
    } else {
      current += sentence;
    }
  }
  if (current.trim()) segments.push(current.trim());
  return segments.length > 0 ? segments : [text];
}

/**
 * Update voice selection (restart with new voice if speaking)
 */
async function updateVoice() {
  const tts = getTTS();
  if (!tts) return;

  const voiceSelect = document.getElementById("voice-select");
  const voiceValue = voiceSelect?.value;

  const engine = getCurrentEngineName();

  if (engine === ENGINE_BROWSER) {
    const voiceIndex = parseInt(voiceValue) || 0;
    if (webSpeechTTS?.getVoices()[voiceIndex]) {
      if (tts.isSpeaking()) {
        const speedSelector = document.getElementById("speed-selector");
        const rate = speedSelector ? parseFloat(speedSelector.value) : 1.0;
        const tempDiv = document.createElement("div");
        tempDiv.innerHTML = window.readerApp?.currentChapterText || "";
        const plainText = tempDiv.textContent || tempDiv.innerText || "";

        tts.speak(plainText, {
          voice: webSpeechTTS.getVoices()[voiceIndex],
          rate,
        });
      }
    }
  } else {
    if (tts.isSpeaking()) {
      tts.stop();
      await speakCurrentChapter();
    }
  }
}

/**
 * Update playback rate
 */
function updateRate(rate) {
  localStorage.setItem("dawnstar_tts_rate", rate.toString());
  const rateDisplay = document.getElementById("rate-display");
  if (rateDisplay) {
    rateDisplay.textContent = parseFloat(rate).toFixed(1);
  }
}

/**
 * Toggle speech on/off
 */
async function toggle() {
  const tts = getTTS();
  if (!tts) return;

  if (tts.isSpeaking() || isServerLoading) {
    tts.stop();
  } else {
    await speakCurrentChapter();
  }
}

/**
 * Pause/Resume toggle
 */
function pauseResume() {
  const tts = getTTS();
  if (!tts) return;

  if (tts.isPaused) {
    tts.resume();
  } else if (tts.isSpeaking()) {
    tts.pause();
  }
}
