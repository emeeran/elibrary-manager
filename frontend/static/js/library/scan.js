/**
 * Library page: library scanning, book import/upload, drag-and-drop,
and the filesystem browser.
 */


/**
 * Trigger library scan
 */
async function scanLibrary() {
  showLoading("Scanning library...");
  document.getElementById("loading-overlay")?.classList.add("scanning");

  try {
    const data = await apiPost("/api/library/scan");

    if (data.scan_id) {
      trackScanProgress(data.scan_id);
    } else {
      hideLoading();
      showNotification("Scan complete", "success");
      loadBooks();
    }
  } catch (error) {
    hideLoading();
    console.error("Scan failed:", error);
    showError("Scan failed. Please try again.");
  }
}

function trackScanProgress(scanId) {
  const progressInfo = document.getElementById("scan-progress-info");
  const progressText = document.getElementById("scan-progress-text");
  const progressFill = document.getElementById("scan-progress-fill");
  const loadingText = document.getElementById("loading-text");
  const cancelBtn = document.getElementById("scan-cancel-btn");

  // Lazily build the richer live-stats block (phase, percentage, current file, rate/eta).
  // Kept inside the existing overlay so no template churn is required.
  let phaseEl = document.getElementById("scan-progress-phase");
  let pctEl = document.getElementById("scan-progress-pct");
  let fileEl = document.getElementById("scan-progress-file");
  let statsEl = document.getElementById("scan-progress-stats");
  if (progressInfo && !phaseEl) {
    // Big phase label
    phaseEl = document.createElement("div");
    phaseEl.id = "scan-progress-phase";
    phaseEl.style.cssText =
      "font-size:13px;font-weight:700;color:var(--accent-blue,#4285f4);margin-bottom:4px;text-transform:uppercase;letter-spacing:.05em;";
    progressInfo.insertBefore(phaseEl, progressText);
    // Large percentage readout
    pctEl = document.createElement("div");
    pctEl.id = "scan-progress-pct";
    pctEl.style.cssText =
      "font-size:28px;font-weight:700;color:var(--text-primary,#222);line-height:1;margin:6px 0;";
    progressInfo.insertBefore(pctEl, progressText);
    fileEl = document.createElement("div");
    fileEl.id = "scan-progress-file";
    fileEl.style.cssText =
      "font-size:11px;color:#999;max-width:320px;margin:4px auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";
    progressInfo.insertBefore(fileEl, progressText.nextSibling);
    statsEl = document.createElement("div");
    statsEl.id = "scan-progress-stats";
    statsEl.style.cssText =
      "font-size:12px;color:#666;margin-top:6px;font-variant-numeric:tabular-nums;";
    progressInfo.appendChild(statsEl);
  }

  if (progressInfo) progressInfo.style.display = "block";
  if (loadingText) loadingText.textContent = "Scanning library...";

  const PHASE_LABELS = {
    discovering: "Discovering files",
    importing: "Importing books",
    checking_nas: "Checking NAS",
    scanning_nas: "Scanning NAS",
    committing: "Committing",
    finalizing: "Finalizing",
    done: "Done",
    failed: "Failed",
    cancelled: "Cancelled",
  };

  function fmtEta(sec) {
    if (!sec || sec <= 0 || !isFinite(sec)) return "";
    if (sec < 60) return Math.ceil(sec) + "s left";
    return Math.ceil(sec / 60) + "m left";
  }
  function fmtNum(n) {
    return Number(n).toLocaleString();
  }

  // ---- Cancel button wiring --------------------------------------------
  let cancelling = false;
  if (cancelBtn) {
    cancelBtn.style.display = "inline-block";
    cancelBtn.classList.remove("disabled");
    cancelBtn.textContent = "Cancel scan";
    cancelBtn.onclick = async () => {
      if (cancelling) return;
      cancelling = true;
      cancelBtn.classList.add("disabled");
      cancelBtn.textContent = "Cancelling...";
      try {
        await apiPost(`/api/library/scan-cancel/${scanId}`);
      } catch (e) {
        cancelling = false;
        cancelBtn.classList.remove("disabled");
        cancelBtn.textContent = "Cancel scan";
        showNotification("Could not cancel scan", "error");
      }
    };
  }

  const evtSource = new EventSource(`/api/library/scan-progress/${scanId}`);

  evtSource.onmessage = (event) => {
    try {
      const p = JSON.parse(event.data);
      const phase = p.phase || "";
      const known = p.total_found > 0;

      if (phaseEl)
        phaseEl.textContent = PHASE_LABELS[phase] || phase || "Scanning";

      let pct = 0;
      if (known) {
        pct = Math.min(100, Math.round((p.processed / p.total_found) * 100));
        progressText.textContent = `${fmtNum(p.processed)} / ${fmtNum(p.total_found)} files — ${fmtNum(p.imported)} added, ${fmtNum(p.skipped)} skipped`;
        if (progressFill) {
          progressFill.style.width = pct + "%";
          progressFill.classList.remove("indeterminate");
        }
      } else {
        progressText.textContent = `Found ${fmtNum(p.processed)} files...`;
        pct = null; // unknown — show shimmer instead of a fake number
        if (progressFill) {
          progressFill.style.width = "100%";
          progressFill.classList.add("indeterminate");
        }
      }
      if (pctEl) pctEl.textContent = pct === null ? "…" : pct + "%";

      if (fileEl) {
        fileEl.textContent = p.current_file ? `📄 ${p.current_file}` : "";
        fileEl.title = p.current_file || "";
      }
      if (statsEl) {
        const bits = [];
        if (p.elapsed) bits.push(`${Number(p.elapsed).toFixed(0)}s`);
        if (p.rate) bits.push(`${p.rate}/s`);
        if (known && p.eta) bits.push(fmtEta(p.eta));
        if (p.errors) bits.push(`${p.errors} err`);
        statsEl.textContent = bits.join("  ·  ");
      }

      // Reflect backend cancel acknowledgement in the button.
      if (cancelBtn && p.cancel_requested && p.status === "running") {
        cancelBtn.classList.add("disabled");
        cancelBtn.textContent = "Cancelling...";
      }

      if (p.status === "completed") {
        evtSource.close();
        _resetScanOverlay();
        if (progressInfo) progressInfo.style.display = "none";
        hideLoading();
        showNotification(
          `Scan complete: ${fmtNum(p.imported)} added, ${fmtNum(p.skipped)} skipped, ${p.errors} errors`,
          "success",
        );
        loadBooks();
      } else if (p.status === "failed") {
        evtSource.close();
        _resetScanOverlay();
        if (progressInfo) progressInfo.style.display = "none";
        hideLoading();
        showError(`Scan failed: ${p.message}`);
      } else if (p.status === "cancelled") {
        evtSource.close();
        _resetScanOverlay();
        if (progressInfo) progressInfo.style.display = "none";
        hideLoading();
        showNotification(
          `Scan cancelled — ${fmtNum(p.imported)} added before cancel, ${fmtNum(p.skipped)} skipped`,
          "info",
        );
        loadBooks();
      }
    } catch (e) {
      console.warn("Failed to parse SSE event:", e);
    }
  };

  let erroredOnce = false;
  evtSource.onerror = () => {
    // EventSource auto-reconnects; only give up after a real failure to avoid
    // abandoning a live scan on a transient blip.
    if (!erroredOnce) {
      erroredOnce = true;
      return;
    }
    evtSource.close();
    _resetScanOverlay();
    if (progressInfo) progressInfo.style.display = "none";
    hideLoading();
    loadBooks();
  };
}

