/**
 * Library page: grid/table rendering, skeletons, keyboard navigation,
lazy loading, ripple effects, and the delegated grid click handling.
 */


/**
 * Render a content-search snippet safely (spec 012).
 *
 * The FTS5 ``snippet()`` wraps matches in ``<mark>…</mark>``. Book content is
 * untrusted, so the whole string is escaped first (neutralizing any tags in the
 * content) and ONLY the literal ``&lt;mark&gt;`` / ``&lt;/mark&gt;`` sequences
 * produced by the snippet delimiters are restored to real tags. A book whose
 * content literally contained ``<mark>`` would at worst render an empty mark
 * element — never executable markup.
 */
function renderSnippet(raw) {
  return escapeHtml(raw)
    .replace(/&lt;mark&gt;/g, "<mark>")
    .replace(/&lt;&#x2F;mark&gt;/g, "</mark>")
    .replace(/&lt;\/mark&gt;/g, "</mark>");
}

/**
 * Generate a colored placeholder cover for books without a cover image.
 * The hue is derived deterministically from the title+author so the same
 * book always gets the same color (stable across renders/reloads).
 * Returns an HTML string for a colored block with the title text on it.
 */
function generatedCover(title, author, compact = false) {
  const seed = String(title || "") + "|" + String(author || "");
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const hue = hash % 360;
  const bg = `linear-gradient(135deg, hsl(${hue}, 45%, 45%), hsl(${(hue + 40) % 360}, 45%, 35%))`;
  const safeTitle = escapeHtml((title || "Untitled").slice(0, 60));
  const cls = compact
    ? "book-card-cover-placeholder generated"
    : "book-card-cover-placeholder generated";
  return `<div class="${cls}" style="background:${bg};" aria-hidden="true">${safeTitle}</div>`;
}

/**
 * Cover image error handler. Replaces the broken image with a generated
 * colored cover. Reads the title/author from data-* attributes set at render
 * time, which sidesteps all the quoting hazards of embedding HTML inside an
 * inline onerror="..." attribute (that bug previously corrupted the card DOM
 * and broke the action buttons). Wired via onerror="coverError(this)".
 */
function coverError(img) {
  const title = img.getAttribute("data-title") || "Untitled";
  const author = img.getAttribute("data-author") || "";
  const parent = img.parentElement;
  if (parent) parent.innerHTML = generatedCover(title, author);
}

/**
 * Render books to the grid or table
 */
function renderBooks(books, append = false) {
  const grid = document.getElementById("book-grid");

  if (books.length === 0 && !append) {
    // Determine which empty state to show based on current filters
    let emptyStateTitle = "No books found";
    let emptyStateDescription =
      "Try adjusting your filters or add books to get started.";
    let emptyStateIcon = "📚";
    let showPrimaryButton = true;
    let showSecondaryButton = false;

    // Check if user has any filters applied
    const hasFilters = Object.keys(currentFilters).length > 0;
    const hasSearch = currentFilters.search;

    if (hasSearch) {
      emptyStateTitle = "No matching books";
      emptyStateDescription = `No books match "${escapeHtml(currentFilters.search)}". Try a different search term.`;
      emptyStateIcon = "🔍";
      showPrimaryButton = false;
      showSecondaryButton = true;
    } else if (hasFilters) {
      emptyStateTitle = "No books in this category";
      emptyStateDescription =
        "Try selecting a different category or add more books to your library.";
      emptyStateIcon = "📂";
      showPrimaryButton = false;
      showSecondaryButton = true;
    }

    grid.innerHTML = `
            <div class="empty-state ${currentView === "table" ? "" : "empty-state-library"}" style="${currentView === "table" ? "" : "grid-column: 1 / -1;"}">
                <div class="empty-state-icon">${emptyStateIcon}</div>
                <div class="empty-state-title">${emptyStateTitle}</div>
                <div class="empty-state-description">${emptyStateDescription}</div>
                <div class="empty-state-actions">
                    ${
                      showPrimaryButton
                        ? `
                        <button class="empty-state-btn empty-state-btn-primary" onclick="openAddBookModal()">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                                <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>
                            </svg>
                            Add Book
                        </button>
                        <button class="empty-state-btn empty-state-btn-secondary" onclick="openImportModal()">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                                <path d="M20 6h-8l-2-2H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm0 12H4V8h16v10z"/>
                            </svg>
                            Import Folder
                        </button>
                    `
                        : ""
                    }
                    ${
                      showSecondaryButton
                        ? `
                        <button class="empty-state-btn empty-state-btn-secondary" onclick="clearFilters()">
                            Clear Filters
                        </button>
                    `
                        : ""
                    }
                </div>
            </div>
        `;
    return;
  }

  if (currentView === "table") {
    renderTableView(books, append);
  } else {
    renderGridView(books, append);
  }
}

/**
 * Render books as grid
 */
function renderGridView(books, append = false) {
  const grid = document.getElementById("book-grid");
  grid.className = "book-grid";

  const html = books
    .map((book, idx) => {
      const yearInfo = book.publish_date
        ? book.publish_date.substring(0, 4)
        : "";
      const safeTitle = escapeHtml(book.title);
      const safeAuthor = escapeHtml(book.author || "Unknown Author");

      return `
        <div class="book-card-wrapper" role="listitem">
            <div class="book-card" data-book-id="${book.id}" tabindex="0" role="button" aria-label="Read ${safeTitle} by ${safeAuthor}">
                ${selectionMode ? `<div class="book-card-check"><input type="checkbox" data-book-id="${book.id}" data-idx="${idx}" ${_selectedIds.has(book.id) ? "checked" : ""} aria-label="Select ${safeTitle}"></div>` : ""}
                <div class="book-card-cover">
                    ${
                      book.cover_path
                        ? `<img src="/covers/${encodeURIComponent(book.cover_path.split("/").pop())}"
                       alt="${safeTitle}"
                       loading="lazy"
                       class="lazy-image"
                       data-title="${safeTitle}"
                       data-author="${safeAuthor}"
                       onload="this.classList.add('loaded')"
                       onerror="coverError(this)">`
                        : generatedCover(book.title, book.author)
                    }
                    <div class="book-card-progress">
                        <div class="book-card-progress-fill" style="width: ${book.progress || 0}%" data-progress="${Math.round(book.progress || 0)}%"></div>
                    </div>
                    ${book.is_favorite ? '<div class="book-card-favorite" aria-label="Favorite">★</div>' : ""}
                </div>
                <div class="book-card-info">
                    <div class="book-card-title" title="${safeTitle}">${safeTitle}</div>
                    <div class="book-card-author">${safeAuthor}</div>
                    <div class="book-card-rating" data-rating-group="${book.id}">
                        ${[1, 2, 3, 4, 5].map((i) => `<span class="star ${i <= (book.rating || 0) ? "filled" : ""}" data-value="${i}" data-book-id="${book.id}">&#9733;</span>`).join("")}
                    </div>
                    <div class="book-card-meta">
                        <span class="book-card-format">${book.format}</span>
                        ${book.total_pages ? `<span class="book-card-pages">${book.total_pages}p</span>` : ""}
                        ${yearInfo ? `<span class="book-card-year">${yearInfo}</span>` : ""}
                        ${book.word_count ? `<span class="book-card-time" title="Estimated time to read">${formatReadTime(book.word_count)}</span>` : ""}
                    </div>
                    ${book.categories && book.categories.length ? `<div class="book-card-categories"><span class="category-pill">${escapeHtml(book.categories[0])}</span>${book.categories.length > 1 ? `<span class="category-pill category-pill-more">+${book.categories.length - 1}</span>` : ""}</div>` : ""}
                    ${contentSnippets && contentSnippets[String(book.id)] ? `<div class="book-card-snippet" title="Open at this match" onclick="jumpToMatch(${book.id}, event)">${renderSnippet(contentSnippets[String(book.id)])}</div>` : ""}
                </div>
            </div>
            <div class="book-card-actions">
                ${currentFilters.deleted_only ? `<button class="book-card-action-btn" data-action="restore" data-book-id="${book.id}" title="Restore to library">${SVG_RESTORE}</button>` : ""}
                <button class="book-card-action-btn" data-action="details" data-book-id="${book.id}" title="Details">${SVG_INFO}</button>
                <button class="book-card-action-btn" data-action="edit" data-book-id="${book.id}" title="Edit">${SVG_EDIT}</button>
                <button class="book-card-action-btn" data-action="cover" data-book-id="${book.id}" title="Change Cover">${SVG_IMAGE}</button>
                <button class="book-card-action-btn" data-action="delete" data-book-id="${book.id}" title="Delete">${SVG_DELETE}</button>
                <button class="book-card-action-btn" data-action="category" data-book-id="${book.id}" title="Categories">${SVG_TAG}</button>
                ${book.calibre_id ? `<button class="book-card-action-btn" data-action="calibre-web" data-book-id="${book.id}" title="Open in Calibre-Web">${SVG_CALIBRE}</button>` : ""}
                <button class="book-card-action-btn" data-action="hide" data-book-id="${book.id}" title="Hide/Unhide">${SVG_LOCK}</button>
            </div>
        </div>
    `;
    })
    .join("");

  requestAnimationFrame(() => {
    if (append) {
      grid.insertAdjacentHTML("beforeend", html);
    } else {
      grid.innerHTML = html;
    }
    initializeKeyboardNavigation();
    // Force scrollbar recalculation after layout
    const container = document.querySelector(".book-grid-container");
    if (container) container.offsetHeight;
  });
}

/**
 * Render books as table
 */
function tableRowHtml(book, idx = -1) {
  return `
        <tr class="book-table-row" onclick="openBook(${book.id})" tabindex="0" role="button" aria-label="Read ${escapeHtml(book.title)} by ${escapeHtml(book.author || "Unknown Author")}">
            <td class="table-col-cover">
                ${selectionMode ? `<label class="book-card-check"><input type="checkbox" data-book-id="${book.id}" data-idx="${idx}" ${_selectedIds.has(book.id) ? "checked" : ""} aria-label="Select ${escapeHtml(book.title)}"></label>` : ""}
                <div class="table-cover">
                    ${
                      book.cover_path
                        ? `<img src="/covers/${encodeURIComponent(book.cover_path.split("/").pop())}" alt="${escapeHtml(book.title)}" data-title="${escapeHtml(book.title)}" data-author="${escapeHtml(book.author || "")}" onerror="coverError(this)">`
                        : generatedCover(book.title, book.author, true)
                    }
                    ${book.is_favorite ? '<span class="table-favorite">★</span>' : ""}
                </div>
            </td>
            <td class="table-col-title">
                <div class="table-title" title="${escapeHtml(book.title)}">${escapeHtml(book.title)}</div>
            </td>
            <td class="table-col-author">
                <div class="table-author" title="${escapeHtml(book.author || "Unknown")}">${escapeHtml(book.author || "Unknown Author")}</div>
            </td>
            <td class="table-col-format">
                <span class="table-format">${book.format}</span>
            </td>
            <td class="table-col-progress">
                <div class="table-progress-bar">
                    <div class="table-progress-fill" style="width: ${book.progress || 0}%"></div>
                </div>
                <span class="table-progress-text">${Math.round(book.progress || 0)}%</span>
            </td>
            <td class="table-col-pages">
                <span class="table-pages">${book.total_pages ? `${book.current_page || 1} / ${book.total_pages}` : "-"}</span>
            </td>
            <td class="table-col-actions">
                <div class="table-actions">
                    ${currentFilters.deleted_only ? `<button class="table-action-btn" onclick="event.stopPropagation(); restoreBook(${book.id}, event)" title="Restore to library">${SVG_RESTORE}</button>` : ""}
                    <button class="table-action-btn" onclick="event.stopPropagation(); openDetailsModal(${book.id})" title="Details">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M11 7h2v2h-2zm0 4h2v6h-2zm1-9C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z"/></svg>
                    </button>
                    <button class="table-action-btn" onclick="event.stopPropagation(); openEditModal(${book.id})" title="Edit">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/>
                        </svg>
                    </button>
                    <button class="table-action-btn" onclick="event.stopPropagation(); toggleFavorite(${book.id}, event)" title="Toggle favorite">
                        ${book.is_favorite ? "★" : "☆"}
                    </button>
                    <button class="table-action-btn table-action-delete" onclick="event.stopPropagation(); deleteBook(${book.id}, event)" title="Delete">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/>
                        </svg>
                    </button>
                </div>
            </td>
        </tr>`;
}

function renderTableView(books, append = false) {
  const grid = document.getElementById("book-grid");
  grid.className = "book-table-container";

  if (append) {
    const tbody = grid.querySelector("tbody");
    if (tbody) {
      tbody.insertAdjacentHTML(
        "beforeend",
        books.map((book, idx) => tableRowHtml(book, idx)).join(""),
      );
      return;
    }
  }

  grid.innerHTML = `
        <table class="book-table">
            <thead>
                <tr>
                    <th class="table-col-cover"></th>
                    <th class="table-col-title">Title</th>
                    <th class="table-col-author">Author</th>
                    <th class="table-col-format">Format</th>
                    <th class="table-col-progress">Progress</th>
                    <th class="table-col-pages">Pages</th>
                    <th class="table-col-actions">Actions</th>
                </tr>
            </thead>
            <tbody>
                ${books.map((book, idx) => tableRowHtml(book, idx)).join("")}
            </tbody>
        </table>
    `;
}

/**
 * Render skeleton loading cards
 */
function renderSkeletons(count = 12) {
  const grid = document.getElementById("book-grid");

  if (currentView === "table") {
    grid.className = "book-table-container";
    grid.innerHTML = Array(count)
      .fill(0)
      .map(
        () => `
            <div class="skeleton table-skeleton-row">
                <div class="skeleton table-skeleton-cover"></div>
                <div class="skeleton table-skeleton-title"></div>
                <div class="skeleton table-skeleton-author"></div>
                <div class="skeleton table-skeleton-format"></div>
                <div class="skeleton table-skeleton-progress"></div>
                <div class="skeleton table-skeleton-pages"></div>
                <div class="skeleton table-skeleton-actions"></div>
            </div>
        `,
      )
      .join("");
  } else {
    grid.className = "book-grid";
    grid.innerHTML = Array(count)
      .fill(0)
      .map(
        () => `
            <div class="book-card-wrapper" role="listitem" aria-hidden="true">
                <div class="book-card-skeleton" aria-hidden="true">
                    <div class="skeleton book-card-skeleton-cover"></div>
                    <div class="book-card-skeleton-info">
                        <div class="skeleton book-card-skeleton-title"></div>
                        <div class="skeleton book-card-skeleton-author"></div>
                        <div class="book-card-skeleton-meta">
                            <div class="skeleton book-card-skeleton-format"></div>
                            <div class="skeleton book-card-skeleton-pages"></div>
                        </div>
                    </div>
                </div>
            </div>
        `,
      )
      .join("");
  }
}

// ============================================
// KEYBOARD NAVIGATION (Accessibility)
// ============================================

/**
 * Initialize keyboard navigation for book grid
 */
function initializeKeyboardNavigation() {
  // Remove existing listener to avoid duplicates
  document.removeEventListener("keydown", handleGridKeyboardNavigation);
  document.addEventListener("keydown", handleGridKeyboardNavigation);
}

/**
 * Handle keyboard navigation for book grid
 */
function handleGridKeyboardNavigation(e) {
  // Don't trigger if typing in input fields or modals are open
  if (
    e.target.tagName === "INPUT" ||
    e.target.tagName === "TEXTAREA" ||
    e.target.tagName === "SELECT" ||
    e.target.closest(".modal-overlay")
  ) {
    return;
  }

  // Check if a book card is focused
  const focusedCard = document.activeElement;
  if (!focusedCard.classList.contains("book-card")) {
    return;
  }

  switch (e.key) {
    case "ArrowRight":
      e.preventDefault();
      navigateGrid(1);
      break;
    case "ArrowLeft":
      e.preventDefault();
      navigateGrid(-1);
      break;
    case "ArrowDown":
      e.preventDefault();
      navigateGrid(getGridWidth());
      break;
    case "ArrowUp":
      e.preventDefault();
      navigateGrid(-getGridWidth());
      break;
    case "Enter":
    case " ":
      e.preventDefault();
      focusedCard.click();
      break;
  }
}

/**
 * Get grid width (number of columns)
 */
function getGridWidth() {
  const gridContainer = document.querySelector(".book-grid-container");
  if (!gridContainer) return 1;

  const cardWidth = 200; // Approximate card width including gap
  return Math.max(1, Math.floor(gridContainer.offsetWidth / cardWidth));
}

/**
 * Navigate to adjacent card in grid
 */
function navigateGrid(direction) {
  const cards = Array.from(document.querySelectorAll(".book-card"));
  const currentIndex = cards.indexOf(document.activeElement);

  if (currentIndex === -1) {
    // No card focused, focus first one
    cards[0]?.focus();
    return;
  }

  let newIndex = currentIndex + direction;

  // Wrap navigation
  if (newIndex < 0) {
    newIndex = cards.length - 1;
  } else if (newIndex >= cards.length) {
    newIndex = 0;
  }

  cards[newIndex]?.focus();
}

/**
 * Event delegation for book grid — single handler instead of per-card onclick
 */
function initializeGridDelegation() {
  const grid = document.getElementById("book-grid");
  if (!grid) return;

  grid.addEventListener("click", (e) => {
    // Bulk selection checkboxes (grid + table)
    const check = e.target.closest(".book-card-check input");
    if (check) {
      e.stopPropagation();
      const idx = parseInt(check.dataset.idx, 10) || 0;
      toggleBookSelection(
        parseInt(check.dataset.bookId, 10),
        check.checked,
        idx,
        e.shiftKey,
      );
      return;
    }

    // Check for action buttons first
    const actionBtn = e.target.closest("[data-action]");
    if (actionBtn) {
      e.stopPropagation();
      const action = actionBtn.dataset.action;
      const bookId = parseInt(actionBtn.dataset.bookId);
      switch (action) {
        case "details":
          openDetailsModal(bookId);
          break;
        case "edit":
          openEditModal(bookId);
          break;
        case "cover":
          uploadCover(bookId);
          break;
        case "delete":
          deleteBook(bookId, e);
          break;
        case "category":
          showCategoryMenu(bookId, e);
          break;
        case "hide":
          toggleBookHidden(bookId);
          break;
        case "calibre-web":
          openInCalibreWeb(bookId);
          break;
        case "restore":
          restoreBook(bookId, e);
          break;
      }
      return;
    }

    // Check for star rating
    const star = e.target.closest(".star[data-book-id]");
    if (star) {
      e.stopPropagation();
      setRating(
        parseInt(star.dataset.bookId),
        parseInt(star.dataset.value),
        star,
      );
      return;
    }

    // Check for book card click
    const card = e.target.closest(".book-card[data-book-id]");
    if (card) {
      openBook(parseInt(card.dataset.bookId));
    }
  });
}

/**
 * Initialize lazy loading with Intersection Observer fallback
 * For browsers that don't support native loading="lazy"
 */
function initializeLazyLoading() {
  // Check if browser supports native lazy loading
  if ("loading" in HTMLImageElement.prototype) {
    return; // Browser supports native lazy loading
  }

  // Intersection Observer fallback for older browsers
  const imageObserver = new IntersectionObserver(
    (entries, observer) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          const img = entry.target;
          if (img.dataset.src) {
            img.src = img.dataset.src;
            img.classList.add("loaded");
            observer.unobserve(img);
          }
        }
      });
    },
    {
      rootMargin: "50px 0px", // Start loading 50px before viewport
      threshold: 0.01,
    },
  );

  // Observe all lazy images
  const lazyImages = document.querySelectorAll("img.lazy-image");
  lazyImages.forEach((img) => {
    // Store original src in data-src for Observer
    if (!img.dataset.src && img.src) {
      img.dataset.src = img.src;
      img.src = ""; // Clear src until needed
    }
    imageObserver.observe(img);
  });
}

/**
 * Initialize ripple effects for buttons
 */
function initializeRippleEffects() {
  document.addEventListener("click", (e) => {
    const button = e.target.closest(
      ".btn, .book-card-action-btn, .ic-toolbar-btn",
    );
    if (!button) return;

    const ripple = document.createElement("span");
    ripple.classList.add("ripple");

    const rect = button.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    const x = e.clientX - rect.left - size / 2;
    const y = e.clientY - rect.top - size / 2;

    ripple.style.width = ripple.style.height = `${size}px`;
    ripple.style.left = `${x}px`;
    ripple.style.top = `${y}px`;

    button.appendChild(ripple);

    ripple.addEventListener("animationend", () => {
      ripple.remove();
    });
  });
}
