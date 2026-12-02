/**
 * Library page: initialization and event wiring.

Loaded last (like the reader's globals.js) so the `window.*` exports and
event listeners below resolve against fully-defined sibling modules.
 */


window.coverError = coverError;

/**
 * Initialize search with debouncing, clear button, and filter chips
 */
function initializeSearch() {
  const searchInput = document.getElementById("search");
  const searchClear = document.getElementById("search-clear");
  const searchLoading = document.getElementById("search-loading");
  const searchFilters = document.getElementById("search-filters");
  const filterChips = document.querySelectorAll(".search-filter-chip");

  // Track search filter type
  let searchFilterType = "all";

  // Filter chip click handlers
  filterChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      filterChips.forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      searchFilterType = chip.dataset.filter;
      currentFilters.search_type = searchFilterType;

      // Trigger search with new filter
      if (searchInput.value.trim()) {
        currentPage = 1;
        loadBooks();
      }
    });
  });

  // Clear button handler
  searchClear.addEventListener("click", () => {
    searchInput.value = "";
    delete currentFilters.search;
    delete currentFilters.search_type;
    searchFilters.style.display = "none";
    searchClear.style.display = "none";
    searchInput.focus();
    currentPage = 1;
    loadBooks();
  });

  let timeout;

  searchInput.addEventListener("input", (e) => {
    clearTimeout(timeout);

    const searchTerm = e.target.value.trim();

    // Show/hide clear button
    searchClear.style.display = searchTerm ? "flex" : "none";

    // Show/hide filter chips
    searchFilters.style.display = searchTerm ? "flex" : "none";

    // Show loading indicator after short delay
    timeout = setTimeout(() => {
      if (searchTerm) {
        searchLoading.style.display = "block";
        currentFilters.search = searchTerm;
        currentFilters.search_type = searchFilterType;
      } else {
        searchLoading.style.display = "none";
        delete currentFilters.search;
        delete currentFilters.search_type;
      }
      currentPage = 1;
      loadBooks().finally(() => {
        searchLoading.style.display = "none";
      });
    }, 300);
  });

  // Handle escape key to clear search
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && searchInput.value) {
      searchClear.click();
    }
  });
}

/**
 * Initialize format filter
 */
function initializeFormatFilter() {
  const formatSelect = document.getElementById("format-filter");

  // Add null check to prevent crash if element does not exist
  if (!formatSelect) return;
  formatSelect.addEventListener("change", (e) => {
    const format = e.target.value;
    if (format) {
      currentFilters.format_filter = format;
    } else {
      delete currentFilters.format_filter;
    }
    currentPage = 1;
    loadBooks();
  });
}

/**
 * Escape HTML to prevent XSS
 */
/**
 * Close modals on overlay click
 */
function initializeModalClose() {
  document.querySelectorAll(".modal-overlay").forEach((overlay) => {
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) {
        overlay.classList.add("hidden");
      }
    });
  });
}

// ============================================
// KEYBOARD SHORTCUTS (Icecream-style)
// ============================================

document.addEventListener("keydown", (e) => {
  // Don't trigger if typing in input fields
  if (
    e.target.tagName === "INPUT" ||
    e.target.tagName === "TEXTAREA" ||
    e.target.tagName === "SELECT"
  ) {
    return;
  }

  // Ctrl/Cmd + F or bare "/": Focus search
  if (((e.ctrlKey || e.metaKey) && e.key === "f") || e.key === "/") {
    e.preventDefault();
    const s = document.getElementById("search");
    if (s) {
      s.focus();
      s.select();
    }
    return;
  }

  // Ctrl/Cmd + B: Toggle sidebar
  if ((e.ctrlKey || e.metaKey) && e.key === "b") {
    e.preventDefault();
    toggleSidebar();
  }

  // Escape: Close modals
  if (e.key === "Escape") {
    document.querySelectorAll(".modal-overlay").forEach((modal) => {
      modal.classList.add("hidden");
    });
  }

  // Ctrl/Cmd + N: Add new book
  if ((e.ctrlKey || e.metaKey) && e.key === "n") {
    e.preventDefault();
    openAddBookModal();
  }
});

document.addEventListener("DOMContentLoaded", () => {
  initializeFiltersFromURL();
  initializeCalibreDeepLinkNotice();
  initializeSearch();
  initializeFormatFilter();
  initializeFileInput();
  initializeDragDrop();
  initializeModalClose();
  initializeSidebarState();
  initializeRippleEffects();
  initializeLazyLoading();
  initializeSort();
  initializeGridDelegation();
  loadBooks();
  loadContinueReading();
  loadCategories();
  loadDirectories();
  loadFormats();
  loadSeries();
  initHiddenBooks();

  // Infinite scroll
  const scrollContainer = document.querySelector(".book-grid-container");
  if (scrollContainer) {
    let scrollTimer = null;
    scrollContainer.addEventListener("scroll", () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        const { scrollTop, scrollHeight, clientHeight } = scrollContainer;
        if (scrollHeight - scrollTop - clientHeight < 400) {
          loadMoreBooks();
        }
      }, 150);
    });
  }
});

// Make toggleSection global
window.toggleSection = toggleSection;
