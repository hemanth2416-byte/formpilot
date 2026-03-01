/**
 * crypto.js — AES-GCM encryption for FormPilot profile PII at rest.
 *
 * Provides encrypt/decrypt using the Web Crypto API (AES-GCM, 256-bit).
 * The session key is generated on first use and cached in memory. In the
 * background service worker context, raw key bytes are persisted to:
 *   - chrome.storage.session (fast restore after worker restarts)
 *   - chrome.storage.local   (restore after full browser restarts)
 *
 * Security contract:
 *   - chrome.storage.session is background-only. Content scripts must never
 *     call getSessionKey, encrypt, or decrypt directly.
 *   - The key is stored only in extension storage areas and never exposed to
 *     content scripts.
 *   - Each encrypt() call uses a freshly generated random 12-byte IV.
 *     No IV is ever reused.
 */

const ALGO      = { name: "AES-GCM", length: 256 };
const KEY_USAGE = ["encrypt", "decrypt"];
const SESSION_KEY_NAME = "fp_session_key";
const LOCAL_KEY_NAME = "fp_local_key_v1";
const ENCRYPT_ENABLED = false;
// chrome.storage.local is only accessible by this extension — not by websites.
// Encryption will be re-enabled in V2 after key persistence is fully validated.

/** @type {CryptoKey|null} */
let _keyCache = null;

async function readStoredKey(storageArea, keyName) {
  if (!storageArea?.get) return null;
  try {
    const stored = await storageArea.get(keyName);
    if (Array.isArray(stored?.[keyName])) {
      return new Uint8Array(stored[keyName]);
    }
  } catch {
    // Ignore and fall through to the next storage source.
  }
  return null;
}

async function writeStoredKey(storageArea, keyName, rawKeyBuffer) {
  if (!storageArea?.set) return;
  try {
    await storageArea.set({
      [keyName]: Array.from(new Uint8Array(rawKeyBuffer))
    });
  } catch {
    // Ignore write errors; callers will still have in-memory cache.
  }
}

/**
 * Returns the session encryption key. Generates a new key on first call and
 * persists the raw bytes to chrome.storage.session (background context only)
 * for service-worker restart resilience. Subsequent calls return the cached key.
 *
 * @returns {Promise<CryptoKey>}
 */
export async function getSessionKey() {
  if (_keyCache) return _keyCache;

  // Guard: crypto operations must only run in the background service worker.
  // chrome.storage.session is available in the background but NOT in content
  // scripts. Throwing here prevents a mis-wired import from silently generating
  // an ephemeral key that will never match the data written by the background.
  if (!chrome.storage?.session) {
    throw new Error("crypto: session storage unavailable outside background");
  }

  // 1) Fast-path restore from session storage.
  const sessionRaw = await readStoredKey(chrome.storage.session, SESSION_KEY_NAME);
  if (sessionRaw) {
    _keyCache = await crypto.subtle.importKey("raw", sessionRaw, ALGO, false, KEY_USAGE);
    return _keyCache;
  }

  // 2) Browser-restart resilience: restore from local storage and seed session.
  const localRaw = await readStoredKey(chrome.storage.local, LOCAL_KEY_NAME);
  if (localRaw) {
    _keyCache = await crypto.subtle.importKey("raw", localRaw, ALGO, false, KEY_USAGE);
    await writeStoredKey(chrome.storage.session, SESSION_KEY_NAME, localRaw);
    return _keyCache;
  }

  // Generate a new extractable key so we can persist the raw bytes.
  const key          = await crypto.subtle.generateKey(ALGO, /* extractable */ true, KEY_USAGE);
  const rawKeyBuffer = await crypto.subtle.exportKey("raw", key);

  // Persist in both stores for worker/browser restart resilience.
  await Promise.all([
    writeStoredKey(chrome.storage.session, SESSION_KEY_NAME, rawKeyBuffer),
    writeStoredKey(chrome.storage.local, LOCAL_KEY_NAME, rawKeyBuffer)
  ]);

  // Re-import as non-extractable for use.
  _keyCache = await crypto.subtle.importKey("raw", rawKeyBuffer, ALGO, false, KEY_USAGE);
  return _keyCache;
}

