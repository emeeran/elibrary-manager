/**
 * Library page: loading indicators, toasts, and sidebar collapsing.
 */


/**
 * Toggle sidebar collapse/expand
 */
function toggleSidebar() {
  const sidebar = document.getElementById("sidebar");
  sidebar.classList.toggle("collapsed");

  // Save state to localStorage
  localStorage.setItem(
    "sidebar-collapsed",
    sidebar.classList.contains("collapsed"),
  );
}

/**
 * Initialize sidebar state from localStorage
 */
function initializeSidebarState() {
  const collapsed = localStorage.getItem("sidebar-collapsed") === "true";
  const sidebar = document.getElementById("sidebar");
  if (collapsed && sidebar) {
    sidebar.classList.add("collapsed");
  }
}

/**
 * Loading overlay functions
 */
function showLoading(text) {
  const overlay = document.getElementById("loading-overlay");
  overlay.classList.remove("hidden");
  const loadingText = document.getElementById("loading-text");
  if (loadingText && text) loadingText.textContent = text;
  // Render skeleton cards immediately for better UX
  renderSkeletons(pageSize);
}

function hideLoading() {
  document.getElementById("loading-overlay").classList.add("hidden");
}

/**
 * Slim top progress bar — used for filter/sort/page changes so the grid stays
 * visible instead of flashing the full-screen overlay. Lazily created.
 */
function _getTopProgress() {
  let bar = document.getElementById("top-progress-bar");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "top-progress-bar";
    bar.className = "top-progress";
    const fill = document.createElement("div");
    fill.className = "top-progress-fill";
    bar.appendChild(fill);
    document.body.appendChild(bar);
  }
  return bar;
}

function showTopProgress() {
  const bar = _getTopProgress();
  bar.classList.add("visible");
  const fill = bar.querySelector(".top-progress-fill");
  if (fill) {
    fill.classList.remove("done");
    fill.style.width = "30%";
    // Nudge to ~80% to convey in-flight work; completes on hideTopProgress().
    setTimeout(() => {
      if (!fill.classList.contains("done")) fill.style.width = "80%";
    }, 100);
  }
}

function hideTopProgress() {
  const bar = _getTopProgress();
  const fill = bar.querySelector(".top-progress-fill");
  if (fill) {
    fill.classList.add("done");
    fill.style.width = "100%";
  }
  setTimeout(() => bar.classList.remove("visible"), 250);
}

/**
 * Show error message
 */
function showError(message) {
  // Use notification system instead of alert for better accessibility
  showNotification(message, "error", 0, { showProgress: false });
}

/**
 * Show notification. Thin wrapper over the canonical lib/notify.js toast
 * (loaded before this file), which owns the a11y roles, theming, capping and
 * auto-dismiss. Signature preserved for the existing call sites.
 *
 * Delegates to window.notify (not window.showNotification): this file's own
 * top-level declaration of the same name replaces notify.js's global binding,
 * so calling that would recurse into this wrapper.
 *
 * @param {string} message - The notification message
 * @param {string} type - Notification type: 'success', 'error', 'warning', 'info'
 * @param {number} duration - Auto-dismiss duration in ms (0 = stay until dismissed)
 * @param {Object} options - Extra options (onClose); showProgress/actions are
 *   no longer supported — lib/notify.js renders one message per toast.
 */
function showNotification(
  message,
  type = "info",
  duration = 5000,
  options = {},
) {
  return window.notify(message, {
    type: type || "info",
    timeoutMs: duration,
    onClose: options.onClose,
  });
}

/* ========================================
   READING STATS
   ======================================== */

/**
 * Toggle stats section in sidebar
 */
function toggleSection(sectionName) {
  if (sectionName === "stats") {
    const subitems = document.getElementById("stats-subitems");
    const expandIcon = document.getElementById("stats-expand-icon");
    const wasHidden = subitems.classList.contains("hidden");
    subitems.classList.toggle("hidden");
    if (expandIcon) expandIcon.classList.toggle("expanded");
    if (wasHidden) loadReadingStats();
  }
}
