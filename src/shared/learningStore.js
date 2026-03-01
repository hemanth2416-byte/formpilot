/**
 * learningStore.js — Persistent store for user-confirmed field corrections.
 *
 * When the user changes a value that FormPilot filled, the content script
 * sends a SAVE_OVERRIDE message to the background. The background writes the
 * correction here, keyed by (hostname, fieldSignature).
 *
 * On subsequent fills the background provides overrides for the page's hostname
 * via GET_OVERRIDES; the content script uses them before the label-text resolver
 * so learned mappings take priority over heuristics.
 *
 * ⚠️  BACKGROUND ONLY — this module calls chrome.storage and must never be
 *     imported by content scripts.
 *
 * Override record shape:
 * {
 *   hostname:        string,
 *   fieldSignature:  string,   // DJB2 hash of label|name|id
 *   profileKey:      string,   // e.g. "pronouns", "salaryExpectation"
 *   confirmedValue:  string,
 *   useCount:        number,
 *   lastUsed:        number,   // Date.now()
 *   promoted:        boolean   // true when useCount >= PROMOTE_THRESHOLD
 * }
 */

const OVERRIDES_KEY = "formpilot_overrides_v1";
const PROMOTE_THRESHOLD = 3;

// ── Field signature ───────────────────────────────────────────────────────────

/**
 * Computes a stable numeric hash (DJB2) for a field based on its key
 * identifying attributes (labelText, name, id). The same field on the same
 * page will always produce the same signature regardless of DOM position.
 *
 * @param {{ labelText?: string, name?: string, id?: string }} field
 * @returns {string}
 */
export function fieldSignature(field) {
  const str = [field.labelText, field.name, field.id]
    .filter(Boolean)
    .join("|")
    .toLowerCase()
    .trim();
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) | 0;
  }
  return String(Math.abs(hash));
}

// ── Storage helpers ───────────────────────────────────────────────────────────

async function readAll() {
  try {
    const r = await chrome.storage.local.get(OVERRIDES_KEY);
    return r[OVERRIDES_KEY] || {};
  } catch {
    return {};
  }
}

async function writeAll(data) {
  await chrome.storage.local.set({ [OVERRIDES_KEY]: data });
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Saves or updates a user correction override.
 * Increments useCount if the record already exists.
 *
 * @param {string} hostname
 * @param {{ labelText?: string, name?: string, id?: string }} field
 * @param {string} profileKey
 * @param {string} value
 */
export async function saveOverride(hostname, field, profileKey, value, learnedAt = Date.now()) {
  const sig = fieldSignature(field);
  const all = await readAll();
  const key = `${hostname}|${sig}`;
  const existing = all[key] || { useCount: 0, timesApplied: 0 };
  const useCount = existing.useCount + 1;
  all[key] = {
    hostname,
    fieldSignature: sig,
    profileKey,
    confirmedValue: value,
    useCount,
    learnedAt: existing.learnedAt || learnedAt,
    timesApplied: Number(existing.timesApplied || 0),
    lastUsed: Date.now(),
    promoted: useCount >= PROMOTE_THRESHOLD
  };
  await writeAll(all);
}

/**
 * Returns the stored override for a field, or null if none exists.
 *
 * @param {string} hostname
 * @param {{ labelText?: string, name?: string, id?: string }} field
 * @returns {Promise<{profileKey:string, value:string, useCount:number, promoted:boolean}|null>}
 */
export async function getOverride(hostname, field) {
  const sig = fieldSignature(field);
  const all = await readAll();
  const entry = all[`${hostname}|${sig}`];
  if (!entry) return null;
  return {
    profileKey: entry.profileKey,
    value: entry.confirmedValue,
    useCount: entry.useCount,
    promoted: entry.useCount >= PROMOTE_THRESHOLD
  };
}

/**
 * Returns all overrides stored for a given hostname.
 *
 * @param {string} hostname
 * @returns {Promise<Array>}
 */
export async function getAllOverrides(hostname) {
  const all = await readAll();
  return Object.values(all).filter((e) => e.hostname === hostname);
}

/**
 * Saves an override using a pre-computed field signature.
 * Used by the background handler for SAVE_OVERRIDE, where the content script
 * has already computed the signature and sent it in the message payload.
 *
 * @param {string} hostname
 * @param {string} sig        - Pre-computed fieldSignature string.
 * @param {string} profileKey
 * @param {string} value
 */
export async function saveOverrideBySig(hostname, sig, profileKey, value, learnedAt = Date.now()) {
  const all = await readAll();
  const key = `${hostname}|${sig}`;
  const existing = all[key] || { useCount: 0, timesApplied: 0 };
  const useCount = existing.useCount + 1;
  all[key] = {
    hostname,
    fieldSignature: sig,
    profileKey,
    confirmedValue: value,
    useCount,
    learnedAt: existing.learnedAt || learnedAt,
    timesApplied: Number(existing.timesApplied || 0),
    lastUsed: Date.now(),
    promoted: useCount >= PROMOTE_THRESHOLD
  };
  await writeAll(all);
}

/**
 * Increments the useCount for an existing override (called when a
 * learned mapping is applied during a fill, without a new correction).
 *
 * @param {string} hostname
 * @param {string} sig - Pre-computed fieldSignature string.
 */
export async function incrementUseCount(hostname, sig) {
  const all = await readAll();
  const key = `${hostname}|${sig}`;
  if (all[key]) {
    all[key].useCount = (all[key].useCount || 0) + 1;
    all[key].timesApplied = (all[key].timesApplied || 0) + 1;
    all[key].lastUsed = Date.now();
    all[key].promoted = all[key].useCount >= PROMOTE_THRESHOLD;
    await writeAll(all);
  }
}

/**
 * Returns all correction records across all hostnames.
 *
 * @returns {Promise<Array>}
 */
export async function getAllCorrections() {
  const all = await readAll();
  return Object.values(all);
}
