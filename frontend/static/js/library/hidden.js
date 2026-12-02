/**
 * Library page: hidden-book flows (per-book passwords, spec 010).
 */


// ============================================
// HIDDEN BOOKS — per-book passwords (approach A)
// ============================================
// Each hidden book has its own password. Hiding a book = set a new password
// for it. Unhiding = verify that book's password. There is no global
// password; the "Hidden" sidebar view simply lists hidden books (no password
// needed to view the list — unhiding a specific book is what needs its pw).

// Pending action configured by toggleBookHidden; submitHiddenPassword runs it.
let _hiddenAction = null; // {mode: 'hide'|'unhide', bookId:int, input:HTMLInputElement}

async function initHiddenBooks() {
  // Show the sidebar "Hidden" nav item whenever any books are hidden.
  try {
    const data = await apiGet("/api/hidden/status");
    const navItem = document.getElementById("nav-hidden");
    if (navItem)
      navItem.style.display = data.hidden_count > 0 ? "flex" : "none";
  } catch (e) {
    console.error("Failed to check hidden status:", e);
  }
}

/** Open the modal in either "set new password" (hide) or "enter password" (unhide) mode. */
function _openHiddenModal(mode, bookId) {
  const modal = document.getElementById("hidden-password-modal");
  const setGroup = document.getElementById("hidden-password-set-group");
  const verifyGroup = document.getElementById("hidden-password-verify-group");
  const titleEl = document.getElementById("hidden-modal-title");
  const submitBtn = document.getElementById("hidden-password-submit");
  const resetLink = document.getElementById("hidden-password-reset-link");

  if (mode === "hide") {
    setGroup.style.display = "block";
    verifyGroup.style.display = "none";
    titleEl.textContent = "Hide Book";
    const inp = document.getElementById("hidden-password-set");
    inp.value = "";
    inp.focus();
    _hiddenAction = { mode: "hide", bookId, input: inp };
    if (submitBtn) submitBtn.textContent = "Hide book";
    if (resetLink) resetLink.style.display = "none";
  } else {
    setGroup.style.display = "none";
    verifyGroup.style.display = "block";
    titleEl.textContent = "Unhide Book";
    const inp = document.getElementById("hidden-password-verify");
    inp.value = "";
    inp.focus();
    _hiddenAction = { mode: "unhide", bookId, input: inp };
    if (submitBtn) submitBtn.textContent = "Unhide book";
    if (resetLink) resetLink.style.display = "";
  }
  modal.classList.remove("hidden");
}

/** Submit handler wired to the modal's primary button. */
async function submitHiddenPassword() {
  if (!_hiddenAction) return;
  const { mode, bookId, input } = _hiddenAction;
  const password = input.value;
  if (!password) {
    showNotification("Please enter a password", "error");
    input.focus();
    return;
  }
  const endpoint =
    mode === "hide"
      ? `/api/books/${bookId}/hide`
      : `/api/books/${bookId}/unhide`;
  try {
    const data = await apiPost(endpoint, { password });
    closeModal("hidden-password-modal");
    _hiddenAction = null;
    showNotification(data.message, "success");
    loadBooks();
    initHiddenBooks();
  } catch (e) {
    showNotification(e.message || "Failed to update hidden status", "error");
  }
}

/**
 * Hide or unhide a book depending on its current state.
 * Looks up the book's is_hidden to decide which modal mode to open.
 */
async function toggleBookHidden(bookId) {
  try {
    const book = await apiGet(`/api/books/${bookId}`);
    _openHiddenModal(book.is_hidden ? "unhide" : "hide", bookId);
  } catch (e) {
    showNotification(e.message || "Failed to check book status", "error");
  }
}

/**
 * Bulk admin reset: remove every hidden-book password and unhide all books.
 * Triggered by the "Forgot a password?" link in the unhide modal.
 */
async function unhideAllBooks(event) {
  const button = event?.target?.closest("button") || null;
  if (
    !confirm(
      "This will remove the password from EVERY hidden book and unhide them all.\n\n" +
        "Use this only if you've forgotten a per-book password. Continue?",
    )
  )
    return;
  await withBusy(button, async () => {
    try {
      const data = await apiPost("/api/hidden/unhide-all");
      closeModal("hidden-password-modal");
      _hiddenAction = null;
      showNotification(data.message, "success");
      loadBooks();
      initHiddenBooks();
    } catch (e) {
      showNotification(e.message || "Failed to unhide all books", "error");
    }
  });
}