function _resetScanOverlay() {
  document.getElementById("loading-overlay")?.classList.remove("scanning");
  const cancelBtn = document.getElementById("scan-cancel-btn");
  if (cancelBtn) {
    cancelBtn.style.display = "none";
    cancelBtn.classList.remove("disabled");
  }
}

/**
 * Switch between upload methods
 */
function switchAddMethod(method) {
  const uploadGroup = document.getElementById("upload-method-group");
  const pathGroup = document.getElementById("path-method-group");
  const fileInput = document.getElementById("file-input");
  const pathInput = document.getElementById("file-path-input");
  const tabs = document.querySelectorAll(".add-method-tab");

  // Update tabs
  tabs.forEach((tab) => {
    if (tab.dataset.method === method) {
      tab.classList.add("active");
    } else {
      tab.classList.remove("active");
    }
  });

  if (method === "upload") {
    uploadGroup.classList.remove("hidden");
    pathGroup.classList.add("hidden");
    fileInput.required = true;
    pathInput.required = false;
  } else {
    uploadGroup.classList.add("hidden");
    pathGroup.classList.remove("hidden");
    fileInput.required = false;
    pathInput.required = true;
  }
}

/**
 * Handle file upload
 */
async function handleUpload(event) {
  event.preventDefault();
  const form = event.target;
  const method = document.querySelector(".add-method-tab.active").dataset
    .method;

  showLoading();
  closeModal("upload-modal");

  await withBusy(event.submitter, async () => {
    try {
      let book;

      if (method === "upload") {
        // Upload file — apiRequest (not apiPost): multipart must keep its
        // own content-type boundary.
        const formData = new FormData(form);
        book = await apiRequest("/api/library/upload", {
          method: "POST",
          body: formData,
        });
      } else {
        // Import from path
        const filePath = form.file_path.value;
        book = await apiPost("/api/library/import-file", {
          file_path: filePath,
        });
      }

      showNotification(`Successfully added: ${book.title}`, "success");
      loadBooks();
    } catch (error) {
      console.error("Add book error:", error);
      showError(`Failed to add book: ${error.message}`);
    } finally {
      hideLoading();
      form.reset();
    }
  });
}

