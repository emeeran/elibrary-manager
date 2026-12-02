/**
 * Library page: book list loading, pagination, and sidebar counts.
 */


/**
 * "Continue Reading" shelf: shows up to 6 in-progress books, sorted by
 * last-read date. Only populated on the default (unfiltered "All") view so
 * it doesn't clutter search/filter results.
 */
async function loadContinueReading() {
  const section = document.getElementById("continue-reading");
  const grid = document.getElementById("continue-reading-grid");
  if (!section || !grid) return;

  // Hide the shelf whenever the user applies filters/search.
  const hasFilters = Object.keys(currentFilters).length > 0;
  if (hasFilters) {
    section.hidden = true;
    return;
  }

  try {
    const params = new URLSearchParams({
      page: 1,
      page_size: 6,
      reading_only: true,
      sort_by: "last_read",
      sort_order: "desc",
    });
    const data = await apiGet(`/api/books?${params}`);
    if (!data.books.length) {
      section.hidden = true;
      return;
    }

    grid.className = "book-grid";
    grid.innerHTML = data.books
      .map((book) => {
        const safeTitle = escapeHtml(book.title);
        const safeAuthor = escapeHtml(book.author || "Unknown Author");
        return `
            <div class="book-card-wrapper" role="listitem">
                <div class="book-card" data-book-id="${book.id}" tabindex="0" role="button" aria-label="Read ${safeTitle} by ${safeAuthor}">
                    <div class="book-card-cover">
                        ${
                          book.cover_path
                            ? `<img src="/covers/${encodeURIComponent(book.cover_path.split("/").pop())}" alt="${safeTitle}" loading="lazy" class="lazy-image" data-title="${safeTitle}" data-author="${safeAuthor}" onload="this.classList.add('loaded')" onerror="coverError(this)">`
                            : generatedCover(book.title, book.author)
                        }
                        <div class="book-card-progress"><div class="book-card-progress-fill" style="width:${book.progress || 0}%"></div></div>
                    </div>
                    <div class="book-card-info">
                        <div class="book-card-title">${safeTitle}</div>
                        <div class="book-card-author">${safeAuthor}</div>
                    </div>
                </div>
            </div>`;
      })
      .join("");
    section.hidden = false;
  } catch (e) {
    section.hidden = true;
    showNotification("Could not load Continue Reading shelf", "error");
  }
}

/**
 * Load books from API
 */
async function loadBooks(append = false) {
  // Initial page load (empty grid) -> full loading overlay. Subsequent
  // filter/sort/page changes -> slim top progress bar so the grid stays
  // visible and the change feels smooth instead of flashing a blank spinner.
  const grid = document.getElementById("book-grid");
  const isInitialLoad = !append && (!grid || !grid.children.length);
  if (isInitialLoad) {
    showLoading();
  } else if (!append) {
    showTopProgress();
  }

  // A fresh (non-append) query starts a new pagination sequence.
  if (!append) {
    nextCursor = null;
    currentPage = 1;
  }

  const params = new URLSearchParams({
    page: currentPage,
    page_size: pageSize,
    ...currentFilters,
  });
  // Append via keyset cursor when available (stable, fast deep pages).
  if (append && nextCursor) {
    params.set("cursor", nextCursor);
  }

  try {
    // Reflect the active search/format filters in the URL so a refresh or a
    // shared link reproduces the view (single choke point: every filter path
    // funnels through loadBooks).
    if (!append) syncFiltersToURL();

    const data = await apiGet(`/api/books?${params}`);

    totalBooks = data.total;
    contentSnippets = data.content_snippets || null;
    nextCursor = data.next_cursor || null;
    loadedCount = append ? loadedCount + data.books.length : data.books.length;
    renderBooks(data.books, append);
    updateResultCount();
    // Fetch sidebar counts independently for better performance
    loadSidebarCounts();
    // The Continue Reading shelf only appears on the default view —
    // refresh/hide it whenever the grid reloads.
    if (!append) loadContinueReading();
    hideLoading();
    hideTopProgress();
  } catch (error) {
    console.error("Failed to load books:", error);
    showError("Failed to load books. Please try again.");
    hideLoading();
    hideTopProgress();
  }
}

/**
 * Load next page for infinite scroll
 */
async function loadMoreBooks() {
  if (isLoadingMore) return;
  // No more pages: no cursor and page-based load caught up.
  if (!nextCursor && currentPage * pageSize >= totalBooks) return;

  isLoadingMore = true;
  // Prefer the keyset cursor; fall back to incrementing the page.
  if (!nextCursor) {
    currentPage++;
  }
  await loadBooks(true);
  isLoadingMore = false;
}

/**
 * Show "N books" / "X of N books" next to the toolbar while a search or filter
 * narrows the grid. Hidden for the unfiltered view (the sidebar counts already
 * cover it) and for the series view.
 */
function updateResultCount() {
  const el = document.getElementById("result-count");
  if (!el) return;

  const narrowed = Object.keys(currentFilters).some(
    (k) => k !== "sort_by" && k !== "sort_order",
  );
  if (!narrowed || currentView === "series" || !totalBooks) {
    el.hidden = true;
    return;
  }
  el.textContent =
    loadedCount < totalBooks
      ? `${loadedCount} of ${totalBooks} books`
      : `${totalBooks} ${totalBooks === 1 ? "book" : "books"}`;
  el.hidden = false;
}

/** Write the current search/format filters back to the URL (no history entry). */
function syncFiltersToURL() {
  const params = new URLSearchParams(window.location.search);
  params.delete("search");
  params.delete("format");
  if (currentFilters.search) params.set("search", currentFilters.search);
  if (currentFilters.format_filter) {
    params.set("format", currentFilters.format_filter);
  }
  const qs = params.toString();
  window.history.replaceState(
    {},
    document.title,
    qs ? `${window.location.pathname}?${qs}` : window.location.pathname,
  );
}

/**
 * Fetch sidebar counts from dedicated endpoint (decoupled from book list).
 * Throttled to avoid hammering the API — refreshes at most every 5 seconds.
 */
let _sidebarCountsTs = 0;

async function loadSidebarCounts() {
  const now = Date.now();
  if (now - _sidebarCountsTs < 5000) return;
  _sidebarCountsTs = now;
  try {
    updateCounts(await apiGet("/api/stats/sidebar"));
  } catch {
    /* non-critical */
  }
}

/**
 * Update sidebar counts
 */
function updateCounts(counts) {
  if (counts) {
    document.getElementById("count-all").textContent = counts.all || 0;
    document.getElementById("count-recent").textContent = counts.recent || 0;
    document.getElementById("count-favorites").textContent =
      counts.favorites || 0;
    document.getElementById("count-reading").textContent = counts.reading || 0;
    const toReadCount = document.getElementById("count-to-read");
    if (toReadCount) toReadCount.textContent = counts.to_read || 0;
    document.getElementById("count-deleted").textContent = counts.deleted || 0;
    const hiddenCount = document.getElementById("count-hidden");
    if (hiddenCount) hiddenCount.textContent = counts?.hidden || 0;
  }
}
