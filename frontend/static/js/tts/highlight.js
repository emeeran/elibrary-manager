/**
 * TTS: sentence/word highlighting in the reader DOM (segment-aware).
 */

"use strict";

// ========================================
// SENTENCE HIGHLIGHTING (segment-aware)
// ========================================

let _wordSpans = []; // All word spans in the chapter DOM

let _isHighlighting = false;

let _segmentWordMap = []; // [{startWord, endWord}, ...] per segment

let _trackRAF = null; // RAF handle for tracking loop

let _sentenceSpans = []; // All sentence spans in the chapter DOM

let _currentSentenceEl = null; // Currently highlighted sentence span

/**
 * Wrap sentences and words in the chapter DOM with spans.
 * First wraps sentences, then wraps words inside each sentence.
 */
function segmentSentencesAndWords() {
  const chapterText = document.getElementById("ic-chapter-text");
  if (!chapterText) {
    console.warn("[TTS] #ic-chapter-text not found");
    return;
  }

  // Unwrap any previous tts-sentence and tts-word spans
  chapterText
    .querySelectorAll("span.tts-sentence, span.tts-word")
    .forEach((span) => {
      const parent = span.parentNode;
      if (parent) {
        // Replace with text content
        while (span.firstChild) {
          parent.insertBefore(span.firstChild, span);
        }
        span.remove();
      }
    });
  chapterText.normalize();

  const walker = document.createTreeWalker(
    chapterText,
    NodeFilter.SHOW_TEXT,
    null,
  );
  const textNodes = [];
  let node;
  while ((node = walker.nextNode())) {
    if (node.textContent.trim()) textNodes.push(node);
  }

  _sentenceSpans = [];
  _wordSpans = [];
  let sentenceIndex = 0;
  let wordIndex = 0;

  // Sentence boundary regex: split on . ! ? followed by space or end
  const sentenceRegex = /([.!?]+\s*)/g;

  for (const textNode of textNodes) {
    const text = textNode.textContent;
    const parts = text.split(sentenceRegex);

    const parent = textNode.parentNode;
    if (!parent) continue;
    const fragment = document.createDocumentFragment();

    let currentSentence = "";
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part.trim() === "") continue;

      currentSentence += part;

      // Check if this part ends with sentence boundary (. ! ?)
      if (/[.!?]$/.test(part.trim())) {
        const trimmed = currentSentence.trim();
        if (trimmed) {
          // Create sentence span
          const sentenceSpan = document.createElement("span");
          sentenceSpan.className = "tts-sentence";
          sentenceSpan.dataset.sentenceIndex = sentenceIndex;

          // Now split this sentence into words
          const words = currentSentence.split(/(\s+)/);
          for (const wordPart of words) {
            if (wordPart.trim() === "") {
              sentenceSpan.appendChild(document.createTextNode(wordPart));
            } else {
              const wordSpan = document.createElement("span");
              wordSpan.className = "tts-word";
              wordSpan.dataset.wordIndex = wordIndex;
              wordSpan.textContent = wordPart;
              _wordSpans.push(wordSpan);
              wordIndex++;
              sentenceSpan.appendChild(wordSpan);
            }
          }

          _sentenceSpans.push(sentenceSpan);
          sentenceIndex++;
          fragment.appendChild(sentenceSpan);
          currentSentence = "";
        }
      }
    }
    // Handle any remaining text without sentence boundary
    if (currentSentence.trim()) {
      const sentenceSpan = document.createElement("span");
      sentenceSpan.className = "tts-sentence";
      sentenceSpan.dataset.sentenceIndex = sentenceIndex;

      // Split into words
      const words = currentSentence.split(/(\s+)/);
      for (const wordPart of words) {
        if (wordPart.trim() === "") {
          sentenceSpan.appendChild(document.createTextNode(wordPart));
        } else {
          const wordSpan = document.createElement("span");
          wordSpan.className = "tts-word";
          wordSpan.dataset.wordIndex = wordIndex;
          wordSpan.textContent = wordPart;
          _wordSpans.push(wordSpan);
          wordIndex++;
          sentenceSpan.appendChild(wordSpan);
        }
      }

      _sentenceSpans.push(sentenceSpan);
      sentenceIndex++;
      fragment.appendChild(sentenceSpan);
    }
    parent.replaceChild(fragment, textNode);
  }
}

/**
 * Build a map from TTS segment index → DOM word range.
 */
function _buildSegmentWordMap(segments) {
  segmentSentencesAndWords();

  const allWords = _wordSpans.map((s) => s.textContent.trim());
  _segmentWordMap = [];

  let searchStart = 0;
  for (const seg of segments) {
    const segWords = seg.split(/\s+/).filter((w) => w.length > 0);
    if (segWords.length === 0) {
      _segmentWordMap.push({ startWord: searchStart, endWord: searchStart });
      continue;
    }

    let found = false;
    for (let i = searchStart; i <= allWords.length - segWords.length; i++) {
      let match = true;
      for (let j = 0; j < Math.min(segWords.length, 5); j++) {
        if (allWords[i + j].toLowerCase() !== segWords[j].toLowerCase()) {
          match = false;
          break;
        }
      }
      if (match) {
        const endWord = Math.min(i + segWords.length, allWords.length);
        _segmentWordMap.push({ startWord: i, endWord: endWord });
        searchStart = endWord;
        found = true;
        break;
      }
    }

    if (!found) {
      const startWord = searchStart;
      const endWord = Math.min(
        searchStart + segWords.length,
        allWords.length,
      );
      _segmentWordMap.push({ startWord, endWord });
      searchStart = endWord;
    }
  }
  _isHighlighting = _wordSpans.length > 0;
}

