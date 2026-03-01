/**
 * tracker.js — Job application tracker UI controller.
 *
 * Communicates with the background service worker via FP_BG messages to
 * read/write job records. Never calls chrome.storage directly.
 */

const STATUSES = ["applied", "interviewing", "offer", "rejected", "archived"];

const $ = (sel) => document.querySelector(sel);

// ── Background messaging helpers ──────────────────────────────────────────────

async function bgAction(action, payload = {}) {
  return chrome.runtime.sendMessage({ type: "FP_BG", action, payload });
}

// ── Relative time formatting ───────────────────────────────────────────────────

function timeAgo(ts) {
  const diff = Date.now() - ts;
  const d = Math.floor(diff / (1000 * 60 * 60 * 24));
  if (d === 0) return "today";
  if (d === 1) return "yesterday";
  if (d < 7)  return `${d} days ago`;
  const w = Math.floor(d / 7);
  if (w < 5)  return `${w}w ago`;
  const mo = Math.floor(d / 30);
  return `${mo}mo ago`;
}

// ── Favicon URL ───────────────────────────────────────────────────────────────

function faviconUrl(url) {
  try {
    const hostname = new URL(url).hostname;
    return `https://www.google.com/s2/favicons?sz=32&domain=${hostname}`;
  } catch {
    return "";
  }
}

// ── Build a job card DOM element ──────────────────────────────────────────────

function buildCard(job) {
  const card = document.createElement("div");
  card.className = "job-card";
  card.dataset.id = job.id;

  const favicon = faviconUrl(job.url);

  const otherStatuses = STATUSES.filter((s) => s !== job.status);
  const statusOptions = otherStatuses
    .map((s) => `<option value="${s}">${s.charAt(0).toUpperCase() + s.slice(1)}</option>`)
    .join("");

  card.innerHTML = `
    <div class="card-top">
      ${favicon ? `<img class="company-favicon" src="${favicon}" alt="" onerror="this.style.display='none'" />` : ""}
      <span class="company-name" title="${job.company}">${job.company}</span>
    </div>
    <div class="role-title" title="${job.role}">${job.role}</div>
    <div class="card-meta">
      <span class="platform-badge">${job.platform}</span>
      <span class="date-label">${timeAgo(job.appliedAt)}</span>
    </div>
    <div class="card-actions">
      <select class="move-select" aria-label="Move to status">
        <option value="">→ Move to…</option>
        ${statusOptions}
      </select>
      <button class="btn small danger del-btn" title="Delete">✕</button>
    </div>
  `;

  // Move handler
  card.querySelector(".move-select").addEventListener("change", async (e) => {
    const newStatus = e.target.value;
    if (!newStatus) return;
    await bgAction("UPDATE_JOB", { id: job.id, status: newStatus });
    await render();
  });

  // Delete handler
  card.querySelector(".del-btn").addEventListener("click", async () => {
    await bgAction("DELETE_JOB", { id: job.id });
    await render();
  });

  return card;
}

// ── Render the board ──────────────────────────────────────────────────────────

async function render() {
  const [jobsRes, statsRes] = await Promise.all([
    bgAction("GET_JOBS"),
    bgAction("GET_JOB_STATS")
  ]);

  const jobs  = jobsRes?.jobs  || [];
  const stats = statsRes?.stats || { totalApplied: 0, thisWeek: 0, interviewing: 0, responseRate: 0 };

  // Update stats bar
  $("#statTotal").textContent        = stats.totalApplied;
  $("#statWeek").textContent         = stats.thisWeek;
  $("#statInterviewing").textContent = stats.interviewing;
  $("#statResponse").textContent     = `${stats.responseRate}%`;

  // Group jobs by status
  const byStatus = {};
  for (const s of STATUSES) byStatus[s] = [];
  for (const job of jobs) {
    if (byStatus[job.status]) byStatus[job.status].push(job);
  }

  // Render each column
  for (const status of STATUSES) {
    const col   = $(`#col-${status}`);
    const count = $(`#cnt-${status}`);
    const group = byStatus[status] || [];

    count.textContent = group.length;
    col.innerHTML = "";

    if (group.length === 0) {
      col.innerHTML = `<div class="empty-state">No applications here yet</div>`;
    } else {
      for (const job of group) {
        col.appendChild(buildCard(job));
      }
    }
  }
}

// ── Add manually modal ────────────────────────────────────────────────────────

function openModal() {
  $("#m-company").value  = "";
  $("#m-role").value     = "";
  $("#m-url").value      = "";
  $("#m-platform").value = "Generic";
  $("#addModal").classList.add("open");
  $("#m-company").focus();
}

function closeModal() {
  $("#addModal").classList.remove("open");
}

async function saveManual() {
  const company  = $("#m-company").value.trim();
  const role     = $("#m-role").value.trim();
  if (!company) { $("#m-company").focus(); return; }

  await bgAction("RECORD_JOB", {
    company,
    role: role || "Unknown",
    url:      $("#m-url").value.trim(),
    platform: $("#m-platform").value,
    fieldsFilledCount: 0
  });
  closeModal();
  await render();
}

// ── Init ──────────────────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", async () => {
  await render();

  $("#btnAddManually").addEventListener("click", openModal);
  $("#btnModalCancel").addEventListener("click", closeModal);
  $("#btnModalSave").addEventListener("click", saveManual);

  // Close modal on overlay click
  $("#addModal").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeModal();
  });

  // Close modal on Escape
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeModal();
  });
});
