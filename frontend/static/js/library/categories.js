/**
 * Library page: category sidebar, assignment menu, and
auto-categorization.
 */


/**
 * ========================================
 * CATEGORY FUNCTIONS
 * ========================================
 */

let _categories = [];

/**
 * Toggle category section expand/collapse
 */
function toggleCategorySection() {
  const subitems = document.getElementById("category-subitems");
  const icon = document.getElementById("category-expand-icon");
  subitems.classList.toggle("hidden");
  if (icon) {
    icon.style.transform = subitems.classList.contains("hidden")
      ? ""
      : "rotate(180deg)";
  }
}

/**
 * Load categories from API and render in sidebar
 */
async function loadCategories() {
  try {
    _categories = await apiGet("/api/categories");
    renderCategorySidebar();
    populateBulkCategoryOptions();
  } catch (e) {
    console.error("Failed to load categories:", e);
    showNotification("Could not load categories", "error");
  }
}

/**
 * Render categories in sidebar
 */
function renderCategorySidebar() {
  const list = document.getElementById("category-list");
  if (!list) return;

  list.innerHTML = _categories
    .map(
      (cat) => `
        <div class="nav-subitem category-item" onclick="filterByCategoryId(${cat.id}, event)" data-category-id="${cat.id}">
            <span class="category-dot" style="background:${cat.color}"></span>
            <span class="category-name">${escapeHtml(cat.name)}</span>
            <span class="nav-item-count">${cat.book_count}</span>
            <button class="category-delete-btn" onclick="event.stopPropagation(); deleteCategory(${cat.id}, event)" title="Delete category">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
            </button>
        </div>
    `,
    )
    .join("");
}

/**
 * Filter books by category
 */
function filterByCategoryId(categoryId, event) {
  if (event) {
    document
      .querySelectorAll(
        ".nav-item, .directory-header, .category-item, .nav-subitem",
      )
      .forEach((n) => n.classList.remove("active"));
    if (event.currentTarget) event.currentTarget.classList.add("active");
  }
  // Reset filters and apply category
  currentFilters = {};
  currentFilters.category_id = categoryId;
  currentPage = 1;
  loadBooks();
}

/**
 * Prompt to create a new category
 */
async function createCategoryPrompt() {
  const name = prompt("Enter category name:");
  if (!name || !name.trim()) return;

  const colors = [
    "#8b5cf6",
    "#ef4444",
    "#f59e0b",
    "#10b981",
    "#3b82f6",
    "#ec4899",
    "#06b6d4",
    "#f97316",
  ];
  const color = colors[Math.floor(Math.random() * colors.length)];

  try {
    await apiPost("/api/categories", { name: name.trim(), color });
    showNotification("Category created!", "success");
    loadCategories();
  } catch (e) {
    showNotification("Failed: " + e.message, "error");
  }
}

/**
 * Delete a category
 */
async function deleteCategory(categoryId, event) {
  // Read the trigger while the event is still dispatching (confirm() below is
  // synchronous, but currentTarget is cleared once dispatch ends).
  const button = event?.target?.closest("button") || null;
  const cat = _categories.find((c) => c.id === categoryId);
  if (!confirm(`Delete category "${cat?.name || "this category"}"?`)) return;

  await withBusy(button, async () => {
    try {
      await apiDelete(`/api/categories/${categoryId}`);
      showNotification("Category deleted", "success");
      if (currentFilters.category_id === categoryId) {
        delete currentFilters.category_id;
        loadBooks();
      }
      loadCategories();
    } catch (e) {
      showNotification(e.message || "Failed to delete category", "error");
    }
  });
}

/**
 * Show category assignment menu for a book
 */
async function showCategoryMenu(bookId, event) {
  event.stopPropagation();

  const existing = document.getElementById("category-menu");
  if (existing) existing.remove();

  await loadCategories();

  const menu = document.createElement("div");
  menu.id = "category-menu";
  menu.className = "category-context-menu";
  menu.innerHTML =
    _categories
      .map(
        (cat) => `
        <label class="category-menu-item">
            <input type="checkbox" data-category-id="${cat.id}">
            <span class="category-dot" style="background:${cat.color}"></span>
            ${escapeHtml(cat.name)}
        </label>
    `,
      )
      .join("") +
    `
        <div class="category-menu-divider"></div>
        <div class="category-menu-item category-menu-create" onclick="createCategoryPrompt(); document.getElementById('category-menu').remove();">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg>
            New Category
        </div>
    `;

  const card = event.target.closest(".book-card-wrapper");
  if (card) {
    const rect = card.getBoundingClientRect();
    menu.style.top = rect.bottom + "px";
    menu.style.left = rect.left + "px";
  }
  document.body.appendChild(menu);

  // Load current assignments
  try {
    const book = await apiGet(`/api/books/${bookId}`);
    const assigned = new Set(
      (book.categories || [])
        .map((name) => {
          const cat = _categories.find((c) => c.name === name);
          return cat?.id;
        })
        .filter(Boolean),
    );

    menu.querySelectorAll("input[data-category-id]").forEach((input) => {
      input.checked = assigned.has(parseInt(input.dataset.categoryId));
    });
  } catch (e) {
    /* ignore */
  }

  // Handle checkbox changes
  menu.querySelectorAll("input[data-category-id]").forEach((input) => {
    input.addEventListener("change", async () => {
      const checked = Array.from(menu.querySelectorAll("input:checked")).map(
        (i) => parseInt(i.dataset.categoryId),
      );
      try {
        await apiPost(`/api/books/${bookId}/categories`, {
          category_ids: checked,
        });
        loadCategories();
      } catch (e) {
        console.error("Failed to update categories:", e);
        showNotification("Failed to update categories", "error");
      }
    });
  });

  // Close on click outside
  setTimeout(() => {
    document.addEventListener("click", function closeMenu(e) {
      if (!menu.contains(e.target)) {
        menu.remove();
        document.removeEventListener("click", closeMenu);
      }
    });
  }, 10);
}

