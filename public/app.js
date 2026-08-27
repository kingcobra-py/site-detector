const form = document.querySelector("#detect-form");
const input = document.querySelector("#urls");
const urlFile = document.querySelector("#url-file");
const uploadLine = document.querySelector("#upload-line");
const threadsInput = document.querySelector("#threads");
const unlimitedThreads = document.querySelector("#unlimited-threads");
const submit = document.querySelector("#submit");
const stopBtn = document.querySelector("#stop");
const statusEl = document.querySelector("#status");
const resultEl = document.querySelector("#result");

const GROUP_ORDER = [
  "digital_goods",
  "esim",
  "clothing",
  "hosting",
  "proxies",
  "gambling",
  "donation",
  "unknown",
  "failed",
];

let activeFilter = null;
let currentJob = null;
let pollTimer = null;
let itemOffset = 0;
let shotObjectUrl = null;

const shotModal = document.querySelector("#shot-modal");
const shotImage = document.querySelector("#shot-image");
const shotStatus = document.querySelector("#shot-status");
const shotCaption = document.querySelector("#shot-caption");

function closeScreenshot() {
  if (!shotModal) return;
  shotModal.hidden = true;
  shotModal.classList.add("hidden");
  shotImage?.classList.remove("visible");
  if (shotObjectUrl) {
    URL.revokeObjectURL(shotObjectUrl);
    shotObjectUrl = null;
  }
}

async function openScreenshot(jobId, url, button) {
  if (!shotModal || !jobId || !url) return;
  setRowChecked(url, true);
  fetch(`/api/jobs/${jobId}/check`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, checked: true }),
  }).catch(() => {});
  const previous = button?.textContent;
  if (button) {
    button.disabled = true;
    button.textContent = "Loading…";
  }
  shotModal.hidden = false;
  shotModal.classList.remove("hidden");
  shotImage.classList.remove("visible");
  shotImage.removeAttribute("src");
  shotCaption.textContent = url;
  shotStatus.textContent = "Taking screenshot…";
  try {
    const response = await fetch(
      `/api/jobs/${jobId}/screenshot?url=${encodeURIComponent(url)}`,
    );
    if (!response.ok) {
      const payload = await readJson(response).catch(() => ({}));
      throw new Error(payload.error || "Could not capture that screenshot");
    }
    const blob = await response.blob();
    if (shotObjectUrl) URL.revokeObjectURL(shotObjectUrl);
    shotObjectUrl = URL.createObjectURL(blob);
    shotImage.src = shotObjectUrl;
    shotImage.classList.add("visible");
    shotStatus.textContent = "Click the image area, then Close when you are done.";
  } catch (error) {
    shotStatus.textContent = error.message;
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = previous || "Screenshot";
    }
  }
}

function setRowChecked(url, checked) {
  resultEl.querySelectorAll(".hit").forEach((row) => {
    const box = row.querySelector("[data-check]");
    if (!box || box.dataset.check !== url) return;
    box.checked = checked;
    row.classList.toggle("checked", checked);
    const label = row.querySelector(".review-label");
    if (label) label.textContent = checked ? "Checked" : "Not checked";
  });
  if (Array.isArray(resultEl._items)) {
    resultEl._items = resultEl._items.map((item) => {
      const match = item.requestedUrl === url || item.finalUrl === url;
      return match ? { ...item, checked } : item;
    });
  }
}

