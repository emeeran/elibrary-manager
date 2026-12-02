/**
 * TTS: voice loading, engine initialization, and the voice list UI.
 */

"use strict";

// Load voices for server-side engines
async function loadServerVoices(engine) {
  try {
    const response = await fetch(`/api/tts/voices?engine=${engine}`);
    const data = await response.json();
    return data.voices || [];
  } catch (error) {
    console.error(`Failed to load ${engine} voices:`, error);
    return [];
  }
}

// Initialize TTS UI
async function initTTS() {
  const engineSelect =
    document.getElementById("tts-engine-select") ||
    document.getElementById("tts-service-select");
  const voiceSelect = document.getElementById("voice-select");

  // Set current engine in dropdown
  if (engineSelect) {
    engineSelect.value = currentEngine;

    // Populate engine options
    const engines = [
      { id: ENGINE_EDGETTS, name: "EdgeTTS (Neural)" },
      { id: ENGINE_BROWSER, name: "Browser (Built-in)" },
      { id: ENGINE_GTTS, name: "Google TTS" },
    ];

    engineSelect.innerHTML = engines
      .map((e) => `<option value="${e.id}">${e.name}</option>`)
      .join("");

    engineSelect.value = currentEngine;

    // Engine change handler
    engineSelect.addEventListener("change", async (e) => {
      currentEngine = e.target.value;
      localStorage.setItem("dawnstar_tts_engine", currentEngine);

      // Stop any current playback
      getTTS()?.stop();

      // Update voice list
      await updateVoiceList();
    });
  }

  // Seed engine/voice from server settings when this browser hasn't chosen
  // yet, so the operator's server-side default applies everywhere.
  try {
    const resp = await fetch("/api/settings");
    if (resp.ok) {
      const server = await resp.json();
      if (server.tts_engine && !localStorage.getItem("dawnstar_tts_engine")) {
        localStorage.setItem("dawnstar_tts_engine", server.tts_engine);
      }
      const eng = getCurrentEngineName() || currentEngine;
      const serverVoice = (server.tts_voice || "").replace(/^\w+:/, "");
      if (serverVoice && !localStorage.getItem(`dawnstar_tts_voice_${eng}`)) {
        localStorage.setItem(`dawnstar_tts_voice_${eng}`, serverVoice);
      }
    }
  } catch (error) {
    console.warn("TTS settings seed skipped:", error);
  }

  // Load voices based on engine
  await updateVoiceList();

  // Voice change handler
  if (voiceSelect) {
    voiceSelect.addEventListener("change", (e) => {
      const engine = getCurrentEngineName();
      localStorage.setItem(`dawnstar_tts_voice_${engine}`, e.target.value);
    });
  }

  // Load saved rate preference
  const savedRate = localStorage.getItem("dawnstar_tts_rate");
  const rateInput = document.getElementById("speed-selector");
  const rateDisplay = document.getElementById("rate-display");
  if (savedRate && rateInput && rateDisplay) {
    rateInput.value = savedRate;
    rateDisplay.textContent = parseFloat(savedRate).toFixed(1);
  }

  if (rateInput) {
    rateInput.addEventListener("change", (e) => {
      const rate = parseFloat(e.target.value);
      if (rateDisplay) rateDisplay.textContent = rate.toFixed(1);
      localStorage.setItem("dawnstar_tts_rate", rate.toString());
    });
  }
}

// Update voice list based on current engine
async function updateVoiceList() {
  const voiceSelect = document.getElementById("voice-select");
  if (!voiceSelect) return;

  const engine = getCurrentEngineName() || currentEngine;

  if (engine === ENGINE_EDGETTS) {
    // Load EdgeTTS voices
    if (edgeTTSVoices.length === 0) {
      edgeTTSVoices = await loadServerVoices(ENGINE_EDGETTS);
    }

    if (edgeTTSVoices.length === 0) {
      voiceSelect.innerHTML = '<option value="">No voices available</option>';
      return;
    }

    voiceSelect.innerHTML = edgeTTSVoices
      .map((voice) => `<option value="${voice.id}">${voice.name}</option>`)
      .join("");

    const savedVoice = localStorage.getItem(`dawnstar_tts_voice_${engine}`);
    const defaultVoice = edgeTTSVoices[0]?.id;
    voiceSelect.value = savedVoice || defaultVoice;
  } else if (engine === ENGINE_GTTS) {
    // Load gTTS voices
    if (gttsVoices.length === 0) {
      gttsVoices = await loadServerVoices(ENGINE_GTTS);
    }

    if (gttsVoices.length === 0) {
      voiceSelect.innerHTML = '<option value="">No voices available</option>';
      return;
    }

    voiceSelect.innerHTML = gttsVoices
      .map(
        (voice) =>
          `<option value="${voice.ShortName}">${voice.FriendlyName}</option>`,
      )
      .join("");

    const savedVoice = localStorage.getItem(`dawnstar_tts_voice_${engine}`);
    const defaultVoice = gttsVoices[0]?.ShortName;
    voiceSelect.value = savedVoice || defaultVoice;
  } else {
    // Browser Web Speech API voices
    if (!webSpeechTTS) {
      webSpeechTTS = new WebSpeechTTS();
    }

    const updateVoiceList = () => {
      const voices = webSpeechTTS.getVoices();
      if (voices.length === 0) {
        voiceSelect.innerHTML = '<option value="">Loading voices...</option>';
        return;
      }

      // Group voices by language
      const voicesByLang = {};
      voices.forEach((voice, index) => {
        const lang = voice.lang.split("-")[0];
        if (!voicesByLang[lang]) voicesByLang[lang] = [];
        voicesByLang[lang].push({ voice, index });
      });

      voiceSelect.innerHTML = "";
      Object.keys(voicesByLang)
        .sort()
        .forEach((lang) => {
          const optgroup = document.createElement("optgroup");
          optgroup.label = lang.toUpperCase();
          voicesByLang[lang].forEach(({ voice, index }) => {
            const option = document.createElement("option");
            option.value = index;
            option.textContent = `${voice.name} (${voice.lang})`;
            optgroup.appendChild(option);
          });
          voiceSelect.appendChild(optgroup);
        });

      const savedVoice = localStorage.getItem(`dawnstar_tts_voice_${engine}`);
      if (savedVoice !== null) {
        voiceSelect.value = savedVoice;
      }
    };

    updateVoiceList();
    if (speechSynthesis.onvoiceschanged !== undefined) {
      speechSynthesis.onvoiceschanged = updateVoiceList;
    }
  }
}
