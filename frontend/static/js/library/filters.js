/**
 * Library page: category/format/series/rating filters, view mode,
sort order, and URL-driven filter state.
 */


/**
 * Clear all filters
 */
function clearFilters() {
  currentFilters = {};
  currentPage = 1;
  loadBooks();
}

/**
 * Filter by category (sidebar navigation)
 */
function filterByCategory(category, event) {
  // Update active state
  document
    .querySelectorAll(
      ".nav-item, .directory-header, .category-item, .nav-subitem",
    )
    .forEach((item) => item.classList.remove("active"));
  if (event && event.currentTarget) {
    event.currentTarget.classList.add("active");
  }

  // Clear filters and apply new
  currentFilters = {};

  switch (category) {
    case "all":
      break;
    case "recent":
      currentFilters.recent_only = true;
      break;
    case "favorites":
      currentFilters.favorite_only = true;
      break;
    case "to_read":
      currentFilters.reading_status = "to_read";
      break;
    case "reading":
      currentFilters.reading_only = true;
      break;
    case "deleted":
      currentFilters.deleted_only = true;
      break;
    case "hidden":
      // Per-book passwords: viewing the hidden list needs no password.
      // Unhiding a specific book is what requires that book's password.
      currentFilters.hidden_only = true;
      currentFilters.show_hidden = true;
      break;
  }

  currentPage = 1;
  loadBooks();
}

/**
 * Filter by format (submenu)
 */
function filterByFormat(format, event) {
  // Update active state
  document
    .querySelectorAll(
      ".nav-item, .directory-header, .category-item, .nav-subitem",
    )
    .forEach((item) => item.classList.remove("active"));
  if (event && event.currentTarget) {
    event.currentTarget.classList.add("active");
  }

  // Reset filters and apply format
  currentFilters = {};
  if (format !== "all") {
    currentFilters.format_filter = format;
  }

  currentPage = 1;
  loadBooks();
}

/**
 * Toggle format section expansion
 */
function toggleFormatSection() {
  const subitems = document.getElementById("format-subitems");
  const expandIcon = document.getElementById("format-expand-icon");

  subitems.classList.toggle("hidden");
  expandIcon.classList.toggle("expanded");
}

/**
 * Refine facet section (series + rating, spec 012).
 */
function toggleRefineSection() {
  const subitems = document.getElementById("refine-subitems");
  const expandIcon = document.getElementById("refine-expand-icon");
  subitems.classList.toggle("hidden");
  if (expandIcon) expandIcon.classList.toggle("expanded");
}

async function loadSeries() {
  try {
    const series = await apiGet("/api/books/series");
    const select = document.getElementById("series-filter");
    if (!select) return;
    const current = currentFilters.series || "";
    select.innerHTML =
      '<option value="">All series</option>' +
      series
        .map(
          (s) =>
            `<option value="${escapeHtml(s.name)}">${escapeHtml(s.name)} (${s.count})</option>`,
        )
        .join("");
    select.value = current;
  } catch (e) {
    console.error("Failed to load series:", e);
    showNotification("Could not load series list", "error");
  }
}

function applySeriesFilter(value) {
  if (value) {
    currentFilters.series = value;
  } else {
    delete currentFilters.series;
  }
  currentPage = 1;
  loadBooks();
}

function applyRatingFilter(value) {
  if (value) {
    currentFilters.rating_min = value;
  } else {
    delete currentFilters.rating_min;
  }
  currentPage = 1;
  loadBooks();
}

/**
 * Load formats from API
 */
async function loadFormats() {
  try {
    _formats = await apiGet("/api/library/formats");
    renderFormatSidebar();
  } catch (e) {
    console.error("Failed to load formats:", e);
    showNotification("Could not load format list", "error");
  }
}

/**
 * Render format items in sidebar
 */
function renderFormatSidebar() {
  const list = document.getElementById("format-list");
  if (!list) return;

  let html = `<div class="nav-subitem" onclick="filterByFormat('all', event)">All Formats</div>`;
  html += _formats
    .map(
      (f) => `
        <div class="nav-subitem" onclick="filterByFormat('${f.format}', event)">
            <span>${f.format}</span>
            <span class="nav-item-count">${f.book_count}</span>
        </div>
    `,
    )
    .join("");
  list.innerHTML = html;
}

/**
 * Set view mode (grid/table)
 */
function setView(view) {
  currentView = view;

  // Update button states
  document
    .getElementById("view-grid")
    .classList.toggle("active", view === "grid");
  document
    .getElementById("view-table")
    .classList.toggle("active", view === "table");
  document
    .getElementById("view-series")
    .classList.toggle("active", view === "series");

  if (view === "series") {
    loadSeriesView();
  } else {
    loadBooks();
  }
}

/**
 * Initialize filters from URL params
 */
function initializeFiltersFromURL() {
  const urlParams = new URLSearchParams(window.location.search);

  if (urlParams.has("favorites")) {
    currentFilters.favorite_only = true;
  }

  if (urlParams.has("to_read")) {
    currentFilters.reading_status = "to_read";
  }

  if (urlParams.has("recent")) {
    currentFilters.recent_only = true;
  }

  if (urlParams.has("search")) {
    currentFilters.search = urlParams.get("search");
    document.getElementById("search").value = urlParams.get("search");
  }

  if (urlParams.has("format")) {
    currentFilters.format_filter = urlParams.get("format");
    // The format facet lives in the sidebar list (no #format-filter select on
    // this page) — guard so a ?format= deep link can't abort initialization.
    const formatSelect = document.getElementById("format-filter");
    if (formatSelect) formatSelect.value = urlParams.get("format");
  }
}

/**
 * Sort functions
 */
function changeSortOrder(value) {
  const [sortBy, sortOrder] = value.split(":");
  currentFilters.sort_by = sortBy;
  currentFilters.sort_order = sortOrder;
  localStorage.setItem("library-sort", value);
  currentPage = 1;
  loadBooks();
}

function initializeSort() {
  const saved = localStorage.getItem("library-sort") || "added_date:desc";
  const sel = document.getElementById("sort-select");
  if (sel) {
    sel.value = saved;
    const [sortBy, sortOrder] = saved.split(":");
    currentFilters.sort_by = sortBy;
    currentFilters.sort_order = sortOrder;
  }
}

let _formats = [];