function showStatus(message, isError = false) {
  statusEl.classList.remove("hidden");
  statusEl.classList.toggle("error", isError);
  statusEl.textContent = message;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function threadCount() {
  if (unlimitedThreads?.checked) return 0;
  const n = Number(threadsInput.value);
  if (!Number.isFinite(n) || n < 1) return 8;
  return Math.round(n);
}

unlimitedThreads?.addEventListener("change", () => {
  threadsInput.disabled = unlimitedThreads.checked;
});

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function setUploadLine(text, isError = false) {
  if (!uploadLine) return;
  uploadLine.textContent = text;
  uploadLine.classList.toggle("error", Boolean(isError));
}

urlFile?.addEventListener("change", () => {
  const file = urlFile.files?.[0];
  if (!file) {
    setUploadLine("No file selected");
    return;
  }
  setUploadLine(`Ready to upload ${file.name} · ${formatBytes(file.size)}`);
});

function uploadErrorMessage(error) {
  if (error?.name === "TypeError" || /failed to fetch|networkerror|load failed/i.test(String(error?.message || ""))) {
    return "The 200k list did not reach the server. Upload a .txt file instead of pasting, keep it under 250 MB, and try again.";
  }
  return error?.message || "Could not start scan";
}

function postJob(body, { onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/jobs?threads=${encodeURIComponent(threadCount())}`);
    xhr.setRequestHeader("Content-Type", "text/plain");
    if (onProgress && xhr.upload) {
      xhr.upload.onprogress = (event) => {
        onProgress({
          loaded: event.loaded,
          total: event.lengthComputable ? event.total : 0,
        });
      };
      xhr.upload.onload = () => {
        onProgress({ loaded: body?.size || body?.length || 0, total: body?.size || body?.length || 0, done: true });
      };
    }
    xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
    xhr.onerror = () => reject(new TypeError("Failed to fetch"));
    xhr.onabort = () => reject(new Error("Upload cancelled"));
    xhr.send(body);
  });
}

function setCounts(counts, failed = 0) {
  const merged = { ...counts, failed };
  document.querySelectorAll("[data-count]").forEach((el) => {
    el.textContent = String(merged?.[el.dataset.count] || 0);
  });
  document.querySelectorAll(".chip").forEach((chip) => {
    const id = chip.dataset.group;
    const n = merged?.[id] || 0;
    chip.classList.toggle("active", n > 0);
    chip.classList.toggle("selected", activeFilter === id);
    chip.classList.toggle("dim", Boolean(activeFilter) && activeFilter !== id);
    chip.style.setProperty("--match", `var(--${id})`);
  });
}

function canResume(job) {
  return Boolean(job && job.status !== "running" && job.status !== "queued" && job.status !== "stopping" && job.processed < job.queued);
}

function setRunning(running, job = currentJob) {
  submit.disabled = running;
  const resume = !running && canResume(job);
  stopBtn.classList.toggle("idle", !running && !resume);
  stopBtn.textContent = running ? "Stop" : resume ? "Resume" : "Stop";
}

async function readJson(response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("The server sent a web page instead of results. Refresh and try again.");
  }
}

async function copyText(text) {
  const value = String(text || "");
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // HTTP pages and some browsers block clipboard after a fetch.
    }
  }
  const area = document.createElement("textarea");
  area.value = value;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "-9999px";
  document.body.appendChild(area);
  area.focus();
  area.select();
  area.setSelectionRange(0, area.value.length);
  const ok = document.execCommand("copy");
  area.remove();
  if (!ok) throw new Error("Copy failed");
}

async function copyJobUrls(jobId, group, button) {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = "Copying…";
  try {
    const query = group ? `?group=${encodeURIComponent(group)}` : "";
    const response = await fetch(`/api/jobs/${jobId}/urls${query}`);
    const text = await response.text();
    if (!response.ok) {
      let message = "Could not load URLs";
      try {
        message = JSON.parse(text).error || message;
      } catch {
        // keep default
      }
      throw new Error(message);
    }
    const lines = text.split(/\r?\n/).filter(Boolean);
    if (!lines.length) {
      button.textContent = "No URLs";
      setTimeout(() => {
        button.textContent = original;
        button.disabled = false;
      }, 1400);
      return;
    }
    await copyText(lines.join("\n"));
    button.textContent = `Copied ${lines.length}`;
    setTimeout(() => {
      button.textContent = original;
      button.disabled = false;
    }, 1400);
  } catch (error) {
    button.textContent = error.message === "Copy failed" ? "Copy failed" : "Copy failed";
    showStatus(error.message || "Could not copy URLs", true);
    setTimeout(() => {
      button.textContent = original;
      button.disabled = false;
    }, 1800);
  }
}

function renderJob(job, page) {
  currentJob = job;
  setCounts(job.counts, job.failed);
  setRunning(job.status === "running" || job.status === "queued" || job.status === "stopping", job);

  const stalled = job.processed < job.queued && job.status !== "running" && job.status !== "queued" && job.status !== "stopping";
  const label =
    job.status === "running"
      ? `Scanning ${job.processed} / ${job.queued} with ${job.threads} threads. Results stay on this site.`
      : job.status === "stopping"
        ? `Stopping… ${job.processed} / ${job.queued} saved.`
        : job.status === "stopped"
          ? `Stopped. ${job.ok} grouped · ${job.failed} failed · ${job.processed} / ${job.queued} saved. Click Resume to continue.`
          : stalled
            ? `Scan stalled at ${job.processed} / ${job.queued}. Click Resume to continue from where it left off.`
            : job.status === "done"
              ? `Done. ${job.ok} grouped · ${job.failed} failed · ${job.processed} total. Results are saved on the server.`
              : `${job.status}. ${job.processed} / ${job.queued}`;
  showStatus(job.error || label, Boolean(job.error));

  const filter = activeFilter;
  const failedFilter = filter === "failed";
  const items = page?.items || [];
  const errors = failedFilter ? page?.errors || items : !filter ? page?.errors || [] : [];
  const groupMeta = (job.groups || []).find((group) => group.id === filter);
  const shown = failedFilter ? job.failed : filter ? groupMeta?.count || items.length : job.ok;

  const allowShot = filter && filter !== "unknown" && filter !== "failed";
  const rows = items
    .map((item) => {
      const href = escapeHtml(item.finalUrl || item.requestedUrl);
      const title = escapeHtml(item.title || item.hostname || "Untitled page");
      const url = escapeHtml(item.finalUrl || item.requestedUrl);
      const shotUrl = escapeHtml(item.requestedUrl || item.finalUrl);
      const checked = Boolean(item.checked);
      const shot = allowShot
        ? `<button type="button" class="shot" data-shot="${shotUrl}">Screenshot</button>`
        : "";
      const review = allowShot
        ? `<label class="review">
            <input type="checkbox" data-check="${shotUrl}" ${checked ? "checked" : ""} />
            <span class="review-label">${checked ? "Checked" : "Not checked"}</span>
          </label>`
        : "";
      return `<li class="hit${checked ? " checked" : ""}">
        ${review}
        <div class="hit-main">
          <a href="${href}" target="_blank" rel="noreferrer">${title}</a>
          <span class="meta">${url}${item.confidence ? ` · ${item.confidence}%` : ""}</span>
        </div>
        ${shot}
      </li>`;
    })
    .join("");

  const errorRows = errors
    .map(
      (item) =>
        `<li><span>${escapeHtml(item.url)}</span><span class="meta">${escapeHtml(item.error)}</span></li>`,
    )
    .join("");

  const more =
    filter && (page?.total || 0) > items.length + (page?.offset || 0)
      ? `<button type="button" class="copy" id="more">Show more</button>`
      : "";

  resultEl.classList.remove("hidden");
  resultEl.innerHTML = `
    <div class="result-bar">
      <p class="meta">${job.ok} grouped · ${job.failed} failed · ${job.processed} / ${job.queued} scanned</p>
      <button type="button" class="copy" id="copy-all">Copy all URLs</button>
    </div>
    ${
      failedFilter
        ? `<article class="bucket error-bucket" data-group="failed">
            <header>
              <h2>Failed (${job.failed})</h2>
              <div class="buttons">
                <button type="button" class="copy" data-copy="failed">Copy URLs</button>
                <button type="button" class="stop" id="clear-failed">Clear failed</button>
              </div>
            </header>
            <p class="meta">Showing ${errors.length} of ${job.failed}. Clear removes them from this scan.</p>
            <ol>${
              errors
                .map(
                  (item) =>
                    `<li><span>${escapeHtml(item.url || item.requestedUrl)}</span><span class="meta">${escapeHtml(item.error || "")}</span></li>`,
                )
                .join("") || "<li class='meta'>No failed URLs.</li>"
            }</ol>
            ${more}
          </article>`
        : filter
          ? `<article class="bucket" data-group="${escapeHtml(filter)}">
            <header>
              <h2><span class="dot"></span>${escapeHtml(groupMeta?.label || filter)}</h2>
              <button type="button" class="copy" data-copy="${escapeHtml(filter)}">Copy group URLs</button>
            </header>
            <p class="meta">Showing ${items.length} of ${shown}, highest confidence first. Screenshot a site to mark it Checked. Others stay Not checked.</p>
            <ol>${rows || "<li class='meta'>No URLs in this group yet.</li>"}</ol>
            ${more}
          </article>`
          : `<p class="meta">Tap a group above to list its URLs. Tap Failed to review or clear load errors.</p>`
    }
  `;

  resultEl.querySelectorAll("[data-shot]").forEach((button) => {
    button.addEventListener("click", () => openScreenshot(job.id, button.dataset.shot, button));
  });

  resultEl.querySelectorAll("[data-check]").forEach((box) => {
    box.addEventListener("change", async () => {
      const url = box.dataset.check;
      const checked = box.checked;
      setRowChecked(url, checked);
      try {
        await fetch(`/api/jobs/${job.id}/check`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url, checked }),
        });
      } catch {
        // keep the local check even if the save fails
      }
    });
  });

  resultEl.querySelector("#copy-all")?.addEventListener("click", (event) => {
    copyJobUrls(job.id, null, event.currentTarget);
  });

  resultEl.querySelector("[data-copy]")?.addEventListener("click", (event) => {
    copyJobUrls(job.id, event.currentTarget.dataset.copy || filter, event.currentTarget);
  });

  resultEl.querySelector("#more")?.addEventListener("click", () => {
    itemOffset += 200;
    loadItems(job.id, filter, itemOffset, true);
  });

  resultEl.querySelector("#clear-failed")?.addEventListener("click", async () => {
    const response = await fetch(`/api/jobs/${job.id}/clear-failed`, { method: "POST" });
    const next = await readJson(response);
    if (!response.ok) {
      showStatus(next.error || "Could not clear failed URLs", true);
      return;
    }
    activeFilter = null;
    await refreshJob(next.id);
    showStatus(`Cleared failed URLs. ${next.ok} grouped results remain.`);
  });
}

async function loadItems(jobId, group, offset = 0, append = false) {
  if (!group) {
    renderJob(currentJob, { items: [], errors: [] });
    return;
  }
  const response = await fetch(
    `/api/jobs/${jobId}/items?group=${encodeURIComponent(group)}&offset=${offset}&limit=200`,
  );
  const page = await readJson(response);
  if (append && currentJob) {
    page.items = [...(resultEl._items || []), ...page.items];
    page.offset = 0;
  }
  resultEl._items = page.items;
  renderJob(currentJob, page);
}

async function refreshJob(id) {
  const response = await fetch(id ? `/api/jobs/${id}` : "/api/jobs/latest");
  if (response.status === 404) return null;
  const job = await readJson(response);
  if (!response.ok) throw new Error(job.error || "Could not load scan");
  currentJob = job;
  if (activeFilter) {
    await loadItems(job.id, activeFilter, 0, false);
  } else {
    const errors = await fetch(`/api/jobs/${job.id}/items?limit=30`);
    const page = errors.ok ? await readJson(errors) : { items: [], errors: [] };
    renderJob(job, { items: [], errors: page.errors || [] });
  }
  return job;
}

function startPolling(id) {
  clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    try {
      const job = await refreshJob(id);
      if (!job || (job.status !== "running" && job.status !== "queued" && job.status !== "stopping")) {
        clearInterval(pollTimer);
        setRunning(false);
      }
    } catch (error) {
      showStatus(error.message, true);
    }
  }, 1500);
}

document.querySelectorAll(".chip").forEach((chip) => {
  chip.addEventListener("click", async () => {
    const id = chip.dataset.group;
    activeFilter = activeFilter === id ? null : id;
    itemOffset = 0;
    if (!currentJob) return;
    setCounts(currentJob.counts, currentJob.failed);
    if (activeFilter) await loadItems(currentJob.id, activeFilter, 0, false);
    else await refreshJob(currentJob.id);
  });
});

stopBtn.addEventListener("click", async () => {
  try {
    let id = currentJob?.id;
    if (!id) {
      const latest = await fetch("/api/jobs/latest");
      if (latest.ok) id = (await readJson(latest)).id;
    }
    if (!id) {
      showStatus("No scan is running.", true);
      return;
    }
    if (canResume(currentJob)) {
      showStatus("Resuming the saved scan…");
      const response = await fetch(`/api/jobs/${id}/resume`, { method: "POST" });
      const job = await readJson(response);
      if (!response.ok) throw new Error(job.error || "Could not resume");
      renderJob(job, { items: [], errors: [] });
      startPolling(job.id);
      return;
    }
    showStatus("Stopping… cancelling in-flight checks.");
    const response = await fetch(`/api/jobs/${id}/stop`, { method: "POST" });
    const job = await readJson(response);
    if (!response.ok) throw new Error(job.error || "Could not stop");
    clearInterval(pollTimer);
    renderJob(job, { items: [], errors: [] });
    setRunning(false, job);
    showStatus(`Stopped. ${job.ok} grouped · ${job.failed} failed · ${job.processed} saved. Click Resume to continue.`);
  } catch (error) {
    showStatus(error.message, true);
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  activeFilter = null;
  itemOffset = 0;
  const file = urlFile?.files?.[0];
  const pasted = input?.value?.trim() || "";
  if (!file && !pasted) {
    showStatus("Paste URLs or upload a .txt list first.", true);
    return;
  }
  setRunning(true);
  if (file) {
    setUploadLine(`Uploading ${file.name} · 0 B / ${formatBytes(file.size)} · 0%`);
    showStatus(`Uploading ${file.name}…`);
  } else {
    setUploadLine("Sending pasted URLs…");
    showStatus("Starting a server scan. This stays on the site even if you close the tab.");
  }

  try {
    const response = await postJob(file || pasted, {
      onProgress: ({ loaded, total, done }) => {
        const size = total || file?.size || loaded;
        const percent = size ? Math.min(100, Math.round((loaded / size) * 100)) : 0;
        if (file) {
          setUploadLine(
            done || percent >= 100
              ? `Uploaded ${file.name} · ${formatBytes(size)} · 100% · starting scan…`
              : `Uploading ${file.name} · ${formatBytes(loaded)} / ${formatBytes(size)} · ${percent}%`,
          );
        } else {
          setUploadLine(`Sending pasted URLs · ${formatBytes(loaded)}`);
        }
      },
    });
    let job;
    try {
      job = JSON.parse(response.text);
    } catch {
      throw new Error("The server sent a web page instead of results. Refresh and try again.");
    }
    if (response.status < 200 || response.status >= 300) throw new Error(job.error || "Could not start scan");
    if (urlFile) urlFile.value = "";
    setUploadLine(file ? `Uploaded ${file.name} · ${formatBytes(file.size)} · 100%` : "Paste sent");
    renderJob(job, { items: [], errors: [] });
    startPolling(job.id);
  } catch (error) {
    setRunning(false);
    setUploadLine(uploadErrorMessage(error), true);
    showStatus(uploadErrorMessage(error), true);
  }
});

refreshJob()
  .then((job) => {
    if (job && (job.status === "running" || job.status === "queued" || job.status === "stopping")) {
      startPolling(job.id);
    }
  })
  .catch(() => {});

document.querySelector("#shot-close")?.addEventListener("click", closeScreenshot);
shotModal?.addEventListener("click", (event) => {
  if (event.target === shotModal) closeScreenshot();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && shotModal && !shotModal.hidden) closeScreenshot();
});
