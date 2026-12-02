"use strict";

/**
 * Audiobooks page: HTMLAudioElement lifecycle, seek/chapter controls, and
 * server-side progress persistence.
 *
 * The audio source is `/api/audiobooks/{id}/stream`, a Range-capable endpoint,
 * so the browser can seek without downloading the whole file.
 */

const AB_PLAY_PATH = '<path d="M8 5v14l11-7z"/>';
const AB_PAUSE_PATH = '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>';

function abAudio() {
    return Audiobooks.audio;
}

/** Start (or toggle) playback for an audiobook id. */
async function playAudiobook(id) {
    const current = Audiobooks.current;
    const audio = abAudio();
    if (current && current.id === id && audio) {
        if (audio.paused) {
            await audio.play().catch((error) => abError(`Could not resume: ${error.message}`));
        } else {
            audio.pause();
        }
        return;
    }

    abShowLoading("Opening audiobook...");
    try {
        const detail = await apiGet(`/api/audiobooks/${id}`);
        if (detail.drm_protected) {
            abNotify(
                "This AAX/AAXC file is DRM-protected. eLibrary Manager does not remove DRM, " +
                    "so it cannot be played here — import a DRM-free M4B/M4A copy instead.",
                "error",
            );
            return;
        }
        if (Audiobooks.audio && Audiobooks.current) {
            saveProgressNow();
            clearTimeout(Audiobooks.saveTimer);
        }
        _teardownAudio();
        Audiobooks.current = detail;
        Audiobooks.chapters = detail.chapters || [];

        const newAudio = new Audio(`/api/audiobooks/${id}/stream`);
        newAudio.preload = "metadata";
        newAudio.volume = Math.min(1, Math.max(0, Audiobooks.volume / 100));
        newAudio.playbackRate = Audiobooks.rate;
        Audiobooks.audio = newAudio;

        const resumeAt = Number(detail.last_position_seconds) || 0;
        Audiobooks.pendingSeek = detail.progress >= 99.5 ? 0 : resumeAt;

        newAudio.addEventListener("loadedmetadata", () => {
            if (Audiobooks.pendingSeek > 0) {
                newAudio.currentTime = Math.min(Audiobooks.pendingSeek, newAudio.duration || Infinity);
                Audiobooks.pendingSeek = 0;
            }
            updatePlayerUI();
        });
        newAudio.addEventListener("timeupdate", onPlaybackTimeUpdate);
        newAudio.addEventListener("durationchange", updatePlayerUI);
        newAudio.addEventListener("play", () => {
            Audiobooks.playing = true;
            updatePlayerUI();
        });
        newAudio.addEventListener("pause", () => {
            Audiobooks.playing = false;
            updatePlayerUI();
        });
        newAudio.addEventListener("ended", () => {
            Audiobooks.playing = false;
            Audiobooks.current.progress = 100;
            updatePlayerUI();
            saveProgressNow();
        });
        newAudio.addEventListener("error", () => {
            abError("Playback failed. The file may be missing, corrupt, or DRM-protected.");
        });

        showPlayer();
        updatePlayerUI();
        await newAudio.play();
        bindAudiobookMediaSession();
    } catch (error) {
        console.error("Failed to open audiobook:", error);
        abError(error.message || "Failed to open audiobook");
    } finally {
        abHideLoading();
    }
}

function _teardownAudio() {
    const audio = abAudio();
    if (audio) {
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
    }
    Audiobooks.audio = null;
    Audiobooks.playing = false;
}

function onPlaybackTimeUpdate() {
    updatePlayerUI();
    scheduleProgressSave();
}

