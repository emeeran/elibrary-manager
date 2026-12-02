/**
 * Library page: the directory tree in the sidebar.
 */


let _directories = [];

// ============================================
// DIRECTORY FUNCTIONS
// ============================================

/**
 * Toggle the directory expandable section in sidebar
 */
function toggleDirectorySection() {
  const subitems = document.getElementById("directory-subitems");
  const icon = document.getElementById("directory-expand-icon");
  subitems.classList.toggle("hidden");
  if (icon) {
    icon.style.transform = subitems.classList.contains("hidden")
      ? ""
      : "rotate(180deg)";
  }
}

// Directory tree state
const _dirChildren = new Map(); // path -> children array

const _dirExpanded = new Set(); // set of expanded paths

let _dirIdCounter = 0;

/**
 * Load root directories from API
 */
async function loadDirectories() {
  try {
    _directories = await apiGet("/api/library/directories");
    renderDirectorySidebar();
  } catch (e) {
    console.error("Failed to load directories:", e);
    showNotification("Could not load directories", "error");
  }
}

/**
 * Render root-level directory tree in sidebar
 */
function renderDirectorySidebar() {
  const list = document.getElementById("directory-list");
  if (!list) return;

  if (_directories.length === 0) {
    list.innerHTML =
      '<div style="padding:8px 12px;color:#999;font-size:12px;">No directories found</div>';
    return;
  }

  list.innerHTML = _directories.map((dir) => _renderDirNode(dir)).join("");
}

/**
 * Render a single directory node (header + children container)
 */
function _renderDirNode(dir) {
  const id = `dir-children-${++_dirIdCounter}`;
  const hasSubdirs = dir.has_subdirs;
  const isExpanded = _dirExpanded.has(dir.directory);
  const children = _dirChildren.get(dir.directory);
  const arrowClass = hasSubdirs ? "" : "no-children";
  const expandedClass = isExpanded ? "expanded" : "";

  let childrenHtml = "";
  if (isExpanded && children && children.length > 0) {
    childrenHtml =
      `<div class="dir-children" id="${id}">` +
      children.map((c) => _renderDirNode(c)).join("") +
      `</div>`;
  } else if (hasSubdirs) {
    childrenHtml = `<div class="dir-children hidden" id="${id}"></div>`;
  }

  return `<div class="directory-node" data-path="${escapeHtml(dir.directory)}">
        <div class="directory-header" onclick="filterByDirectory('${escapeAttr(dir.directory)}', event)"
             title="${escapeHtml(dir.directory)}">
            <span class="dir-arrow ${arrowClass} ${expandedClass}"
                  onclick="event.stopPropagation(); toggleDirExpand('${escapeAttr(dir.directory)}', this)">&#9654;</span>
            <span class="dir-name">${escapeHtml(dir.name)}</span>
            <span class="dir-count">${dir.total_count}</span>
        </div>
        ${childrenHtml}
    </div>`;
}

/**
 * Escape string for HTML attribute (single quotes)
 */
function escapeAttr(str) {
  return str
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/"/g, "&quot;");
}

/**
 * Toggle expand/collapse of a directory node
 */
async function toggleDirExpand(path, arrowEl) {
  if (_dirExpanded.has(path)) {
    // Collapse
    _dirExpanded.delete(path);
    if (arrowEl) arrowEl.classList.remove("expanded");
    const node = arrowEl ? arrowEl.closest(".directory-node") : null;
    const childrenDiv = node
      ? node.querySelector(":scope > .dir-children")
      : null;
    if (childrenDiv) childrenDiv.classList.add("hidden");
    return;
  }

  // Expand
  _dirExpanded.add(path);
  if (arrowEl) arrowEl.classList.add("expanded");

  const node = arrowEl ? arrowEl.closest(".directory-node") : null;
  let childrenDiv = node ? node.querySelector(":scope > .dir-children") : null;

  // Lazy load children if not yet fetched
  if (!_dirChildren.has(path)) {
    try {
      const children = await apiGet(
        `/api/library/directories?parent=${encodeURIComponent(path)}`,
      );
      _dirChildren.set(path, children);

      if (!childrenDiv && children.length > 0) {
        // Create children container
        childrenDiv = document.createElement("div");
        childrenDiv.className = "dir-children";
        const header = node.querySelector(":scope > .directory-header");
        header.after(childrenDiv);
      }
      if (childrenDiv) {
        childrenDiv.innerHTML = children.map((c) => _renderDirNode(c)).join("");
        childrenDiv.classList.remove("hidden");
      }
    } catch (e) {
      console.error("Failed to load directory children:", e);
    }
  } else {
    // Already loaded, just show
    if (childrenDiv) childrenDiv.classList.remove("hidden");
  }
}

/**
 * Filter books by directory
 */
function filterByDirectory(directory, event) {
  if (event) {
    document
      .querySelectorAll(
        ".nav-item, .directory-header, .category-item, .nav-subitem",
      )
      .forEach((n) => n.classList.remove("active"));
    if (event.currentTarget) event.currentTarget.classList.add("active");
  }
  // Reset filters and apply directory
  currentFilters = {};
  currentFilters.directory_filter = directory;
  currentPage = 1;
  loadBooks();
}
