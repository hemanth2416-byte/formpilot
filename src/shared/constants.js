export const EXT_NAME = "FormPilot 2026";

// ── Chrome runtime message types (type field) ─────────────────────────────────
export const MSG = {
  PING: "FORMPILOT_PING",
  PONG: "FORMPILOT_PONG",

  // ── Scan ────────────────────────────────────────────────────────────────────
  // CANONICAL: use SCAN_FIELDS when sending from popup → content script.
  SCAN_FIELDS: "FORMPILOT_SCAN_FIELDS",
  SCAN_RESULT: "FORMPILOT_SCAN_RESULT",
  /** @deprecated Use SCAN_FIELDS */
  SCAN: "FORMPILOT_SCAN",

  // ── Preview ─────────────────────────────────────────────────────────────────
  PREVIEW_FILL: "FORMPILOT_PREVIEW_FILL",
  PREVIEW_RESULT: "FORMPILOT_PREVIEW_RESULT",

  // ── Apply ───────────────────────────────────────────────────────────────────
  // CANONICAL: the background sends this to content scripts via FILL_ACTIVE_PROFILE.
  // Popup must NOT send this directly — use BG_ACTIONS.FILL_ACTIVE_PROFILE instead.
  APPLY: "FORMPILOT_APPLY",
  APPLY_RESULT: "FORMPILOT_APPLY_RESULT",
  /** @deprecated Use BG_ACTIONS.FILL_ACTIVE_PROFILE from popup */
  APPLY_FILL: "FORMPILOT_APPLY_FILL",
  /** @deprecated Use BG_ACTIONS.FILL_ACTIVE_PROFILE from popup */
  APPLY_FILLS: "FORMPILOT_APPLY_FILLS",

  // ── Clear ───────────────────────────────────────────────────────────────────
  CLEAR_FILLS: "FORMPILOT_CLEAR_FILLS",
  CLEAR_RESULT: "FORMPILOT_CLEAR_RESULT",

  // ── Documents ───────────────────────────────────────────────────────────────
  DOC_GET: "FORMPILOT_DOC_GET",
  FILE_ATTACH: "FORMPILOT_FILE_ATTACH",

  // ── LinkedIn profile extraction ──────────────────────────────────────────
  // Background sends this to content script on linkedin.com/in/* pages.
  LINKEDIN_EXTRACT: "FORMPILOT_LINKEDIN_EXTRACT"
};

// ── Background service worker action names (action field inside FP_BG) ────────
//
// Security contract enforced in background.js handlers:
//
//   GET_PROFILE_FOR_DISPLAY  → popup / options only (sender is extension page)
//                              returns maskProfile(activeProfile)
//
//   GET_PROFILE_FOR_FILL     → content script only (sender has tab + frameId)
//                              returns full unmasked profile
//                              Sprint 2: content script should use this directly
//                              once the minified blob is replaced with real source.
//
//   FILL_ACTIVE_PROFILE      → popup only (extension page sender)
//                              background fetches profile from storage and
//                              delivers it to the content script via
//                              chrome.tabs.sendMessage — popup never sees raw PII.
//
//   GET_ACTIVE_PROFILE       → @deprecated. Use GET_PROFILE_FOR_DISPLAY from
//                              popup or GET_PROFILE_FOR_FILL from content scripts.
//
export const BG_ACTIONS = {
  GET_PROFILE_FOR_DISPLAY: "GET_PROFILE_FOR_DISPLAY",
  GET_PROFILE_FOR_FILL:    "GET_PROFILE_FOR_FILL",
  GET_RESUME_FILE:         "GET_RESUME_FILE",
  GET_AI_CONFIG:           "GET_AI_CONFIG",
  GET_ONBOARDING_STATE:    "GET_ONBOARDING_STATE",
  GET_ONBOARDING_STATUS:   "GET_ONBOARDING_STATUS",
  SET_ONBOARDING_COMPLETE: "SET_ONBOARDING_COMPLETE",
  CLEAR_ONBOARDING_COMPLETE: "CLEAR_ONBOARDING_COMPLETE",
  FILL_ACTIVE_PROFILE:     "FILL_ACTIVE_PROFILE",
  SAVE_PROFILE:            "SAVE_PROFILE",

  /** @deprecated Use GET_PROFILE_FOR_DISPLAY (popup) or GET_PROFILE_FOR_FILL (content) */
  GET_ACTIVE_PROFILE: "GET_ACTIVE_PROFILE",

  // Sprint 11: Job tracker
  GET_JOBS:        "GET_JOBS",
  GET_JOB_STATS:   "GET_JOB_STATS",
  RECORD_JOB:      "RECORD_JOB",
  UPDATE_JOB:      "UPDATE_JOB",
  DELETE_JOB:      "DELETE_JOB",

  // Sprint 12: Cross-device sync
  EXPORT_STATE:    "EXPORT_STATE",

  // Sprint 14: AI question-filling proxy (content script → background → AI provider)
  // Content scripts cannot hold API keys; background reads key from settings and proxies.
  AI_COMPLETE:     "AI_COMPLETE",

  // Sprint 16: Import profile fields from LinkedIn profile page.
  // Options page → background → (background saves to active profile).
  IMPORT_LINKEDIN: "IMPORT_LINKEDIN",

  // Sprint 17: Chat assistant + fill-question sub-modes.
  // Content scripts send AI_CHAT for conversational clarification after fill.
  // AI_FILL_QUESTION is a semantic alias for AI_COMPLETE used for single-field answering.
  // AI_SUGGEST_TEXT is a semantic alias for AI_COMPLETE used for textarea suggestion.
  AI_CHAT:          "AI_CHAT",
  AI_FILL_QUESTION: "AI_FILL_QUESTION",
  AI_SUGGEST_TEXT:  "AI_SUGGEST_TEXT",

  // Sprint 40: Telegram + Railway bridge
  CONNECT_TELEGRAM:   "CONNECT_TELEGRAM",
  PAIR_CODE:          "PAIR_CODE",
  GET_TELEGRAM_STATUS:"GET_TELEGRAM_STATUS",

  // Sprint 21: Profile knowledge store
  SAVE_RULE:        "SAVE_RULE",
  DELETE_RULE:      "DELETE_RULE",
  GET_RULES:        "GET_RULES",
  GET_CORRECTIONS:  "GET_CORRECTIONS",
  MARK_OVERRIDE_APPLIED: "MARK_OVERRIDE_APPLIED"
};
