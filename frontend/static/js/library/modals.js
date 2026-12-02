/**
 * Library page: modal plumbing and the details/edit/add/import modals,
form validation helpers, and AI metadata suggestions.
 */


/**
 * Open edit book modal
 */
/**
 * Open the read-only book details modal
 */
let _detailsBookId = null;

async function openDetailsModal(bookId) {
  try {
    const book = await apiGet(`/api/books/${bookId}`);
    _detailsBookId = book.id;

    const cover = document.getElementById("details-cover");
    if (book.cover_path) {
      cover.dataset.title = book.title;
      cover.dataset.author = book.author || "";
      cover.src = `/covers/${encodeURIComponent(book.cover_path.split("/").pop())}`;
      cover.style.display = "";
    } else {
      cover.style.display = "none";
    }

    document.getElementById("details-title").textContent = book.title;
    document.getElementById("details-author").textContent =
      book.author || "Unknown Author";

    const ratingEl = document.getElementById("details-rating");
    ratingEl.innerHTML = [1, 2, 3, 4, 5]
      .map(
        (i) =>
          `<span class="star ${i <= (book.rating || 0) ? "filled" : ""}">&#9733;</span>`,
      )
      .join("");

    // Metadata rows — populated fields only
    const rows = [];
    const add = (label, value) => {
      if (value !== undefined && value !== null && value !== "") {
        rows.push(`<dt>${label}</dt><dd>${escapeHtml(String(value))}</dd>`);
      }
    };
    add("Format", book.format);
    if (book.reading_status && book.reading_status !== "none") {
      const statusLabels = {
        to_read: "To read",
        reading: "Reading",
        finished: "Finished",
      };
      add("Status", statusLabels[book.reading_status] || book.reading_status);
    }
    if (book.series) {
      add(
        "Series",
        book.series_index ? `${book.series} #${book.series_index}` : book.series,
      );
    }
    add("Publisher", book.publisher);
    add("Published", book.publish_date);
    add("Language", book.language);
    add("ISBN", book.isbn);
    if (book.total_pages) add("Pages", book.total_pages);
    if (book.word_count) add("Time to read", formatReadTime(book.word_count));
    if (book.file_size) add("File size", `${(book.file_size / 1048576).toFixed(1)} MB`);
    add("Progress", book.progress ? `${Math.round(book.progress)}%` : "");
    if (book.added_date) {
      add("Added", new Date(book.added_date).toLocaleDateString());
    }
    if (book.last_read_date) {
      add("Last read", new Date(book.last_read_date).toLocaleDateString());
    }
    if (book.storage_type === "nas") add("Storage", "NAS");
    add("Path", book.path);
    document.getElementById("details-meta").innerHTML = rows.join("");

    const cats = book.categories || [];
    document.getElementById("details-categories").innerHTML = cats
      .map((c) => `<span class="category-pill">${escapeHtml(c)}</span>`)
      .join("");

    const descEl = document.getElementById("details-description");
    if (book.description) {
      descEl.textContent = book.description;
      descEl.classList.remove("hidden");
    } else {
      descEl.classList.add("hidden");
    }

    const reviewEl = document.getElementById("details-review");
    if (book.review) {
      reviewEl.textContent = book.review;
      reviewEl.classList.remove("hidden");
    } else {
      reviewEl.classList.add("hidden");
    }

    document.getElementById("details-modal").classList.remove("hidden");
  } catch (error) {
    console.error("Failed to load book details:", error);
    showError("Failed to load book details");
  }
}

function readFromDetails() {
  closeModal("details-modal");
  if (_detailsBookId) openBook(_detailsBookId);
}

function editFromDetails() {
  closeModal("details-modal");
  if (_detailsBookId) openEditModal(_detailsBookId);
}