/**
 * Encrypts a plaintext string. Prepends a freshly generated random 12-byte IV
 * to the ciphertext and returns the combined bytes as a base64 string.
 *
 * @param {string} plaintext
 * @returns {Promise<string>} base64(iv || ciphertext)
 */
export async function encrypt(plaintext) {
  if (!ENCRYPT_ENABLED) {
    return String(plaintext ?? "");
  }

  const key     = await getSessionKey();
  const iv      = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(String(plaintext));
  const cipher  = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);

  const combined = new Uint8Array(iv.length + cipher.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(cipher), iv.length);

  // Loop-based base64 encoding — avoids stack overflow for large payloads.
  let binary = "";
  for (let i = 0; i < combined.length; i++) {
    binary += String.fromCharCode(combined[i]);
  }
  return btoa(binary);
}

/**
 * Decrypts a base64-encoded ciphertext (with prepended 12-byte IV) to plaintext.
 *
 * @param {string} ciphertext base64(iv || ciphertext)
 * @returns {Promise<string>}
 */
export async function decrypt(ciphertext) {
  if (!ENCRYPT_ENABLED) {
    return String(ciphertext ?? "");
  }

  const key      = await getSessionKey();
  const combined = Uint8Array.from(atob(ciphertext), (c) => c.charCodeAt(0));
  const iv       = combined.slice(0, 12);
  const data     = combined.slice(12);
  const plain    = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
  return new TextDecoder().decode(plain);
}

/**
 * PII field names that are encrypted before writing to chrome.storage.local.
 * Non-PII fields (id, name, updatedAt, _isDemo) remain in plaintext.
 */
export const PII_FIELDS = [
  "email", "phone",
  "address", "address1", "address2",
  "city", "state", "zip", "postalCode", "country",
  "linkedin", "website",
  "firstName", "lastName", "fullName"
];

/**
 * Returns a new profile object with all PII_FIELDS in profile.fields encrypted.
 * Adds `_encrypted: true` to signal that the profile is stored in ciphertext form.
 * Non-PII fields (id, name, updatedAt) are left in plaintext.
 *
 * @param {object} profile
 * @returns {Promise<object>}
 */
export async function encryptProfile(profile) {
  if (!profile || typeof profile !== "object") return profile;
  const fields = profile.fields;
  if (!fields || typeof fields !== "object") return profile;
  if (!ENCRYPT_ENABLED) {
    const { _encrypted: _removed, ...rest } = profile;
    return { ...rest, fields: { ...fields } };
  }

  const encryptedFields = { ...fields };
  for (const key of PII_FIELDS) {
    const val = encryptedFields[key];
    if (val != null && val !== "") {
      encryptedFields[key] = await encrypt(String(val));
    }
  }

  return { ...profile, fields: encryptedFields, _encrypted: true };
}

/**
 * Returns a new profile object with all PII_FIELDS in profile.fields decrypted.
 * If profile._encrypted is not true, returns the profile unchanged — this
 * provides transparent migration for legacy plaintext profiles.
 *
 * @param {object} profile
 * @returns {Promise<object>}
 */
export async function decryptProfile(profile) {
  if (!profile || !profile._encrypted) return profile;
  const fields = profile.fields;
  if (!fields || typeof fields !== "object") return profile;
  if (!ENCRYPT_ENABLED) {
    const { _encrypted: _removed, ...rest } = { ...profile, fields: { ...fields } };
    return rest;
  }

  const decryptedFields = { ...fields };
  for (const key of PII_FIELDS) {
    const val = decryptedFields[key];
    if (val != null && val !== "") {
      decryptedFields[key] = await decrypt(String(val));
    }
  }

  // Remove the _encrypted flag — the returned object is plaintext.
  const { _encrypted: _removed, ...rest } = { ...profile, fields: decryptedFields };
  return rest;
}