async function autoCategorizeAll() {
  const btn = document.getElementById("btn-auto-categorize");
  if (!confirm("Auto-categorize all books using AI? This may take a moment."))
    return;

  btn.disabled = true;
  const origHTML = btn.innerHTML;
  btn.innerHTML =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" style="animation:spin 1s linear infinite"><path d="M17.65 6.35A7.958 7.958 0 0012 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0112 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg> 0/?';

  // Show progress toast
  const toastId = "cat-progress-toast";
  let toast = document.getElementById(toastId);
  if (!toast) {
    toast = document.createElement("div");
    toast.id = toastId;
    toast.style.cssText =
      "position:fixed;bottom:24px;right:24px;background:#1e293b;color:#f1f5f9;padding:16px 20px;border-radius:12px;z-index:10000;min-width:320px;max-width:420px;box-shadow:0 8px 32px rgba(0,0,0,0.3);font-size:13px;";
    document.body.appendChild(toast);
  }
  toast.innerHTML =
    '<div style="font-weight:600;margin-bottom:8px;">Auto-Categorizing...</div>' +
    '<div id="cat-progress-bar" style="height:6px;background:#334155;border-radius:3px;overflow:hidden;margin-bottom:8px;">' +
    '<div id="cat-progress-fill" style="height:100%;background:#3b82f6;border-radius:3px;width:0%;transition:width 0.3s ease;"></div></div>' +
    '<div id="cat-progress-text" style="color:#94a3b8;">Starting...</div>';
  toast.style.display = "block";

  try {
    // Streaming response — apiFetch (not apiRequest) so the body stays a stream.
    const res = await apiFetch("/api/library/auto-categorize-stream");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        try {
          const event = JSON.parse(line.slice(6));

          if (event.type === "start") {
            document.getElementById("cat-progress-text").textContent =
              `Found ${event.total} books...`;
          } else if (event.type === "progress") {
            const pct = Math.round((event.current / event.total) * 100);
            document.getElementById("cat-progress-fill").style.width =
              pct + "%";
            const catStr =
              event.categories.length > 0
                ? event.categories.join(", ")
                : "no match";
            document.getElementById("cat-progress-text").innerHTML =
              `<strong>${event.current}/${event.total}</strong> &mdash; ` +
              `<span style="color:#e2e8f0;">${event.book.substring(0, 40)}</span>` +
              ` <span style="color:#3b82f6;">${catStr}</span>`;
            btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" style="animation:spin 1s linear infinite"><path d="M17.65 6.35A7.958 7.958 0 0012 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0112 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg> ${event.current}/${event.total}`;
          } else if (event.type === "error") {
            const pct = Math.round((event.current / event.total) * 100);
            document.getElementById("cat-progress-fill").style.width =
              pct + "%";
            document.getElementById("cat-progress-text").innerHTML =
              `<span style="color:#f87171;">Skip:</span> ${event.book.substring(0, 40)} &mdash; ${event.error.substring(0, 50)}`;
          } else if (event.type === "done") {
            document.getElementById("cat-progress-fill").style.width = "100%";
            document.getElementById("cat-progress-text").innerHTML =
              `<span style="color:#34d399;">Done!</span> ${event.categorized} books categorized, ${event.categories_added} categories added`;
            setTimeout(() => {
              toast.style.display = "none";
            }, 5000);
            loadBooks();
            loadCategories();
          }
        } catch (e) {
          /* skip malformed */
        }
      }
    }
  } catch (e) {
    toast.style.display = "none";
    showNotification("Auto-categorization failed — check AI settings", "error");
  } finally {
    btn.disabled = false;
    btn.innerHTML = origHTML;
  }
}