/**
 * Handle directory import
 */
async function handleImport(event) {
  event.preventDefault();
  const form = event.target;
  const path = new FormData(form).get("path");

  showLoading("Starting import...");
  closeModal("import-modal");

  await withBusy(event.submitter, async () => {
    try {
      const data = await apiPost("/api/library/import-dir", { path });

      if (data.scan_id) {
        trackScanProgress(data.scan_id);
      } else {
        showNotification(
          `Import complete: ${data.imported || 0} added, ${data.skipped || 0} skipped`,
          "success",
        );
        hideLoading();
        loadBooks();
      }
    } catch (error) {
      console.error("Import error:", error);
      showError(`Import failed: ${error.message}`);
      hideLoading();
    } finally {
      form.reset();
    }
  });
}

// ============================================
// FILESYSTEM BROWSER (Local Directory Index)
// ============================================

let _fsSelectedPath = null;

/**
 * Switch between library-path import and local filesystem browser
 */
function switchImportMethod(method) {
  const tabs = document.querySelectorAll("#import-modal .add-method-tab");
  tabs.forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.method === method);
  });

  const libraryGroup = document.getElementById("import-library-group");
  const localGroup = document.getElementById("import-local-group");

  if (method === "local") {
    libraryGroup.style.display = "none";
    localGroup.style.display = "block";
    fsBrowse("/");
  } else {
    libraryGroup.style.display = "block";
    localGroup.style.display = "none";
  }
}

/**
 * Browse filesystem directory
 */
async function fsBrowse(path) {
  const browserEl = document.getElementById("fs-browser");
  const pathInput = document.getElementById("fs-path-input");

  if (!path || path.trim() === "") path = "/";
  pathInput.value = path;

  browserEl.innerHTML =
    '<div style="padding:12px;color:var(--text-secondary,#999);font-size:13px;">Loading...</div>';

  try {
    const dirs = await apiGet(
      `/api/library/browse-fs?path=${encodeURIComponent(path)}`,
    );

    let html = "";
    // Parent directory link (if not at root)
    const parentDir = path.replace(/\/[^/]+$/, "") || "/";
    if (path !== "/") {
      html += `<div class="fs-dir-item" onclick="fsBrowse('${escapeAttr(parentDir)}')" title="${escapeHtml(parentDir)}">
                <span class="fs-dir-icon">&#x25B2;</span>
                <span style="flex:1;color:var(--text-secondary,#999);">..</span>
            </div>`;
    }

    if (dirs.length === 0) {
      html +=
        '<div style="padding:12px;color:var(--text-secondary,#999);font-size:13px;">No subdirectories found</div>';
    }

    dirs.forEach((d) => {
      const icon = d.permission_denied ? "&#x1F512;" : "&#x1F4C1;";
      const dimClass = d.permission_denied ? "fs-dir-locked" : "";
      const navHandler = d.permission_denied
        ? ""
        : `ondblclick="fsBrowse('${escapeAttr(d.path)}')"`;
      html += `<div class="fs-dir-item ${dimClass}" ${navHandler} title="${escapeHtml(d.path)}">
                <span class="fs-dir-icon">${icon}</span>
                <span style="flex:1;" onclick="fsSelect('${escapeAttr(d.path)}', this)">${escapeHtml(d.name)}</span>
                ${d.has_subdirs ? '<span style="color:var(--text-secondary,#999);font-size:11px;">&#x25B6;</span>' : ""}
            </div>`;
    });

    browserEl.innerHTML = html;
  } catch (e) {
    console.error("FS browse error:", e);
    browserEl.innerHTML = `<div style="padding:12px;color:#f87171;font-size:13px;">${escapeHtml(e.message || "Failed to browse filesystem")}</div>`;
  }
}

/**
 * Select a directory for indexing (single click)
 */
function fsSelect(path, el) {
  _fsSelectedPath = path;

  // Highlight selected
  document
    .querySelectorAll(".fs-dir-item")
    .forEach((i) => i.classList.remove("fs-dir-selected"));
  el.closest(".fs-dir-item").classList.add("fs-dir-selected");

  // Update display
  document.getElementById("fs-selected-path").textContent = `Selected: ${path}`;
  document.getElementById("fs-index-btn").disabled = false;
}

/**
 * Navigate into a directory (double click) — alias for fsBrowse
 */

/**
 * Index the selected local directory
 */
