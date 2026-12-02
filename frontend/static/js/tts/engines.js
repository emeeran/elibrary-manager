/**
 * TTS: the two engines — WebSpeechTTS (browser speech synthesis) and
ServerTTS (edge-tts / gTTS via the backend) — plus engine selection.
 */

"use strict";

/**
 * Web Speech API TTS (Browser)
 * Fallback engine when server-side TTS is unavailable
 */
class WebSpeechTTS {
  constructor() {
    this.synth = window.speechSynthesis;
    this.utterance = null;
    this.isPaused = false;
    this.currentText = "";
    this.voices = [];

    this.loadVoices();
    if (speechSynthesis.onvoiceschanged !== undefined) {
      speechSynthesis.onvoiceschanged = () => this.loadVoices();
    }
  }

  loadVoices() {
    this.voices = this.synth.getVoices() || [];
  }

  getVoices() {
    return this.voices;
  }

  speak(text, options = {}) {
    this.stop();
    this.currentText = text;
    this.utterance = new SpeechSynthesisUtterance(text);

    // Handle voice selection (can be index or voice object)
    if (options.voice) {
      if (typeof options.voice === "number") {
        this.utterance.voice = this.voices[options.voice] || null;
      } else if (typeof options.voice === "object") {
        this.utterance.voice = options.voice;
      }
    }

    this.utterance.rate = options.rate || 1.0;
    this.utterance.pitch = options.pitch || 1.0;
    this.utterance.volume = options.volume || 1.0;

    this.utterance.onstart = () => {
      updateTTSButtonState("playing");
      // Spec 006 v1.2 (AC-006.27): OS media controls drive this session.
      _bindMediaSession(text.slice(0, 60));
    };
    this.utterance.onend = () => {
      updateTTSButtonState("idle");
      // Spec 006 v1.2 (AC-006.27): release OS media controls.
      _clearMediaSession();
    };
    this.utterance.onpause = () => {
      updateTTSButtonState("paused");
    };
    this.utterance.onresume = () => {
      updateTTSButtonState("playing");
    };
    this.utterance.onerror = (e) => {
      if (e.error !== "interrupted" && e.error !== "canceled") {
        console.error("Browser TTS Error:", e.error);
      }
      updateTTSButtonState("idle");
    };

    startBrowserWordTracking(this.utterance);
    this.synth.speak(this.utterance);
  }

  pause() {
    if (this.synth.speaking && !this.isPaused) {
      this.synth.pause();
      this.isPaused = true;
    }
  }

  resume() {
    if (this.isPaused) {
      this.synth.resume();
      this.isPaused = false;
    }
  }

  stop() {
    this.synth.cancel();
    this.isPaused = false;
    updateTTSButtonState("idle");
    clearHighlights();
  }

  isSpeaking() {
    return this.synth.speaking && !this.isPaused;
  }

  get isPaused() {
    return this._isPaused;
  }

  set isPaused(value) {
    this._isPaused = value;
  }
}

/**
 * Server-side TTS (EdgeTTS or gTTS)
 * Uses fetch API to get audio from server
 */
class ServerTTS {
  constructor(engine) {
    this.engine = engine; // 'edgetts' or 'gtts'
    this.isPlaying = false;
    this.isPaused = false;
  }

  async speak(text, options = {}) {
    this.stop();

    const voice = options.voice || null;
    const rate = options.rate || 1.0;
    const pitch = options.pitch || "+0Hz";

    try {
      isServerLoading = true;
      updateTTSButtonState("loading");

      const response = await fetch("/api/tts/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, voice, rate, pitch }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(
          errorData.detail ||
            errorData.message ||
            "Failed to generate speech",
        );
      }

      // Buffer all chunks, then play — avoids src-swap bugs
      const reader = response.body.getReader();
      const chunks = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
      }

      if (chunks.length === 0) {
        throw new Error("No audio data received");
      }

      const objectUrl = URL.createObjectURL(
        new Blob(chunks, { type: "audio/mpeg" }),
      );

      audioElement = new Audio(objectUrl);
      audioElement.playbackRate = rate;
      audioElement.onended = () => this.stop();
      audioElement.onerror = (e) => {
        console.error(`${this.engine} Audio Error:`, e);
        this.stop();
      };
      audioElement.onplay = () => updateTTSButtonState("playing");
      audioElement.onpause = () => {
        if (!this.isPaused) updateTTSButtonState("idle");
      };

      await audioElement.play();