/** Reflect the audio element state in the player dock. */
function updatePlayerUI() {
    const audio = abAudio();
    const current = Audiobooks.current;
    if (!audio || !current) return;

    const duration = Number(audio.duration) || Number(current.duration_seconds) || 0;
    const position = Number(audio.currentTime) || 0;
    const chapterIndex = abCurrentChapterIndex();
    const chapter = Audiobooks.chapters[chapterIndex];

    _setText("abp-title", current.title || "Untitled");
    _setText(
        "abp-sub",
        [current.author, current.narrator ? `Narrated by ${current.narrator}` : ""]
            .filter(Boolean)
            .join(" · "),
    );
    _setText(
        "abp-chapter",
        chapter ? `${chapterIndex + 1}/${Audiobooks.chapters.length} · ${chapter.title}` : "",
    );

    const cover = document.getElementById("abp-cover");
    const coverWrap = document.getElementById("abp-cover-wrap");
    if (cover && coverWrap) {
        const url = abCoverUrl(current);
        if (url) {
            cover.src = url;
            cover.style.display = "";
            coverWrap.classList.remove("ab-cover-fallback");
        } else {
            cover.removeAttribute("src");
            cover.style.display = "none";
            coverWrap.classList.add("ab-cover-fallback");
        }
    }

    const seek = document.getElementById("abp-seek");
    if (seek) {
        seek.max = String(duration || 0);
        if (document.activeElement !== seek) {
            seek.value = String(Math.min(position, duration || position));
        }
    }
    _setText("abp-current", formatClock(position));
    _setText("abp-duration", formatClock(duration));

    const icon = document.getElementById("abp-play-icon");
    if (icon) icon.innerHTML = Audiobooks.playing ? AB_PAUSE_PATH : AB_PLAY_PATH;
    const playButton = document.getElementById("abp-play");
    if (playButton) playButton.setAttribute("aria-label", Audiobooks.playing ? "Pause" : "Play");

    const rate = document.getElementById("abp-rate");
    if (rate) rate.value = String(Audiobooks.rate);
    const volume = document.getElementById("abp-volume");
    if (volume && document.activeElement !== volume) volume.value = String(Audiobooks.volume);

    renderChapterActive(abCurrentChapterIndex());
    updateMediaSessionPosition(duration, position, audio.playbackRate);
}

function _setText(id, text) {
    const element = document.getElementById(id);
    if (element) element.textContent = text;
}

function showPlayer() {
    const player = document.getElementById("ab-player");
    if (player) player.classList.remove("hidden");
    document.body.classList.add("ab-player-open");
}

function togglePlay() {
    const audio = abAudio();
    if (!audio) return;
    if (audio.paused) {
        audio.play().catch((error) => abError(`Playback failed: ${error.message}`));
    } else {
        audio.pause();
    }
}

function seekTo(seconds) {
    const audio = abAudio();
    if (!audio) return;
    const duration = Number(audio.duration) || 0;
    const target = Math.min(Math.max(Number(seconds) || 0, 0), duration || Number(seconds) || 0);
    audio.currentTime = target;
    updatePlayerUI();
    scheduleProgressSave();
}

function skipBy(delta) {
    const audio = abAudio();
    if (!audio) return;
    seekTo((Number(audio.currentTime) || 0) + Number(delta || 0));
}

function setRate(value) {
    const rate = Math.min(3, Math.max(0.5, parseFloat(value) || 1));
    Audiobooks.rate = rate;
    const audio = abAudio();
    if (audio) audio.playbackRate = rate;
    storageSetRaw("dawnstar_ab_rate", String(rate));
    updatePlayerUI();
}

function setVolume(value) {
    const volume = Math.min(100, Math.max(0, parseInt(value, 10) || 0));
    Audiobooks.volume = volume;
    const audio = abAudio();
    if (audio) audio.volume = volume / 100;
    storageSetRaw("dawnstar_ab_volume", String(volume));
}

function prevChapter() {
    const audio = abAudio();
    if (!audio || !Audiobooks.chapters.length) return;
    const index = abCurrentChapterIndex();
    const chapter = Audiobooks.chapters[index];
    const elapsed = (Number(audio.currentTime) || 0) - (chapter.start_seconds || 0);
    if (elapsed > 3 || index === 0) {
        seekTo(chapter.start_seconds || 0);
    } else {
        seekTo(Audiobooks.chapters[index - 1].start_seconds || 0);
    }
}

function nextChapter() {
    const audio = abAudio();
    if (!audio || !Audiobooks.chapters.length) return;
    const index = abCurrentChapterIndex();
    if (index + 1 < Audiobooks.chapters.length) {
        seekTo(Audiobooks.chapters[index + 1].start_seconds || 0);
    }
}

function jumpToChapter(index) {
    const chapter = Audiobooks.chapters[index];
    if (chapter) seekTo(chapter.start_seconds || 0);
}

function toggleChapterPanel() {
    const panel = document.getElementById("abp-chapters");
    if (!panel) return;
    panel.classList.toggle("hidden");
    if (!panel.classList.contains("hidden")) renderChapterList();
}