async function fsIndexSelected() {
  if (!_fsSelectedPath) {
    showNotification("Select a directory first", "error");
    return;
  }

  showLoading("Indexing directory...");
  closeModal("import-modal");

  await withBusy(document.getElementById("fs-index-btn"), async () => {
    try {
      const data = await apiPost("/api/library/index-local-dir", {
        path: _fsSelectedPath,
      });

      if (data.scan_id) {
        trackScanProgress(data.scan_id);
      } else {
        showNotification(`Index complete`, "success");
        hideLoading();
        loadBooks();
      }
    } catch (error) {
      console.error("Index error:", error);
      showError(`Index failed: ${error.message}`);
      hideLoading();
    }
  });
}

/**
 * File input display update
 */
function initializeFileInput() {
  const fileInput = document.getElementById("file-input");
  const fileDisplay = document.getElementById("file-input-display");
  const fileText = document.getElementById("file-input-text");

  fileInput.addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) {
      fileDisplay.classList.add("has-file");
      fileText.textContent = file.name;
    } else {
      fileDisplay.classList.remove("has-file");
      fileText.textContent = "Drop file here or click to browse";
    }
  });
}

/**
 * Drag-and-drop upload onto the library grid.
 * One POST /api/library/upload per file; the endpoint indexes the uploaded
 * path without copying. Unsupported extensions are rejected per file.
 */
const DND_SUPPORTED_EXTS = [".epub", ".pdf", ".mobi"];

let _dndDepth = 0;

function initializeDragDrop() {
  const overlay = document.getElementById("drop-overlay");
  if (!overlay) return;

  // Dropping a file anywhere else would navigate the tab away — swallow it.
  ["dragover", "drop"].forEach((type) =>
    document.addEventListener(type, (e) => e.preventDefault()),
  );

  const gridHost = document.querySelector(".book-grid-container");
  if (!gridHost) return;

  gridHost.addEventListener("dragenter", (e) => {
    e.preventDefault();
    _dndDepth++;
    overlay.classList.remove("hidden");
  });
  gridHost.addEventListener("dragover", (e) => e.preventDefault());
  gridHost.addEventListener("dragleave", (e) => {
    e.preventDefault();
    if (--_dndDepth <= 0) {
      _dndDepth = 0;
      overlay.classList.add("hidden");
    }
  });
  gridHost.addEventListener("drop", (e) => {
    e.preventDefault();
    _dndDepth = 0;
    overlay.classList.add("hidden");
    handleDroppedFiles(e.dataTransfer?.files);
  });
}

async function handleDroppedFiles(files) {
  if (!files || !files.length) return;
  const supported = [...files].filter((f) =>
    DND_SUPPORTED_EXTS.some((ext) => f.name.toLowerCase().endsWith(ext)),
  );
  const rejected = files.length - supported.length;
  if (rejected > 0) {
    showNotification(
      `${rejected} file${rejected > 1 ? "s" : ""} skipped — only EPUB, PDF and MOBI are supported`,
      "error",
    );
  }

  let added = 0;
  for (const file of supported) {
    showTopProgress();
    try {
      const formData = new FormData();
      formData.append("file", file);
      // apiRequest (not apiPost): multipart must keep its own boundary.
      const book = await apiRequest("/api/library/upload", {
        method: "POST",
        body: formData,
      });
      added++;
      showNotification(`Successfully added: ${book.title}`, "success");
    } catch (error) {
      console.error(`Drop upload failed for ${file.name}:`, error);
      showNotification(`${file.name}: ${error.message}`, "error");
    }
  }
  hideTopProgress();
  if (added > 0) loadBooks();
}

/**
 * Surface a notice when arriving from a Calibre-Web "Read" deep link that could
 * not open the reader (spec 013). The reverse proxy rewrites Calibre-Web's
 * /read/<id> to /calibre/launch, which 302s here with a query param when the
 * Calibre book isn't imported yet (calibre_pending) or is hidden in eLM
 * (calibre_hidden). The param is stripped after showing so a refresh won't repeat.
 */
function initializeCalibreDeepLinkNotice() {
  const urlParams = new URLSearchParams(window.location.search);
  const pending = urlParams.get("calibre_pending");
  const hidden = urlParams.has("calibre_hidden");

  if (pending === null && !hidden) return;

  urlParams.delete("calibre_pending");
  urlParams.delete("calibre_hidden");
  const clean = urlParams.toString();
  window.history.replaceState({}, document.title, clean ? `/?${clean}` : "/");

  // Routed through the shared toast so it follows the active theme.
  if (hidden) {
    showNotification(
      "Book is hidden — the book you tried to open is hidden in eLibrary Manager.",
      "warning",
      8000,
    );
  } else {
    showNotification(
      "Calibre book not imported — this Calibre book isn’t in your eLM library yet. Run a Calibre import, or open Settings → Calibre.",
      "warning",
      8000,
    );
  }
}
