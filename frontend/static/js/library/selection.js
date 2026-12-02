/**
 * Library page: bulk selection mode and bulk operations.
 */


/**
 * Bulk selection mode (item 1.8)
 */
let selectionMode = false;

const _selectedIds = new Set();

let _lastClickedIdx = -1;

function toggleSelectionMode() {
  selectionMode = !selectionMode;
  document.getElementById("btn-select-mode").classList.toggle("active", selectionMode);
  if (!selectionMode) clearSelection();
  // Reset pagination and re-render so checkboxes appear/disappear.
  loadBooks();
}

function clearSelection() {
  _selectedIds.clear();
  _lastClickedIdx = -1;
  document.getElementById("bulk-bar").classList.add("hidden");
  ["bulk-rating", "bulk-status", "bulk-category"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  document.querySelectorAll(".book-card-check input:checked").forEach((box) => {
    box.checked = false;
  });
}

function toggleBookSelection(bookId, checked, idx, shiftKey) {
  if (shiftKey && _lastClickedIdx >= 0) {
    // Range select across the currently rendered cards.
    const boxes = [...document.querySelectorAll(".book-card-check input")];
    const [from, to] = [
      Math.min(_lastClickedIdx, idx),
      Math.max(_lastClickedIdx, idx),
    ];
    boxes.slice(from, to + 1).forEach((box) => {
      const id = parseInt(box.dataset.bookId, 10);
      box.checked = true;
      _selectedIds.add(id);
    });
  } else if (checked) {
    _selectedIds.add(bookId);
  } else {
    _selectedIds.delete(bookId);
  }
  _lastClickedIdx = idx;
  updateBulkBar();
}

function updateBulkBar() {
  const bar = document.getElementById("bulk-bar");
  document.getElementById("bulk-count").textContent = `${_selectedIds.size} selected`;
  bar.classList.toggle("hidden", !selectionMode || _selectedIds.size === 0);
}

async function runBulkOp(op, value) {
  if (_selectedIds.size === 0) return;
  if (op === "soft_delete") {
    const ok = window.confirm(
      `Delete ${_selectedIds.size} book${_selectedIds.size > 1 ? "s" : ""}? You can restore them from the Deleted view.`,
    );
    if (!ok) return;
  }
  if (value === "" || value == null) return;
  try {
    const result = await apiRequest("/api/books/bulk", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [..._selectedIds], op, value }),
    });
    const failed = result.failed.length
      ? `, ${result.failed.length} failed`
      : "";
    showNotification(`Updated ${result.updated} book(s)${failed}`, "success");
    clearSelection();
    loadBooks();
  } catch (error) {
    console.error("Bulk op failed:", error);
    showNotification(error.message, "error");
  }
}

function bulkDeleteSelected() {
  return runBulkOp("soft_delete", null);
}

function populateBulkCategoryOptions() {
  // Reuse the sidebar category list once it's loaded.
  const select = document.getElementById("bulk-category");
  if (!select || select.options.length > 1) return;
  document.querySelectorAll(".category-item").forEach((item) => {
    const id = item.dataset.categoryId;
    if (!id) return;
    const option = document.createElement("option");
    option.value = id;
    option.textContent = item.querySelector("span")?.textContent || "Category";
    select.appendChild(option);
  });
}