async function openEditModal(bookId) {
  try {
    const book = await apiGet(`/api/books/${bookId}`);

    // Populate edit form
    document.getElementById("edit-book-id").value = book.id;
    document.getElementById("edit-title").value = book.title;
    document.getElementById("edit-author").value = book.author || "";
    document.getElementById("edit-is-favorite").checked = book.is_favorite;
    document.getElementById("edit-review").value = book.review || "";
    document.getElementById("edit-reading-status").value =
      book.reading_status || "none";
    document.getElementById("edit-publisher").value = book.publisher || "";
    document.getElementById("edit-publish-date").value = book.publish_date || "";
    document.getElementById("edit-language").value = book.language || "";
    document.getElementById("edit-isbn").value = book.isbn || "";
    document.getElementById("edit-series").value = book.series || "";
    document.getElementById("edit-series-index").value =
      book.series_index != null ? book.series_index : "";
    document.getElementById("edit-description").value = book.description || "";
    const editedNote = document.getElementById("edit-edited-note");
    if (editedNote) editedNote.style.display = book.metadata_edited ? "" : "none";

    // Show modal
    document.getElementById("edit-modal").classList.remove("hidden");
  } catch (error) {
    console.error("Failed to load book details:", error);
    showError("Failed to load book details");
  }
}

/**
 * Save book edits
 */
