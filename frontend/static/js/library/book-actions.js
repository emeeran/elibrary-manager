/**
 * Library page: per-book actions — open, favorite, rating, cover,
restore, and delete.
 */


/**
 * Open a book's reader at the current search term (jump to match, spec 012).
 * Strips ``field:term`` tokens so only the bare search term is passed to the
 * reader's in-book search.
 */
function jumpToMatch(bookId, event) {
  if (event) event.stopPropagation();
  const raw = currentFilters.search || "";
  const bare = raw.replace(/\b(author|title|series|isbn):\S+/gi, "").trim();
  if (!bare) return;
  window.location.href = `/reader/${bookId}?q=${encodeURIComponent(bare)}`;
}

/**
 * Set book rating (1-5 stars, 0 to clear)
 */
async function setRating(bookId, rating, starEl) {
  const container =
    starEl?.closest(".book-card-rating") ||
    document.querySelector(
      `.book-card-rating .star[data-book-id="${bookId}"]`,
    )?.parentElement;
  if (!container) return;

  await withBusy(container, async () => {
    // Optimistic update
    container.querySelectorAll(".star").forEach((s) => {
      const val = parseInt(s.dataset.value);
      s.classList.toggle("filled", val <= rating);
    });

    try {
      await apiRequest(`/api/books/${bookId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating }),
      });
    } catch (e) {
      console.error("Failed to save rating:", e);
      showNotification("Failed to save rating", "error");
      // Revert on failure
      loadBooks();
    }
  });
}

/**
 * Upload a new cover image for a book
 */
function uploadCover(bookId) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/jpeg,image/png,image/webp";
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    const formData = new FormData();
    formData.append("file", file);
    try {
      // apiRequest (not apiPost): multipart bodies must not get a JSON content-type.
      await apiRequest(`/api/books/${bookId}/cover`, {
        method: "POST",
        body: formData,
      });
      showNotification("Cover updated!", "success");
    } catch (e) {
      showNotification("Failed to upload cover: " + e.message, "error");
    }
  };
  input.click();
}

/**
 * Open a book in the reader
 */
function openBook(bookId) {
  window.location.href = `/reader/${bookId}`;
}

/**
 * Open a Calibre-imported book in the configured Calibre-Web instance.
 * Fetches the deep-link URL from the backend (which validates that the book
 * came from Calibre and that Calibre-Web is configured); opens in a new tab.
 */
async function openInCalibreWeb(bookId) {
  try {
    const data = await apiGet(`/api/books/${bookId}/calibre-web-url`);
    if (!data.url) {
      const reason =
        data.reason === "calibre_web_url not configured"
          ? "Calibre-Web URL is not configured. Set it in Settings → Calibre."
          : "This book was not imported from a Calibre library.";
      alert(reason);
      return;
    }
    window.open(data.url, "_blank", "noopener");
  } catch (e) {
    alert("Could not open Calibre-Web link: " + e);
  }
}

/**
 * Toggle favorite status
 */
async function toggleFavorite(bookId, event) {
  await withBusy(event?.target?.closest("button"), async () => {
    try {
      await apiPost(`/api/books/${bookId}/favorite`);
      // Reload books to update UI
      loadBooks();
    } catch (error) {
      console.error("Failed to toggle favorite:", error);
      showNotification("Failed to update favorite", "error");
    }
  });
}

/**
 * Restore a soft-deleted book from the Deleted view (spec 011 AC-28a).
 * The delete-prune dialog promises this: "You can restore them from the
 * Deleted view."
 */
async function restoreBook(bookId, event) {
  if (event) event.stopPropagation();
  try {
    await apiPost(`/api/books/${bookId}/restore`);
    showNotification("Book restored to library", "success");
    loadBooks();
    loadSidebarCounts();
  } catch (error) {
    console.error("Failed to restore book:", error);
    showError(error.message);
  }
}

/**
 * Delete book with confirmation
 */
async function deleteBook(bookId, event) {
  // Get the button that triggered this (if from click event)
  const button = event?.target.closest("button");
  const originalContent = button?.innerHTML;

  if (
    !confirm(
      "Are you sure you want to delete this book? This action cannot be undone.",
    )
  ) {
    return;
  }

  // Double confirmation for extra safety
  if (
    !confirm(
      "This will permanently delete the book from your library. Continue?",
    )
  ) {
    return;
  }

  // Show loading state on button
  if (button) {
    button.disabled = true;
    button.innerHTML = '<span class="btn-spinner"></span>';
    button.setAttribute("aria-busy", "true");
  }

  await deleteBookConfirmed(bookId, button, originalContent);
}

/**
 * Confirmed book deletion
 */
async function deleteBookConfirmed(
  bookId,
  button = null,
  originalContent = "",
) {
  try {
    await apiDelete(`/api/books/${bookId}`);

    showNotification("Book deleted successfully", "success");
    loadBooks();
  } catch (error) {
    console.error("Failed to delete book:", error);
    showError(error.message);

    // Restore button state on error
    if (button && originalContent) {
      button.disabled = false;
      button.innerHTML = originalContent;
      button.removeAttribute("aria-busy");
    }
  }
}
