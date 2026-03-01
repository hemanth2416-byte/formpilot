/**
 * jobStore.js — Persistent job application tracker.
 *
 * Stores job application records in chrome.storage.local under the key
 * 'formpilot_jobs_v1'. Each record is appended automatically after a
 * successful fill (called from background.js FILL_ACTIVE_PROFILE).
 *
 * ⚠️  BACKGROUND ONLY — calls chrome.storage and must never be imported
 *     by content scripts. Tracker page accesses data via BG_ACTIONS messages.
 *
 * Job record shape:
 * {
 *   id:               string,   // crypto.randomUUID()
 *   company:          string,
 *   role:             string,
 *   url:              string,
 *   platform:         string,   // adapter name: "Workday"|"Greenhouse"|etc|"Generic"
 *   appliedAt:        number,   // Date.now()
 *   status:           "applied"|"interviewing"|"offer"|"rejected"|"archived",
 *   fieldsFilledCount:number,
 *   notes:            string
 * }
 */

const JOBS_KEY = "formpilot_jobs_v1";
export { calculateMinutesSaved } from "./timeUtils.js";

// ── Storage helpers ───────────────────────────────────────────────────────────

async function readAll() {
  try {
    const r = await chrome.storage.local.get(JOBS_KEY);
    return Array.isArray(r[JOBS_KEY]) ? r[JOBS_KEY] : [];
  } catch {
    return [];
  }
}

async function writeAll(jobs) {
  await chrome.storage.local.set({ [JOBS_KEY]: jobs });
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Records a new job application.
 *
 * @param {{ company:string, role:string, url:string, platform:string, fieldsFilledCount:number }} data
 * @returns {Promise<object>} The saved record.
 */
export async function recordApplication(data) {
  const jobs = await readAll();
  const record = {
    id:               crypto.randomUUID(),
    company:          String(data.company   || "Unknown").trim(),
    role:             String(data.role      || "Unknown").trim(),
    url:              String(data.url       || "").trim(),
    platform:         String(data.platform  || "Generic").trim(),
    appliedAt:        Date.now(),
    status:           "applied",
    fieldsFilledCount: Number(data.fieldsFilledCount || 0),
    notes:            ""
  };
  jobs.push(record);
  await writeAll(jobs);
  return record;
}

/**
 * Returns all stored job application records, newest first.
 *
 * @returns {Promise<Array>}
 */
export async function getApplications() {
  const jobs = await readAll();
  return [...jobs].sort((a, b) => b.appliedAt - a.appliedAt);
}

/**
 * Updates the status of a job application by id.
 * Valid statuses: "applied" | "interviewing" | "offer" | "rejected" | "archived"
 *
 * @param {string} id
 * @param {string} status
 * @returns {Promise<void>}
 */
export async function updateStatus(id, status) {
  const VALID = new Set(["applied", "interviewing", "offer", "rejected", "archived"]);
  if (!VALID.has(status)) throw new Error(`Invalid status: ${status}`);
  const jobs = await readAll();
  const idx = jobs.findIndex((j) => j.id === id);
  if (idx === -1) return;
  jobs[idx] = { ...jobs[idx], status };
  await writeAll(jobs);
}

/**
 * Deletes a job application record by id.
 *
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function deleteApplication(id) {
  const jobs = await readAll();
  await writeAll(jobs.filter((j) => j.id !== id));
}

/**
 * Checks for duplicate applications to the same site within the last 30 days.
 *
 * "Duplicate" means: a previously-recorded job whose URL shares the same
 * hostname as the given URL and was applied within the last 30 days.
 *
 * @param {string} url   The current application URL.
 * @returns {Promise<{ isDuplicate: boolean, matches: Array }>}
 */
export async function checkDuplicate(url) {
  if (!url) return { isDuplicate: false, matches: [] };

  let hostname = "";
  try {
    hostname = new URL(url).hostname;
  } catch {
    return { isDuplicate: false, matches: [] };
  }

  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
  const cutoff = Date.now() - thirtyDaysMs;
  const jobs = await readAll();

  const matches = jobs.filter((j) => {
    if (!j.url || j.appliedAt < cutoff) return false;
    try {
      return new URL(j.url).hostname === hostname;
    } catch {
      return false;
    }
  });

  return { isDuplicate: matches.length > 0, matches };
}

/**
 * Returns summary statistics for the tracker dashboard.
 *
 * @returns {Promise<{ totalApplied:number, thisWeek:number, interviewing:number, responseRate:number }>}
 */
export async function getStats() {
  const jobs = await readAll();
  const totalFieldsFilled = jobs.reduce((sum, j) => sum + (Number(j.fieldsFilledCount || 0) || 0), 0);
  const hoursSaved = Math.round(((totalFieldsFilled * 15) / 3600) * 10) / 10;
  if (jobs.length === 0) {
    return { totalApplied: 0, thisWeek: 0, interviewing: 0, responseRate: 0, totalFieldsFilled: 0, hoursSaved: 0 };
  }

  const now = Date.now();
  const weekMs = 7 * 24 * 60 * 60 * 1000;

  const totalApplied  = jobs.length;
  const thisWeek      = jobs.filter((j) => now - j.appliedAt <= weekMs).length;
  const interviewing  = jobs.filter((j) => j.status === "interviewing" || j.status === "offer").length;
  const responded     = jobs.filter((j) => ["interviewing", "offer", "rejected"].includes(j.status)).length;
  const responseRate  = totalApplied > 0 ? Math.round((responded / totalApplied) * 100) : 0;

  return { totalApplied, thisWeek, interviewing, responseRate, totalFieldsFilled, hoursSaved };
}