/**
 * Highlight the sentence containing the given word index.
 * Word spans live inside sentence spans, so the sentence is found via closest().
 */
function _highlightSentenceAtWord(wordIndex) {
  const wordSpan = _wordSpans[wordIndex];
  const sentenceEl = wordSpan ? wordSpan.closest(".tts-sentence") : null;
  if (!sentenceEl || sentenceEl === _currentSentenceEl) return;

  if (_currentSentenceEl) {
    _currentSentenceEl.classList.remove("tts-sentence-highlight");
  }
  _currentSentenceEl = sentenceEl;
  sentenceEl.classList.add("tts-sentence-highlight");
  sentenceEl.scrollIntoView({ behavior: "smooth", block: "center" });
}

/**
 * Start timeupdate-based word tracking for a given segment index.
 * Uses actual audio duration for precise sync.
 */
function _startSegmentTracking(segIndex) {
  if (_trackRAF) cancelAnimationFrame(_trackRAF);

  const range = _segmentWordMap[segIndex];
  if (!range || range.startWord >= range.endWord) {
    console.warn("[TTS] No range for segment", segIndex, range);
    return;
  }

  const totalSegWords = range.endWord - range.startWord;
  _dimSegmentWords(segIndex);
  _highlightSentenceAtWord(range.startWord);

  // Estimate speech rate: ~150 WPM at 1x, scaled by playback rate
  const rate =
    parseFloat(document.getElementById("speed-selector")?.value || 1.0) ||
    1.0;
  const wordsPerSec = (150 * rate) / 60;
  const startTime = performance.now();

  function tick() {
    if (!audioElement || !_isHighlighting) return;

    let progress;
    if (audioElement.duration && isFinite(audioElement.duration)) {
      progress = Math.min(
        audioElement.currentTime / audioElement.duration,
        1,
      );
    } else {
      const elapsedSec = (performance.now() - startTime) / 1000;
      const estDuration = totalSegWords / wordsPerSec;
      progress = Math.min(elapsedSec / estDuration, 1);
    }

    const wordOffset = Math.min(
      Math.floor(progress * totalSegWords),
      totalSegWords - 1,
    );
    _highlightSentenceAtWord(range.startWord + wordOffset);

    if (segIndex < _segmentWordMap.length - 1 || progress < 0.99) {
      _trackRAF = requestAnimationFrame(tick);
    }
  }

  _trackRAF = requestAnimationFrame(tick);
}

/**
 * Dim words from previous segments, keep current segment normal.
 */
function _dimSegmentWords(currentSegIndex) {
  for (let i = 0; i < _segmentWordMap.length; i++) {
    const range = _segmentWordMap[i];
    for (let w = range.startWord; w < range.endWord; w++) {
      if (w < _wordSpans.length) {
        if (i < currentSegIndex) {
          _wordSpans[w].classList.add("tts-word-spoken");
          _wordSpans[w].classList.remove("tts-word-highlight");
        } else {
          _wordSpans[w].classList.remove("tts-word-spoken");
        }
      }
    }
  }
}

function highlightWord(index) {
  if (index < 0 || index >= _wordSpans.length) return;
  _highlightSentenceAtWord(index);
}

function clearHighlights() {
  const chapterText = document.getElementById("ic-chapter-text");
  if (!chapterText) return;
  chapterText
    .querySelectorAll(".tts-word-highlight, .tts-word-spoken")
    .forEach((el) => {
      el.classList.remove("tts-word-highlight", "tts-word-spoken");
    });
  chapterText.querySelectorAll(".tts-sentence-highlight").forEach((el) => {
    el.classList.remove("tts-sentence-highlight");
  });
  _wordSpans = [];
  _sentenceSpans = [];
  _currentSentenceEl = null;
  _isHighlighting = false;
  _segmentWordMap = [];
  if (_trackRAF) cancelAnimationFrame(_trackRAF);
  _trackRAF = null;
}

/**
 * Start word tracking for browser TTS.
 */
function startBrowserWordTracking(utterance) {
  segmentSentencesAndWords();
  const text = utterance.text;

  utterance.onboundary = (event) => {
    if (event.name === "word") {
      const textUpTo = text.substring(0, event.charIndex);
      const wordIndex = textUpTo.split(/\s+/).length - 1;
      if (wordIndex >= 0) highlightWord(wordIndex);
    }
  };
  utterance.onend = () => clearHighlights();
}

/**
 * Fetch a single audio chunk from the server and return as Blob.
 */
async function _fetchAudioChunk(text, voice, rate, pitch) {
  const response = await fetch("/api/tts/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, voice, rate, pitch }),
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || "TTS chunk failed");
  }
  const reader = response.body.getReader();
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  if (chunks.length === 0) throw new Error("Empty audio response");
  return new Blob(chunks, { type: "audio/mpeg" });
}