function renderChapterList() {
    const panel = document.getElementById("abp-chapters");
    if (!panel) return;
    if (!Audiobooks.chapters.length) {
        panel.innerHTML = '<div class="ab-chapter-empty">No chapter markers</div>';
        return;
    }
    panel.innerHTML = Audiobooks.chapters.map((chapter, index) => `
        <button class="ab-chapter-item" data-chapter="${index}" onclick="jumpToChapter(${index})">
            <span class="ab-chapter-index">${index + 1}</span>
            <span class="ab-chapter-title">${escapeHtml(chapter.title || `Chapter ${index + 1}`)}</span>
            <span class="ab-chapter-time">${formatClock(chapter.start_seconds)}</span>
        </button>`).join("");
}

function renderChapterActive(index) {
    const panel = document.getElementById("abp-chapters");
    if (!panel || panel.classList.contains("hidden")) return;
    panel.querySelectorAll(".ab-chapter-item").forEach((button) => {
        button.classList.toggle("active", Number(button.dataset.chapter) === index);
    });
}

function closePlayer() {
    if (abAudio()) saveProgressNow();
    _teardownAudio();
    Audiobooks.current = null;
    Audiobooks.chapters = [];
    const player = document.getElementById("ab-player");
    if (player) player.classList.add("hidden");
    document.body.classList.remove("ab-player-open");
}

/* ------------------------------------------------------------------ */
/* Progress persistence                                                */
/* ------------------------------------------------------------------ */

function scheduleProgressSave() {
    clearTimeout(Audiobooks.saveTimer);
    Audiobooks.saveTimer = setTimeout(saveProgressNow, Audiobooks.saveDelay);
}

function saveProgressNow() {
    const audio = abAudio();
    const current = Audiobooks.current;
    if (!audio || !current) return;

    const duration = Number(audio.duration) || Number(current.duration_seconds) || 0;
    const position = Number(audio.currentTime) || 0;
    const progress = duration > 0 ? Math.min(100, (position / duration) * 100) : 0;
    const payload = {
        position_seconds: position,
        duration_seconds: duration,
        progress,
    };

    current.last_position_seconds = position;
    current.progress = progress;

    const url = `/api/audiobooks/${current.id}/progress`;
    if (typeof apiBeacon === "function" && apiBeacon(url, payload)) return;
    apiPost(url, payload).catch((error) => {
        console.warn("Failed to save audiobook progress:", error);
    });
}

/* ------------------------------------------------------------------ */
/* OS media controls                                                   */
/* ------------------------------------------------------------------ */

function bindAudiobookMediaSession() {
    if (!("mediaSession" in navigator) || !Audiobooks.current) return;
    if (typeof MediaMetadata !== "undefined") {
        navigator.mediaSession.metadata = new MediaMetadata({
            title: Audiobooks.current.title || "Audiobook",
            artist: Audiobooks.current.author || "eLibrary Manager",
            album: Audiobooks.current.series || "Audiobook",
        });
    }
    const handlers = {
        play: () => togglePlay(),
        pause: () => { if (abAudio() && !abAudio().paused) abAudio().pause(); },
        stop: () => closePlayer(),
        seekbackward: (details) => skipBy(-(details.seekOffset || 15)),
        seekforward: (details) => skipBy(details.seekOffset || 15),
        seekto: (details) => {
            if (details.seekTime != null) seekTo(details.seekTime);
        },
        nexttrack: () => nextChapter(),
        previoustrack: () => prevChapter(),
    };
    Object.entries(handlers).forEach(([action, handler]) => {
        try {
            navigator.mediaSession.setActionHandler(action, handler);
        } catch {
            // Some actions are unsupported in older browsers.
        }
    });
}

function updateMediaSessionPosition(duration, position, rate) {
    if (!("mediaSession" in navigator)) return;
    if (typeof navigator.mediaSession.setPositionState !== "function") return;
    if (!duration || !Number.isFinite(duration) || duration <= 0) return;
    try {
        navigator.mediaSession.setPositionState({
            duration,
            position: Math.min(Math.max(position, 0), duration),
            playbackRate: rate || 1,
        });
    } catch {
        // Ignore invalid position states while metadata is still loading.
    }
}