async function saveBookEdits(event) {
  event.preventDefault();

  const bookId = document.getElementById("edit-book-id").value;
  const title = document.getElementById("edit-title").value.trim();
  const author = document.getElementById("edit-author").value.trim();
  const isFavorite = document.getElementById("edit-is-favorite").checked;

  // Form validation
  const titleInput = document.getElementById("edit-title");
  if (!validateRequired(titleInput, "Title is required")) {
    return;
  }

  if (!validateMinLength(titleInput, 1, "Title must be at least 1 character")) {
    return;
  }

  setButtonLoading(event.submitter, true);

  const editPayload = {
    title: title,
    author: author || null,
    is_favorite: isFavorite,
    review: document.getElementById("edit-review").value.trim() || null,
    reading_status: document.getElementById("edit-reading-status").value,
    publisher: document.getElementById("edit-publisher").value.trim() || null,
    publish_date: document.getElementById("edit-publish-date").value.trim() || null,
    language: document.getElementById("edit-language").value.trim() || null,
    isbn: document.getElementById("edit-isbn").value.trim() || null,
    series: document.getElementById("edit-series").value.trim() || null,
    description: document.getElementById("edit-description").value.trim() || null,
  };
  const seriesIndexRaw = document.getElementById("edit-series-index").value;
  editPayload.series_index = seriesIndexRaw === "" ? null : parseFloat(seriesIndexRaw);
  if (editPayload.series_index != null && Number.isNaN(editPayload.series_index)) {
    editPayload.series_index = null;
  }

  try {
    await apiRequest(`/api/books/${bookId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(editPayload),
    });

    closeModal("edit-modal");
    showNotification("Book updated successfully", "success");
    loadBooks();
  } catch (error) {
    console.error("Failed to update book:", error);
    showNotification(error.message, "error");
  } finally {
    setButtonLoading(event.submitter, false);
  }
}

/**
 * Validate required field
 */
function validateRequired(input, errorMessage) {
  const value = input.value.trim();
  const formGroup = input.closest(".form-group");
  let errorElement = formGroup.querySelector(".form-error");

  if (!value) {
    input.classList.add("error");
    input.classList.remove("success");
    if (!errorElement) {
      errorElement = document.createElement("div");
      errorElement.className = "form-error";
      formGroup.appendChild(errorElement);
    }
    errorElement.textContent = errorMessage;
    errorElement.classList.add("show");
    return false;
  }

  input.classList.remove("error");
  input.classList.add("success");
  if (errorElement) {
    errorElement.classList.remove("show");
  }
  return true;
}

/**
 * Validate minimum length
 */
function validateMinLength(input, minLength, errorMessage) {
  const value = input.value.trim();
  const formGroup = input.closest(".form-group");
  let errorElement = formGroup.querySelector(".form-error");

  if (value.length < minLength) {
    input.classList.add("error");
    input.classList.remove("success");
    if (!errorElement) {
      errorElement = document.createElement("div");
      errorElement.className = "form-error";
      formGroup.appendChild(errorElement);
    }
    errorElement.textContent = errorMessage;
    errorElement.classList.add("show");
    return false;
  }

  input.classList.remove("error");
  input.classList.add("success");
  if (errorElement) {
    errorElement.classList.remove("show");
  }
  return true;
}

/**
 * Run an async action with its trigger disabled so a double click (or a
 * second Enter on a form) can't fire it twice. Works for any element: real
 * buttons get ``disabled``, everything else (e.g. the rating stars) is gated
 * by ``aria-busy``.
 */
async function withBusy(el, fn) {
  if (!el) return fn();
  if (el.getAttribute("aria-busy") === "true") return undefined;
  el.setAttribute("aria-busy", "true");
  if ("disabled" in el) el.disabled = true;
  try {
    return await fn();
  } finally {
    el.removeAttribute("aria-busy");
    if ("disabled" in el) el.disabled = false;
  }
}

/**
 * Set button loading state with inline spinner
 */
function setButtonLoading(button, isLoading) {
  if (!button) return;

  if (isLoading) {
    button.classList.add("btn-loading");
    button.disabled = true;
    const originalText = button.textContent;
    button.dataset.originalText = originalText;
    button.innerHTML =
      '<span class="btn-loading-spinner"></span><span class="btn-text">' +
      originalText +
      "</span>";
  } else {
    button.classList.remove("btn-loading");
    button.disabled = false;
    const originalText = button.dataset.originalText || "Save";
    button.textContent = originalText;
    delete button.dataset.originalText;
  }
}

/**
 * Modal functions
 */
function openAddBookModal() {
  document.getElementById("upload-modal").classList.remove("hidden");
}

function openImportModal() {
  document.getElementById("import-modal").classList.remove("hidden");
}

function closeModal(modalId) {
  document.getElementById(modalId).classList.add("hidden");
}

function openSettings() {
  window.location.href = "/settings";
}

function openHelp() {
  alert(
    "Reader help:\n\n• Arrow keys: Navigate chapters\n• Escape: Close panels\n• +/- keys: Zoom in/out",
  );
}

/**
 * AI metadata enrichment (item 2.4): fetch proposals and pre-fill EMPTY
 * fields of the edit modal only — nothing is written until the user saves.
 */
async function suggestMetadata() {
  const bookId = document.getElementById("edit-book-id").value;
  const btn = document.getElementById("btn-enrich");
  const status = document.getElementById("enrich-status");
  if (!bookId) return;

  btn.disabled = true;
  status.textContent = "Asking AI…";
  try {
    const data = await apiPost(`/api/books/${bookId}/enrich`, {});
    const proposals = data.proposals || {};
    const applied = [];
    // Pre-fill empty fields only; the Save button is the confirmation.
    const fill = (id, value) => {
      const el = document.getElementById(id);
      if (el && !el.value.trim() && value) {
        el.value = value;
        applied.push(id.replace("edit-", ""));
      }
    };
    fill("edit-title", proposals.title);
    fill("edit-author", proposals.author);
    fill("edit-publisher", proposals.publisher);
    fill("edit-language", proposals.language);
    fill("edit-description", proposals.description);

    status.textContent = applied.length
      ? `Proposed: ${applied.join(", ")} — review and Save to keep.`
      : "No confident proposals — nothing filled.";
    if (applied.length) {
      showNotification(
        "AI proposals filled into empty fields — save to keep them",
        "success",
      );
    }
  } catch (error) {
    console.error("Enrich failed:", error);
    status.textContent = `Failed: ${error.message}`;
  } finally {
    btn.disabled = false;
  }
}
