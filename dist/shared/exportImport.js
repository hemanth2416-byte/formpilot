/**
 * exportImport.js — Profile backup / restore and Google Drive sync utilities.
 *
 * All functions are pure utilities (no Chrome API calls) except the Drive
 * helpers which use fetch() and accept a pre-obtained OAuth token so they
 * can be tested without a real Chrome identity context.
 *
 * Background-only rule: this file may be imported by options.js (extension
 * page) and by tests.  It must NOT be imported by content scripts.
 */

export const BACKUP_VERSION = 3;
export const DRIVE_FILE_NAME = "formpilot-sync.json";
const DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";

// ── Local backup ──────────────────────────────────────────────────────────────

/**
 * Serialize a decrypted v3 state object to a JSON string suitable for
 * writing to a .json backup file or uploading to Google Drive.
 *
 * @param {object} state  Decrypted v3 state (from EXPORT_STATE BG action).
 * @returns {string}      Pretty-printed JSON.
 * @throws {Error}        If state is missing or has the wrong version.
 */
export function serializeBackup(state) {
  if (!state || typeof state !== "object") {
    throw new Error("serializeBackup: state must be an object");
  }
  if (state.version !== BACKUP_VERSION) {
    throw new Error(
      `serializeBackup: expected version ${BACKUP_VERSION}, got ${state.version}`
    );
  }
  return JSON.stringify({ ...state, _exportedAt: Date.now() }, null, 2);
}

/**
 * Parse and validate a backup JSON string (from file or Drive).
 * Strips internal metadata (_exportedAt) before returning.
 *
 * @param {string} text  Raw file text.
 * @returns {object}     Validated v3 state object ready for SAVE_STATE.
 * @throws {Error}       On parse failure or schema mismatch.
 */
export function parseBackup(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Invalid backup file: not valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid backup file: not an object");
  }
  if (parsed.version !== BACKUP_VERSION) {
    throw new Error(
      `Invalid backup file: expected version ${BACKUP_VERSION}, got ${parsed.version}`
    );
  }
  if (!parsed.profilesById || typeof parsed.profilesById !== "object") {
    throw new Error("Invalid backup file: missing profilesById");
  }
  if (!parsed.activeProfileId || typeof parsed.activeProfileId !== "string") {
    throw new Error("Invalid backup file: missing activeProfileId");
  }
  // Strip export metadata — not part of the state schema.
  const { _exportedAt: _removed, ...clean } = parsed;
  return clean;
}

// ── Google Drive appdata sync ─────────────────────────────────────────────────

/**
 * Upload the current state to the Drive appdata folder as formpilot-sync.json.
 * Creates the file on first call; updates it on subsequent calls.
 *
 * @param {object} state  Decrypted v3 state.
 * @param {string} token  OAuth2 bearer token (from chrome.identity.getAuthToken).
 * @returns {Promise<void>}
 */
export async function syncStateToDrive(state, token) {
  const body = serializeBackup(state);
  const authHeader = { Authorization: `Bearer ${token}` };

  // Check if the file already exists in appdata.
  const searchRes = await fetch(
    `${DRIVE_FILES_URL}?spaces=appDataFolder&q=name%3D'${DRIVE_FILE_NAME}'&fields=files(id)`,
    { headers: authHeader }
  );
  if (!searchRes.ok) {
    throw new Error(`Drive search failed: ${searchRes.status}`);
  }
  const found = await searchRes.json();
  const existing = found.files?.[0];

  if (existing) {
    // Patch existing file content.
    const patchRes = await fetch(
      `${DRIVE_UPLOAD_URL}/${existing.id}?uploadType=media`,
      {
        method: "PATCH",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body
      }
    );
    if (!patchRes.ok) {
      throw new Error(`Drive update failed: ${patchRes.status}`);
    }
  } else {
    // Create new file in appdata via multipart upload.
    const meta = JSON.stringify({ name: DRIVE_FILE_NAME, parents: ["appDataFolder"] });
    const boundary = "fp_boundary_" + Math.random().toString(36).slice(2);
    const multipart =
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${meta}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: application/json\r\n\r\n` +
      `${body}\r\n` +
      `--${boundary}--`;

    const createRes = await fetch(
      `${DRIVE_UPLOAD_URL}?uploadType=multipart`,
      {
        method: "POST",
        headers: {
          ...authHeader,
          "Content-Type": `multipart/related; boundary=${boundary}`
        },
        body: multipart
      }
    );
    if (!createRes.ok) {
      throw new Error(`Drive create failed: ${createRes.status}`);
    }
  }
}

/**
 * Download and parse the sync file from Drive appdata.
 * Returns null if no backup file exists yet.
 *
 * @param {string} token  OAuth2 bearer token.
 * @returns {Promise<object|null>}  Parsed v3 state, or null if not found.
 */
export async function restoreStateFromDrive(token) {
  const authHeader = { Authorization: `Bearer ${token}` };

  const searchRes = await fetch(
    `${DRIVE_FILES_URL}?spaces=appDataFolder&q=name%3D'${DRIVE_FILE_NAME}'&fields=files(id)`,
    { headers: authHeader }
  );
  if (!searchRes.ok) {
    throw new Error(`Drive search failed: ${searchRes.status}`);
  }
  const found = await searchRes.json();
  const file = found.files?.[0];
  if (!file) return null;

  const contentRes = await fetch(
    `${DRIVE_FILES_URL}/${file.id}?alt=media`,
    { headers: authHeader }
  );
  if (!contentRes.ok) {
    throw new Error(`Drive download failed: ${contentRes.status}`);
  }
  const text = await contentRes.text();
  return parseBackup(text);
}
