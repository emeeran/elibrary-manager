/**
 * TTS: engine constants and shared state.

Loaded first. The module set replaces the old whole-file IIFE: statements
moved to top level (classic scripts share one global scope), each module
keeps `"use strict"`, and the public surface is still assigned explicitly
in init.js (window.tts, window.updateVoice, window.updateRate).
 */

"use strict";

// TTS Engine types
const ENGINE_EDGETTS = "edgetts";

const ENGINE_BROWSER = "browser";

const ENGINE_GTTS = "gtts";

// Engine priority order for fallback
const ENGINE_PRIORITY = [ENGINE_EDGETTS, ENGINE_BROWSER, ENGINE_GTTS];

// Current TTS engine
let currentEngine =
  localStorage.getItem("dawnstar_tts_engine") || ENGINE_EDGETTS;

let isServerLoading = false;

// Voice storage
let edgeTTSVoices = [];

let gttsVoices = [];

// Audio element for server-side TTS
let audioElement = null;
