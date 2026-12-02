"use strict";

/**
 * Audiobooks page: grid rendering and card interactions.
 */

const AB_PLAY_ICON = `
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M8 5v14l11-7z"/>
    </svg>`;

/** Render one cover block (image or placeholder). */
function abCoverMarkup(item, extraClass = "") {
    const url = abCoverUrl(item);
    if (!url) {
        return `<div class="ab-cover ab-cover-fallback ${extraClass}"><span class="ab-cover-note">♪</span></div>`;
    }
    return `
        <div class="ab-cover ${extraClass}">
            <img src="${escapeAttr(url)}" alt="" loading="lazy"
                onerror="this.style.display='none';this.parentElement.classList.add('ab-cover-fallback')">
            <span class="ab-cover-note">♪</span>
        </div>`;
}

/** Render the audiobook grid. */
function renderAudiobookGrid(items) {
    const grid = document.getElementById("audiobook-grid");
    const empty = document.getElementById("ab-empty");
    if (!grid) return;

    if (!items.length) {
        grid.innerHTML = "";
        if (empty) empty.classList.remove("hidden");
        return;
    }
    if (empty) empty.classList.add("hidden");

    grid.innerHTML = items.map((item) => {
        const title = escapeHtml(item.title || "Untitled");
        const author = escapeHtml(item.author || "");
        const narrator = escapeHtml(item.narrator || "");
        const format = escapeHtml(item.format || "");
        const progress = Math.min(100, Math.max(0, Number(item.progress) || 0));
        const metaParts = [];
        if (narrator) metaParts.push(`Narrated by ${narrator}`);
        metaParts.push(formatDuration(item.duration_seconds));
        const favoriteClass = item.is_favorite ? " active" : "";
        const drm = item.drm_protected
            ? '<span class="ab-card-drm" title="DRM-protected: metadata only">DRM</span>'
            : "";

        return `
            <article class="ab-card" data-id="${item.id}" role="listitem" tabindex="0"
                aria-label="${title}${author ? ` by ${author}` : ""}">
                <div class="ab-card-cover-wrap">
                    ${abCoverMarkup(item, "ab-card-cover")}
                    <span class="ab-card-play" aria-hidden="true">${AB_PLAY_ICON}</span>
                    <span class="ab-card-format">${format}</span>
                    ${drm}
                </div>
                <div class="ab-card-body">
                    <div class="ab-card-title" title="${title}">${title}</div>
                    <div class="ab-card-author">${author || "Unknown author"}</div>
                    <div class="ab-card-meta">${metaParts.join(" · ")}</div>
                    <div class="ab-card-progress" role="progressbar" aria-valuenow="${Math.round(progress)}"
                        aria-valuemin="0" aria-valuemax="100" title="${Math.round(progress)}% complete">
                        <div class="ab-card-progress-fill" style="width:${progress}%"></div>
                    </div>
                </div>
                <div class="ab-card-actions">
                    <button class="ab-card-action" data-action="edit" data-id="${item.id}"
                        title="Details" aria-label="Details">✎</button>
                    <button class="ab-card-action${favoriteClass}" data-action="favorite" data-id="${item.id}"
                        title="${item.is_favorite ? "Remove favorite" : "Add favorite"}"
                        aria-label="Toggle favorite">♥</button>
                </div>
            </article>`;
    }).join("");
}

/** Update the sidebar and header counts. */
function updateAudiobookCount(total) {
    const label = `${total} audiobook${total === 1 ? "" : "s"}`;
    const sidebar = document.getElementById("count-audiobooks");
    if (sidebar) sidebar.textContent = total;
    const header = document.getElementById("ab-count");
    if (header) header.textContent = label;
}

/** One delegated listener for play, details, and favorite actions. */
function initializeGridDelegation() {
    const grid = document.getElementById("audiobook-grid");
    if (!grid) return;

    grid.addEventListener("click", (event) => {
        const action = event.target.closest("[data-action]");
        if (action) {
            event.stopPropagation();
            const id = Number(action.dataset.id);
            if (action.dataset.action === "edit") openEditModal(id);
            if (action.dataset.action === "favorite") toggleFavorite(id);
            return;
        }
        const card = event.target.closest(".ab-card[data-id]");
        if (card) playAudiobook(Number(card.dataset.id));
    });

    grid.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        if (event.target.closest("[data-action]")) return;
        const card = event.target.closest(".ab-card[data-id]");
        if (card) {
            event.preventDefault();
            playAudiobook(Number(card.dataset.id));
        }
    });
}