      audioElement._objectUrl = objectUrl;
      // Single-segment highlight: wrap text as one segment
      _buildSegmentWordMap([text]);
      _startSegmentTracking(0);
      this.isPlaying = true;
      isServerLoading = false;
    } catch (error) {
      console.error(`${this.engine} TTS Error:`, error);
      isServerLoading = false;
      updateTTSButtonState("idle");
      throw error;
    }
  }

  /**
   * Speak text in segments — first segment plays immediately,
   * remaining segments are fetched while current one plays.
   */
  async speakSegments(segments, options = {}) {
    this.stop();
    if (segments.length === 0) return;

    const voice = options.voice || null;
    const rate = options.rate || 1.0;
    const pitch = options.pitch || "+0Hz";

    try {
      isServerLoading = true;
      updateTTSButtonState("loading");

      // Build segment-to-DOM-word mapping for highlighting
      _buildSegmentWordMap(segments);

      // Fetch first segment immediately
      const firstBlob = await _fetchAudioChunk(
        segments[0],
        voice,
        rate,
        pitch,
      );

      const objectUrl = URL.createObjectURL(firstBlob);
      audioElement = new Audio(objectUrl);
      audioElement.playbackRate = rate;
      audioElement.onplay = () => updateTTSButtonState("playing");
      audioElement.onpause = () => {
        if (!this.isPaused) updateTTSButtonState("idle");
      };

      this.isPlaying = true;
      isServerLoading = false;
      await audioElement.play();
      audioElement._objectUrl = objectUrl;
      // Spec 006 v1.2 (AC-006.27): OS media controls drive this session.
      _bindMediaSession(segments[0].slice(0, 60));

      // Start highlighting for segment 0
      _startSegmentTracking(0);

      // Prefetch next segment while current plays
      let prefetchPromise =
        segments.length > 1
          ? _fetchAudioChunk(segments[1], voice, rate, pitch).catch(
              () => null,
            )
          : null;

      for (let i = 1; i < segments.length; i++) {
        // Wait for current audio to end (unless stopped)
        await new Promise((resolve) => {
          if (!audioElement) {
            resolve();
            return;
          }
          audioElement.onended = () => resolve();
          const checkStop = setInterval(() => {
            if (!this.isPlaying) {
              clearInterval(checkStop);
              resolve();
            }
          }, 200);
        });

        if (!this.isPlaying) break;

        // Spec 006 v1.2 (AC-006.24): configured pause between spoken
        // segments (Moon+ "Speaking Interval"). 0 = back-to-back.
        const intervalMs = getTTSSentenceInterval();
        if (intervalMs > 0) {
          await new Promise((resolve) =>
            setTimeout(resolve, intervalMs),
          );
          if (!this.isPlaying) break;
        }

        // Use prefetched blob or fetch now
        const blob =
          (await prefetchPromise) ||
          (await _fetchAudioChunk(segments[i], voice, rate, pitch).catch(
            () => null,
          ));
        if (!blob) break;

        // Start prefetching next segment
        prefetchPromise =
          i + 1 < segments.length
            ? _fetchAudioChunk(segments[i + 1], voice, rate, pitch).catch(
                () => null,
              )
            : null;

        const newUrl = URL.createObjectURL(blob);
        if (audioElement._objectUrl)
          URL.revokeObjectURL(audioElement._objectUrl);
        audioElement.src = newUrl;
        audioElement._objectUrl = newUrl;
        await audioElement.play();

        _startSegmentTracking(i);
      }

      // Final segment ended
      audioElement.onended = () => this.stop();
    } catch (error) {
      console.error(`${this.engine} Segment TTS Error:`, error);
      isServerLoading = false;
      updateTTSButtonState("idle");
      throw error;
    }
  }

  pause() {
    if (audioElement && this.isPlaying && !this.isPaused) {
      audioElement.pause();
      this.isPaused = true;
      updateTTSButtonState("paused");
    }
  }

  resume() {
    if (this.isPaused && audioElement) {
      audioElement.play();
      this.isPaused = false;
      updateTTSButtonState("playing");
    }
  }

  stop() {
    if (audioElement) {
      audioElement.pause();
      if (audioElement._objectUrl) {
        URL.revokeObjectURL(audioElement._objectUrl);
      }
      audioElement = null;
    }
    this.isPlaying = false;
    this.isPaused = false;
    updateTTSButtonState("idle");
    clearHighlights();
    // Spec 006 v1.2 (AC-006.27): release OS media controls.
    _clearMediaSession();
  }

  isSpeaking() {
    return this.isPlaying && !this.isPaused;
  }
}

// Initialize TTS instances
let webSpeechTTS = null;

let serverTTS = null;

/**
 * Get the best available TTS engine with fallback
 */
function getAvailableEngine() {
  // If user explicitly selected an engine, try that first
  const preferred = currentEngine;

  // Try preferred engine first
  if (preferred === ENGINE_BROWSER) {
    if (WebSpeechTTS.isSupported()) {
      if (!webSpeechTTS) webSpeechTTS = new WebSpeechTTS();
      return { engine: ENGINE_BROWSER, tts: webSpeechTTS };
    }
  } else if (preferred === ENGINE_EDGETTS || preferred === ENGINE_GTTS) {
    // Server-side engines always available (backend handles fallback)
    if (!serverTTS || serverTTS.engine !== preferred) {
      serverTTS = new ServerTTS(preferred);
    }
    return { engine: preferred, tts: serverTTS };
  }

  // Fallback chain
  for (const engine of ENGINE_PRIORITY) {
    if (engine === ENGINE_BROWSER) {
      if (WebSpeechTTS.isSupported()) {
        if (!webSpeechTTS) webSpeechTTS = new WebSpeechTTS();
        return { engine: ENGINE_BROWSER, tts: webSpeechTTS };
      }
    } else {
      // Server-side engine
      if (!serverTTS) serverTTS = new ServerTTS(engine);
      return { engine, tts: serverTTS };
    }
  }

  return null;
}

function getTTS() {
  const available = getAvailableEngine();
  return available ? available.tts : null;
}

function getCurrentEngineName() {
  const available = getAvailableEngine();
  return available ? available.engine : null;
}

// Web Speech API static check
WebSpeechTTS.isSupported = function () {
  return "speechSynthesis" in window;
};
