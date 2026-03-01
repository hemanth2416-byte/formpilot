import { bgRequest } from "./bgClient.js";

function assertOk(res, action) {
  if (!res || res.ok !== true) {
    throw new Error(res?.error || `${action} failed`);
  }
  return res;
}

export async function getState() {
  const res = assertOk(await bgRequest("GET_STATE"), "GET_STATE");
  return res.state;
}

// DANGER: bypasses all profile validation logic. Writes raw state directly
// to storage via the background's SAVE_STATE action (which now validates
// version/shape, but still skips higher-level profile business rules).
// Prefer upsertProfile() for modifying profile data.
export async function saveState(state) {
  const res = assertOk(await bgRequest("SAVE_STATE", { state }), "SAVE_STATE");
  return res.state;
}

/**
 * Returns the active profile with PII fields masked (email, phone, address).
 * Use this in popup and options page for UI rendering.
 * Never use the returned data as input to autofill — it is redacted.
 */
export async function getProfileForDisplay() {
  return assertOk(
    await bgRequest("GET_PROFILE_FOR_DISPLAY"),
    "GET_PROFILE_FOR_DISPLAY"
  );
}

/**
 * @deprecated Use getProfileForDisplay() from popup/options context,
 *             or let the background deliver profile to content script via
 *             FILL_ACTIVE_PROFILE. This function now returns a masked profile.
 */
export async function getActiveProfile() {
  return assertOk(await bgRequest("GET_ACTIVE_PROFILE"), "GET_ACTIVE_PROFILE");
}

/**
 * Sets the active profile by ID.
 * @param {string} profileId - UUID of the profile to activate.
 * @returns {Promise<{ok: boolean, activeProfileId: string, recovered?: boolean}>}
 */
export async function setActiveProfile(profileId) {
  return assertOk(await bgRequest("SET_ACTIVE_PROFILE", { profileId }), "SET_ACTIVE_PROFILE");
}

/**
 * Creates or updates a profile's fields and/or name.
 *
 * @param {string|null} profileId - UUID of the profile to update, or null to
 *   update the currently active profile.
 * @param {{ fields?: Record<string, string>, name?: string }} patch - Partial
 *   update. `patch.fields` is shallow-merged into the existing fields object;
 *   `patch.name` overrides the display name (optional — if omitted it is
 *   recomputed from firstName + lastName).
 * @returns {Promise<object>} The updated profile object.
 */
export async function upsertProfile(profileId, patch) {
  const res = assertOk(await bgRequest("SAVE_PROFILE", { profileId, patch }), "SAVE_PROFILE");
  return res.profile;
}

/**
 * Creates a new blank profile and makes it the active profile.
 * @param {string} name - Display name for the new profile.
 * @returns {Promise<object>} The newly created profile object.
 */
export async function createProfile(name) {
  const res = assertOk(await bgRequest("CREATE_PROFILE", { name }), "CREATE_PROFILE");
  return res.profile;
}

/**
 * Duplicates an existing profile (deep copy with a new UUID).
 * The duplicate becomes the active profile.
 * @param {string} profileId - UUID of the profile to duplicate.
 * @returns {Promise<object>} The duplicated profile object.
 */
export async function duplicateProfile(profileId) {
  const res = assertOk(await bgRequest("DUPLICATE_PROFILE", { profileId }), "DUPLICATE_PROFILE");
  return res.profile;
}

/**
 * Renames an existing profile.
 * @param {string} profileId - UUID of the profile to rename.
 * @param {string} name - New display name.
 * @returns {Promise<object>} The updated profile object.
 */
export async function renameProfile(profileId, name) {
  const res = assertOk(await bgRequest("RENAME_PROFILE", { profileId, name }), "RENAME_PROFILE");
  return res.profile;
}

/**
 * Deletes a profile by ID. If it was the active profile, a different profile
 * (or a new blank one) becomes active.
 * @param {string} profileId - UUID of the profile to delete.
 * @returns {Promise<{ok: boolean, activeProfileId: string}>}
 */
export async function deleteProfile(profileId) {
  return assertOk(await bgRequest("DELETE_PROFILE", { profileId }), "DELETE_PROFILE");
}

export async function wipeLegacyAndDemo() {
  const res = assertOk(await bgRequest("WIPE_ALL_LEGACY_AND_DEMO"), "WIPE_ALL_LEGACY_AND_DEMO");
  return res.state;
}

/**
 * Saves extension settings (safeMode, autoFillEEO, consentEnabled, etc.).
 * @param {Partial<{safeMode: boolean, autoFillEEO: boolean, consentEnabled: boolean}>} settings
 * @returns {Promise<object>} The merged settings object.
 */
export async function saveSettings(settings) {
  const res = assertOk(await bgRequest("SAVE_SETTINGS", { settings }), "SAVE_SETTINGS");
  return res.settings;
}

/**
 * Resets to a clean state, keeping only the currently active profile.
 * All other profiles are permanently deleted.
 * @returns {Promise<object>} The resulting state object.
 */
export async function resetKeepCurrent() {
  const res = assertOk(await bgRequest("RESET_KEEP_CURRENT"), "RESET_KEEP_CURRENT");
  return res.state;
}
