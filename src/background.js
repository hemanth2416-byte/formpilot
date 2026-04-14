import { EXT_NAME, MSG, BG_ACTIONS } from "./shared/constants.js";
import { callAI } from "./shared/aiClient.js";
import { getDocument } from "./shared/docStore.js";
import { encryptProfile, decryptProfile, decrypt } from "./shared/crypto.js";
import {
  saveOverrideBySig,
  getAllOverrides,
  incrementUseCount,
  getAllCorrections
} from "./shared/learningStore.js";
import {
  recordApplication,
  getApplications,
  updateStatus as updateJobStatus,
  deleteApplication,
  getStats as getJobStats,
  checkDuplicate
} from "./shared/jobStore.js";

const STATE_KEY = "formpilot_state_v3";
const ONBOARDING_DONE_KEY = "fp_onboarding_done";
const TELEGRAM_KEY = "fp_telegram";
const TELEGRAM_PENDING_URL_KEY = "fp_pending_url";
const TELEGRAM_KEEPALIVE_ALARM = "fpKeepAlive";
const TELEGRAM_KEEPALIVE_MINUTES = 0.4;
const TELEGRAM_INIT_HOOK = "initTelegramSocketOnStartup";
const TELEGRAM_ACTIONS = {
  STATUS: "TELEGRAM_STATUS",
  FILL_COMPLETE: "TELEGRAM_FILL_COMPLETE",
  PAGE_COMPLETE: "TELEGRAM_PAGE_COMPLETE",
  FORM_SNAPSHOT: "FORM_SNAPSHOT",
  FORM_BLOCKED: "FORM_BLOCKED",
  FIELD_UPDATED: "FIELD_UPDATED",
  FIELD_UPDATE_FAILED: "FIELD_UPDATE_FAILED",
  SUBMITTED: "TELEGRAM_SUBMITTED",
  SUBMIT_FAILED: "TELEGRAM_SUBMIT_FAILED"
};
const LEGACY_KEYS = [
  "profile",
  "profiles",
  "formpilot_profile",
  "formpilot_profiles",
  "profile.v1",
  "applicants.v1",
  "formpilot_profiles_v2",
  "formpilot_active_profile_id",
  "formpilot_active_profile_id_v2",
  "settings.v1"
];

// Sprint 40: Telegram <-> Railway socket bridge state
let fpWs = null;
let fpChatId = null;
let fpServerUrl = null;
let fpReconnectTimer = null;
let fpPairError = null;
let fpTelegramTabId = null;

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Utilities
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function nowIso() {
  return new Date().toISOString();
}

function newId() {
  try {
    return crypto.randomUUID();
  } catch {
    return Math.random().toString(36).slice(2, 10);
  }
}

function normalizeName(name) {
  return String(name || "").trim();
}

function computeNameFromFields(fields, fallback) {
  const f = fields || {};
  const full = normalizeName(f.fullName);
  if (full) return full;
  const first = normalizeName(f.firstName);
  const last = normalizeName(f.lastName);
  const combined = `${first} ${last}`.trim();
  if (combined) return combined;
  return normalizeName(fallback) || "Applicant";
}

function calculateStrength(fields) {
  if (!fields || typeof fields !== "object") return 0;
  const scored = [
    "firstName", "lastName", "email",
    "phone", "currentTitle",
    "currentCompany", "locationCity",
    "skills", "education", "experience",
    "workAuthUS", "desiredSalary",
    "workModePreference",
    "availableStartDate", "linkedin"
  ];
  let filled = 0;
  for (const key of scored) {
    const value = fields[key];
    if (Array.isArray(value)) {
      if (value.length > 0) filled += 1;
    } else if (value !== null && value !== undefined && String(value).trim().length > 0) {
      filled += 1;
    }
  }
  return Math.round((filled / scored.length) * 100);
}

// Demo profiles are identified by the _isDemo flag or known test-data sentinels.
// The hardcoded personal name check was removed in Sprint 1 (Fix C).
function isDemoProfile(profile) {
  if (profile?._isDemo === true) return true;
  const fields = profile?.fields || {};
  const email = String(fields.email || "").toLowerCase();
  const phone = String(fields.phone || "");
  const address = String(fields.address1 || "").toLowerCase();
  return (
    email.includes("example.com") ||
    phone === "+14155550123" ||
    address.includes("123 main")
  );
}

async function readKey(area, keys) {
  try {
    return await area.get(keys);
  } catch {
    return {};
  }
}

function isExtensionPageSender(sender) {
  return Boolean(sender?.url?.startsWith("chrome-extension://"));
}

function normalizeSocketUrl(url) {
  const raw = String(url || "").trim();
  if (!raw) return "";
  if (/^wss?:\/\//i.test(raw)) return raw;
  if (/^https?:\/\//i.test(raw)) {
    return raw.replace(/^https:\/\//i, "wss://").replace(/^http:\/\//i, "ws://");
  }
  return "";
}

function clearReconnectTimer() {
  if (fpReconnectTimer) {
    clearTimeout(fpReconnectTimer);
    fpReconnectTimer = null;
  }
}

function scheduleReconnect() {
  if (fpReconnectTimer) return;
  fpReconnectTimer = setTimeout(() => {
    fpReconnectTimer = null;
    connectToServer().catch((err) => {
      console.warn("[FP TG] reconnect failed:", err?.message || err);
    });
  }, 5000);
}

function isSocketOpen() {
  return Boolean(fpWs && fpWs.readyState === WebSocket.OPEN);
}

function closeSocket() {
  if (!fpWs) return;
  const ws = fpWs;
  fpWs = null;
  try {
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    ws.close();
  } catch {
    // ignore
  }
}

async function getTelegramConfig() {
  const data = await chrome.storage.local.get(TELEGRAM_KEY);
  return data?.[TELEGRAM_KEY] || {};
}

async function setTelegramConfig(patch = {}) {
  const current = await getTelegramConfig();
  const next = { ...current, ...patch };
  await chrome.storage.local.set({ [TELEGRAM_KEY]: next });
  return next;
}

function compactProfileFields(fields = {}) {
  if (!fields || typeof fields !== "object") return {};
  const out = { ...fields };
  delete out.resumeFileData;
  return out;
}

function parseMetaTimestamp(value) {
  if (!value) return 0;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  const parsed = Date.parse(String(value));
  return Number.isNaN(parsed) ? 0 : parsed;
}

function normalizeStoredTimestamp(value) {
  const parsed = parseMetaTimestamp(value);
  return parsed ? new Date(parsed).toISOString() : nowIso();
}

function compactProfileFieldMeta(fieldMeta = {}, fields = {}) {
  const safeMeta = fieldMeta && typeof fieldMeta === "object" ? fieldMeta : {};
  const safeFields = fields && typeof fields === "object" ? fields : {};
  const keys = new Set([
    ...Object.keys(safeFields),
    ...Object.keys(safeMeta)
  ]);
  const next = {};

  for (const key of keys) {
    if (key === "resumeFileData") continue;
    const meta = safeMeta[key];
    if (!meta || typeof meta !== "object") continue;
    next[key] = {
      source: String(meta.source || "").trim() || "user_said",
      confidence: String(meta.confidence || "").trim() || "high",
      learnedFrom: String(meta.learnedFrom || "").trim() || "onboarding",
      savedAt: normalizeStoredTimestamp(meta.savedAt)
    };
  }

  return next;
}

function buildProfileSyncPayload(profile, state) {
  const fields = compactProfileFields(profile?.fields || {});
  return {
    profile: fields,
    fieldMeta: compactProfileFieldMeta(profile?.fieldMeta || {}, fields),
    profileUpdatedAt: profile?.updatedAt || state?.updatedAt || nowIso()
  };
}

function socketSend(payload) {
  if (!isSocketOpen()) return false;
  try {
    fpWs.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

function ensureTelegramKeepAliveAlarm() {
  if (!chrome?.alarms?.create) {
    console.log("[TG] chrome.alarms unavailable");
    return;
  }
  chrome.alarms.create(TELEGRAM_KEEPALIVE_ALARM, {
    periodInMinutes: TELEGRAM_KEEPALIVE_MINUTES
  });
}

if (chrome?.alarms?.onAlarm?.addListener) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm?.name !== TELEGRAM_KEEPALIVE_ALARM) return;
    if (fpWs?.readyState === 1) {
      fpWs.send(JSON.stringify({ type: "PING" }));
      console.log("[TG] Ping sent");
      return;
    }
    console.log("[TG] WS not open, reconnecting...");
    connectToServer().catch((err) => {
      console.warn("[TG] alarm reconnect failed:", err?.message || err);
    });
  });
}

async function syncProfileToTelegram() {
  if (!isSocketOpen()) return;
  const state = await getState();
  const profile = state.profilesById?.[state.activeProfileId] || null;
  socketSend({
    type: "PROFILE_SYNC",
    ...buildProfileSyncPayload(profile, state)
  });
}

async function syncJobsToTelegram() {
  if (!isSocketOpen()) return;
  const jobsResult = await handleGetJobs();
  const statsResult = await handleGetJobStats();
  socketSend({
    type: "JOBS_DATA",
    payload: {
      jobs: Array.isArray(jobsResult?.jobs) ? jobsResult.jobs : [],
      stats: statsResult?.stats || {},
      syncedAt: Date.now()
    },
    syncedAt: Date.now()
  });
}

async function updateActiveProfileFieldInState(key, value, options = {}) {
  const fieldKey = String(key || "").trim();
  if (!fieldKey) {
    return { ok: false, error: "Missing key" };
  }
  const metaPatch = options.fieldMeta && typeof options.fieldMeta === "object"
    ? { [fieldKey]: options.fieldMeta }
    : undefined;
  const result = await saveProfile(
    null,
    {
      fields: { [fieldKey]: value },
      ...(metaPatch ? { fieldMeta: metaPatch } : {})
    },
    {
      hostname: String(options.hostname || "extension_ui").trim() || "extension_ui",
      source: String(options.source || "").trim() || (metaPatch ? "server_sync" : "user_said"),
      updatedAt: options.updatedAt
    }
  );
  return {
    ok: true,
    profileId: result.profile?.id || null,
    profileUpdatedAt: result.profile?.updatedAt || null
  };
}

async function updateActiveProfileBatchInState(fields, options = {}) {
  const patch = fields && typeof fields === "object" ? fields : {};
  const keys = Object.keys(patch);
  if (keys.length === 0) {
    return { ok: true, count: 0 };
  }
  const metaPatch = options.fieldMeta && typeof options.fieldMeta === "object"
    ? options.fieldMeta
    : undefined;
  const result = await saveProfile(
    null,
    {
      fields: patch,
      ...(metaPatch ? { fieldMeta: metaPatch } : {})
    },
    {
      hostname: String(options.hostname || "extension_ui").trim() || "extension_ui",
      source: String(options.source || "").trim() || (metaPatch ? "server_sync" : "user_said"),
      updatedAt: options.updatedAt
    }
  );
  return {
    ok: true,
    profileId: result.profile?.id || null,
    count: keys.length,
    profileUpdatedAt: result.profile?.updatedAt || null
  };
}

function compactFilledForTelegram(filled = []) {
  return (Array.isArray(filled) ? filled : [])
    .map((item) => ({
      label: String(item?.label || item?.key || item?.fieldId || "Field").trim(),
      value: String(item?.value ?? "").trim(),
      key: String(item?.key || item?.fieldKey || "").trim()
    }))
    .filter((item) => item.label);
}

function compactSkippedForTelegram(skipped = []) {
  return (Array.isArray(skipped) ? skipped : [])
    .map((item) => ({
      label: String(item?.label || item?.key || item?.fieldId || "Field").trim(),
      key: String(item?.key || item?.fieldKey || "").trim(),
      reason: String(item?.reason || "unfilled").trim(),
      type: String(item?.type || "").trim(),
      options: Array.isArray(item?.options) ? item.options.slice(0, 6) : []
    }))
    .filter((item) => item.label);
}

function normalizeModalResults(modalResults = {}) {
  const src = modalResults && typeof modalResults === "object" ? modalResults : {};
  return {
    filled: Array.isArray(src.filled)
      ? src.filled.slice(0, 10).map((item) => String(item || "").trim()).filter(Boolean)
      : [],
    skipped: Array.isArray(src.skipped)
      ? src.skipped.slice(0, 10).map((item) => String(item || "").trim()).filter(Boolean)
      : [],
    errors: Array.isArray(src.errors)
      ? src.errors.slice(0, 10).map((item) => String(item || "").trim()).filter(Boolean)
      : []
  };
}

function buildFillReport(payload = {}) {
  const {
    filled = [],
    skipped = [],
    modalResults = {},
    pageTitle = "",
    pageNumber = 1,
    autoAdvanced = false,
    companyName = "",
    isLastPage = false
  } = payload;

  let msg = "";
  const heading = String(companyName || "").trim() || String(pageTitle || "").trim();
  if (heading) {
    msg += `\uD83D\uDCCB ${heading}\n`;
  }
  if (Number(pageNumber || 1) > 1) {
    msg += `Page ${Number(pageNumber)}\n`;
  }
  msg += "\n";

  const safeFilled = compactFilledForTelegram(filled);
  if (safeFilled.length > 0) {
    safeFilled.forEach((field) => {
      const val = String(field.value || "").slice(0, 30);
      msg += `\u2705 ${field.label}: ${val}\n`;
    });
  }

  if (autoAdvanced) {
    msg += "\n\u23ED Moving to next page...\n";
  } else if (isLastPage) {
    msg += "\n";
  }

  const safeSkipped = compactSkippedForTelegram(skipped);
  if (safeSkipped.length > 0) {
    const sample = safeSkipped.slice(0, 3).map((item) => item.label).join(", ");
    msg += `\nNeed input: ${sample}`;
  }

  const normalizedModalResults = normalizeModalResults(modalResults);
  if (normalizedModalResults.filled.length > 0) {
    msg += "\n\n📝 Work History:";
    normalizedModalResults.filled.forEach((item) => {
      const line = String(item).replace(/^(work|education)\s*:\s*/i, "").trim();
      if (line) msg += `\n✅ ${line}`;
    });
  }
  if (normalizedModalResults.skipped.length > 0) {
    msg += "\n\n⚠️ Work history not in profile";
    msg += "\nAdd via: Settings → Work Experience";
  }
  if (normalizedModalResults.errors.length > 0) {
    msg += "\n\n⚠️ Some sections need manual fill";
  }

  return msg.trim();
}

async function notifyFillComplete(
  payloadOrFilled = [],
  skipped = [],
  aiCount = 0,
  resumeUploaded = false,
  pageTitle = ""
) {
  if (!isSocketOpen()) return;
  const payload = (
    payloadOrFilled &&
    typeof payloadOrFilled === "object" &&
    !Array.isArray(payloadOrFilled)
  )
    ? payloadOrFilled
    : {
      filled: payloadOrFilled,
      skipped,
      aiCount,
      resumeUploaded,
      pageTitle
    };

  const normalized = {
    filled: compactFilledForTelegram(payload.filled),
    skipped: compactSkippedForTelegram(payload.skipped),
    modalResults: normalizeModalResults(payload.modalResults),
    aiCount: Number(payload.aiCount || 0),
    resumeUploaded: Boolean(payload.resumeUploaded),
    pageTitle: String(payload.pageTitle || ""),
    pageNumber: Math.max(1, Number(payload.pageNumber || 1)),
    totalPages: Math.max(1, Number(payload.totalPages || payload.pageNumber || 1)),
    autoAdvanced: Boolean(payload.autoAdvanced),
    companyName: String(payload.companyName || ""),
    isLastPage: Boolean(payload.isLastPage),
    errors: Array.isArray(payload.errors) ? payload.errors.slice(0, 5).map((item) => String(item)) : []
  };

  socketSend({
    type: "FILL_COMPLETE",
    ...normalized,
    reportText: buildFillReport(normalized)
  });
}

async function notifyPageComplete(payload = {}) {
  if (!isSocketOpen()) return;
  const normalized = {
    pageNumber: Math.max(1, Number(payload.pageNumber || 1)),
    filled: compactFilledForTelegram(payload.filled),
    skipped: compactSkippedForTelegram(payload.skipped),
    autoAdvancing: Boolean(payload.autoAdvancing),
    companyName: String(payload.companyName || ""),
    isLastPage: Boolean(payload.isLastPage)
  };
  socketSend({
    type: "PAGE_COMPLETE",
    ...normalized,
    reportText: buildFillReport({
      ...normalized,
      autoAdvanced: normalized.autoAdvancing
    })
  });
}

async function notifySubmitted(payload = {}) {
  if (!isSocketOpen()) return;
  socketSend({
    type: "SUBMITTED",
    companyName: String(payload.companyName || ""),
    pageTitle: String(payload.pageTitle || "")
  });
}

async function notifyTelegramStatus(payload = {}) {
  if (!isSocketOpen()) return;
  socketSend({
    type: "TELEGRAM_STATUS",
    payload: payload || {}
  });
}

async function notifySubmitFailed(payload = {}) {
  if (!isSocketOpen()) return;
  socketSend({
    type: "SUBMIT_FAILED",
    reason: String(payload.reason || "Submit button not found"),
    companyName: String(payload.companyName || ""),
    pageTitle: String(payload.pageTitle || "")
  });
}

function waitForTabComplete(tabId, timeoutMs = 45000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    };
    const listener = (updatedTabId, info) => {
      if (updatedTabId !== tabId) return;
      if (info.status === "complete") finish();
    };
    chrome.tabs.onUpdated.addListener(listener);
    setTimeout(finish, timeoutMs);
  });
}

// Sprint 1 Fix D: no post-write read-back. Chrome storage API guarantees
// the write resolves before the promise settles.
//
// Sprint 4B: PII fields in each profile are encrypted with AES-GCM before
// persisting. The in-memory state always holds decrypted (plaintext) profiles;
// chrome.storage.local always holds encrypted profiles.
async function writeState(state) {
  const encryptedProfilesById = {};
  for (const [id, profile] of Object.entries(state.profilesById || {})) {
    encryptedProfilesById[id] = await encryptProfile(profile);
  }
  await chrome.storage.local.set({
    [STATE_KEY]: { ...state, profilesById: encryptedProfilesById }
  });
}

function emptyProfile() {
  const id = newId();
  return {
    id,
    name: "Applicant 1",
    fields: {
      // Contact
      firstName: "", lastName: "", middleName: "", preferredName: "",
      fullName: "", email: "", phone: "", alternatePhone: "",
      phoneType: "Mobile",
      // Address
      address1: "", address2: "", city: "", state: "", postalCode: "", country: "",
      // Work
      currentTitle: "", currentCompany: "", yearsExperience: "",
      startDate: "", workAuthorization: "", workAuthUS: "", visaStatus: "",
      visaSponsorship: "", sponsorshipRequired: "", noticePeriod: "",
      // Compensation
      salaryExpectation: "", salaryMin: "", salaryMax: "", desiredSalary: "",
      // Preferences
      workModePreference: "", remotePreference: "",
      relocate: "", willingToRelocate: "", travel: "", availableStartDate: "",
      // Education
      highestDegree: "", university: "", graduationYear: "", fieldOfStudy: "",
      education: [], workExperience: [], experience: [], skills: [],
      // Online presence
      linkedin: "", github: "", githubUrl: "", portfolio: "", portfolioUrl: "",
      website: "", twitterUrl: "",
      // Application
      coverLetter: "", hearAboutUs: "", summary: ""
    },
    fieldMeta: {},
    rules: [],
    updatedAt: nowIso()
  };
}

function normalizeProfile(raw, idHint) {
  if (!raw || typeof raw !== "object") return null;
  if (raw.fields && typeof raw.fields === "object") {
    const id = raw.id || idHint || newId();
    const fields = { ...raw.fields };
    if (!String(fields.phoneType || "").trim()) {
      fields.phoneType = "Mobile";
    }
    if (!Array.isArray(fields.workExperience)) {
      fields.workExperience = [];
    }
    if (!Array.isArray(fields.education)) {
      fields.education = [];
    }
    return {
      id,
      name: computeNameFromFields(fields, raw.name || raw.displayName),
      fields,
      fieldMeta: raw.fieldMeta && typeof raw.fieldMeta === "object" ? { ...raw.fieldMeta } : {},
      rules: Array.isArray(raw.rules) ? [...raw.rules] : [],
      updatedAt: raw.updatedAt || nowIso()
    };
  }
  const fields = { ...raw };
  if (!String(fields.phoneType || "").trim()) {
    fields.phoneType = "Mobile";
  }
  if (!Array.isArray(fields.workExperience)) {
    fields.workExperience = [];
  }
  if (!Array.isArray(fields.education)) {
    fields.education = [];
  }
  delete fields.id;
  delete fields.name;
  delete fields.displayName;
  delete fields.createdAt;
  delete fields.updatedAt;
  const id = raw.id || idHint || newId();
  return {
    id,
    name: computeNameFromFields(fields, raw.displayName || raw.name),
    fields,
    fieldMeta: raw.fieldMeta && typeof raw.fieldMeta === "object" ? { ...raw.fieldMeta } : {},
    rules: Array.isArray(raw.rules) ? [...raw.rules] : [],
    updatedAt: raw.updatedAt || nowIso()
  };
}

function mergeProfiles(into, incoming) {
  const out = { ...(into || {}) };
  for (const [id, prof] of Object.entries(incoming || {})) {
    if (!out[id]) {
      out[id] = prof;
      continue;
    }
    const a = Date.parse(out[id].updatedAt || "");
    const b = Date.parse(prof.updatedAt || "");
    out[id] = b >= a ? prof : out[id];
  }
  return out;
}

function pickActiveId(activeId, profilesById) {
  if (activeId && profilesById?.[activeId]) return activeId;
  const ids = Object.keys(profilesById || {});
  return ids.length ? ids[0] : null;
}

const SOURCE_RELIABILITY = {
  resume: 1,
  form_learned: 2,
  user_said: 3,
  dashboard: 3,
  telegram: 3,
  server_sync: 3
};

const CONFIDENCE_RANK = {
  medium: 1,
  high: 2
};

function inferMetaDefaults(patch, options = {}) {
  const explicitSource = String(options.source || "").trim();
  const explicitLearnedFrom = String(options.learnedFrom || "").trim();
  const savedAt = normalizeStoredTimestamp(options.updatedAt || options.savedAt);
  const fieldsPatch = patch?.fields || {};
  const hasResumeArrays =
    Array.isArray(fieldsPatch.education) || Array.isArray(fieldsPatch.experience);
  if (hasResumeArrays) {
    return {
      source: "resume",
      confidence: "high",
      learnedFrom: "resume",
      savedAt
    };
  }
  if (explicitSource) {
    return {
      source: explicitSource,
      confidence: "high",
      learnedFrom: explicitLearnedFrom || explicitSource,
      savedAt
    };
  }
  const learnedFrom = String(options.hostname || "").trim() || "onboarding";
  return {
    source: "user_said",
    confidence: "high",
    learnedFrom,
    savedAt
  };
}

function shouldUpdateFieldMeta(existingMeta, nextMeta) {
  if (!existingMeta) return true;
  const currSavedAt = parseMetaTimestamp(existingMeta.savedAt);
  const nextSavedAt = parseMetaTimestamp(nextMeta.savedAt);
  if (nextSavedAt && currSavedAt) {
    if (nextSavedAt > currSavedAt) return true;
    if (nextSavedAt < currSavedAt) return false;
  } else if (!currSavedAt && nextSavedAt) {
    return true;
  } else if (currSavedAt && !nextSavedAt) {
    return false;
  }

  const currRel = SOURCE_RELIABILITY[existingMeta.source] || 0;
  const nextRel = SOURCE_RELIABILITY[nextMeta.source] || 0;
  if (nextRel > currRel) return true;
  if (nextRel < currRel) return false;

  const currConf = CONFIDENCE_RANK[existingMeta.confidence] || 0;
  const nextConf = CONFIDENCE_RANK[nextMeta.confidence] || 0;
  if (nextConf > currConf) return true;
  return false;
}

function mergeFieldMeta(existingFieldMeta, fieldsPatch, defaults, incomingMeta = {}) {
  const next = { ...(existingFieldMeta || {}) };
  const fieldKeys = new Set([
    ...Object.keys(fieldsPatch || {}),
    ...Object.keys(incomingMeta || {})
  ]);

  for (const key of fieldKeys) {
    const value = fieldsPatch?.[key];
    if (value === undefined) continue;
    const metaCandidate = {
      source: incomingMeta?.[key]?.source || defaults.source,
      confidence: incomingMeta?.[key]?.confidence || defaults.confidence,
      savedAt: incomingMeta?.[key]?.savedAt || defaults.savedAt || nowIso(),
      learnedFrom: incomingMeta?.[key]?.learnedFrom || defaults.learnedFrom
    };

    if (shouldUpdateFieldMeta(next[key], metaCandidate)) {
      next[key] = metaCandidate;
    }
  }

  return next;
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Migration & state management
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

async function migrateToV3() {
  const local = await readKey(chrome.storage.local, [STATE_KEY, ...LEGACY_KEYS]);
  const existing = local?.[STATE_KEY];
  if (existing && existing.version === 3) return existing;

  const sync = await readKey(chrome.storage.sync, LEGACY_KEYS);
  let profilesById = {};
  let activeProfileId = null;

  const v2Profiles = sync.formpilot_profiles_v2 || local.formpilot_profiles_v2;
  const v2Active =
    sync.formpilot_active_profile_id ||
    local.formpilot_active_profile_id ||
    sync.formpilot_active_profile_id_v2 ||
    local.formpilot_active_profile_id_v2;
  if (v2Profiles && typeof v2Profiles === "object") {
    const converted = {};
    for (const [id, raw] of Object.entries(v2Profiles)) {
      const p = normalizeProfile(raw, id);
      if (p) converted[id] = p;
    }
    profilesById = mergeProfiles(profilesById, converted);
    if (v2Active) activeProfileId = v2Active;
  }

  const multi = sync["applicants.v1"] || local["applicants.v1"];
  if (multi && multi.dataById) {
    const converted = {};
    for (const [id, raw] of Object.entries(multi.dataById)) {
      const p = normalizeProfile(raw, id);
      if (p) converted[id] = p;
    }
    profilesById = mergeProfiles(profilesById, converted);
    if (multi.activeApplicantId) activeProfileId = multi.activeApplicantId;
  }

  const single =
    sync["profile.v1"] ||
    local["profile.v1"] ||
    sync.profile ||
    local.profile ||
    sync.formpilot_profile ||
    local.formpilot_profile;
  const singleProfile = normalizeProfile(single, null);
  if (singleProfile) {
    profilesById = mergeProfiles(profilesById, { [singleProfile.id]: singleProfile });
  }

  const list =
    sync.formpilot_profiles ||
    local.formpilot_profiles ||
    sync.profiles ||
    local.profiles;
  if (Array.isArray(list)) {
    const converted = {};
    for (const raw of list) {
      const p = normalizeProfile(raw, null);
      if (p) converted[p.id] = p;
    }
    profilesById = mergeProfiles(profilesById, converted);
  }

  for (const [id, prof] of Object.entries(profilesById)) {
    if (isDemoProfile(prof)) delete profilesById[id];
  }

  activeProfileId = pickActiveId(activeProfileId, profilesById);
  if (!activeProfileId || !profilesById[activeProfileId]) {
    const p = emptyProfile();
    profilesById[p.id] = p;
    activeProfileId = p.id;
  }

  const state = {
    version: 3,
    activeProfileId,
    profilesById,
    settings: { autoFillEEO: false, consentEnabled: false, safeMode: true },
    updatedAt: nowIso()
  };

  await writeState(state);
  await chrome.storage.local.remove(LEGACY_KEYS);
  await chrome.storage.sync.remove(LEGACY_KEYS);
  return state;
}

function looksLikeCiphertext(value) {
  const text = String(value ?? "").trim();
  if (!text || text.length < 20) return false;
  if (text.includes(" ")) return false;
  return /^[A-Za-z0-9+/=]+$/.test(text);
}

async function migrateEncryptedProfiles(state) {
  if (!state || typeof state !== "object") return state;
  if (!state.profilesById || typeof state.profilesById !== "object") return state;

  let changed = false;
  let clearedAny = false;

  for (const id of Object.keys(state.profilesById)) {
    const profile = state.profilesById[id];
    if (!profile || profile._encrypted !== true) continue;

    const decrypted = {};
    let decryptFailed = false;

    for (const [key, value] of Object.entries(profile.fields || {})) {
      if (value === null || value === undefined || value === "") {
        decrypted[key] = value;
        continue;
      }
      try {
        const plain = await decrypt(String(value));
        if (looksLikeCiphertext(plain)) {
          decryptFailed = true;
          break;
        }
        decrypted[key] = plain;
      } catch {
        decryptFailed = true;
        break;
      }
    }

    if (decryptFailed) {
      console.warn("[FP BG] Profile", id, "decrypt failed â€” clearing");
      state.profilesById[id] = {
        ...profile,
        fields: {},
        _encrypted: false,
        updatedAt: nowIso()
      };
      clearedAny = true;
      changed = true;
      continue;
    }

    const { _encrypted: _removed, ...rest } = profile;
    state.profilesById[id] = {
      ...rest,
      fields: decrypted,
      updatedAt: nowIso()
    };
    changed = true;
  }

  if (!changed) return state;

  if (clearedAny) {
    await chrome.storage.local.remove(ONBOARDING_DONE_KEY);
  }
  state.updatedAt = nowIso();
  await writeState(state);
  return state;
}

async function getState() {
  const local = await chrome.storage.local.get([STATE_KEY]);
  if (local?.[STATE_KEY]?.version === 3) {
    let state = local[STATE_KEY];
    state = await migrateEncryptedProfiles(state);

    // Sprint 4B: decrypt all profiles read from storage.
    // decryptProfile is migration-safe: profiles without _encrypted:true
    // are returned as-is so existing plaintext data is read transparently.
    //
    // Important: do not silently clear fields on decrypt errors.
    // Returning empty field objects makes the content script think values are
    // missing from profile data. If decryption fails, surface the error so the
    // caller can react explicitly.
    const decryptedById = {};
    for (const [id, profile] of Object.entries(state.profilesById || {})) {
      decryptedById[id] = await decryptProfile(profile);
    }
    state.profilesById = decryptedById;

    let repaired = false;

    if (!state.profilesById || typeof state.profilesById !== "object") {
      state.profilesById = {};
      repaired = true;
    }
    if (!state.settings || typeof state.settings !== "object") {
      state.settings = { autoFillEEO: false, consentEnabled: false, safeMode: true };
      repaired = true;
    }

    const picked = pickActiveId(state.activeProfileId, state.profilesById);
    if (!picked || !state.profilesById?.[picked]) {
      const p = emptyProfile();
      state.profilesById[p.id] = p;
      state.activeProfileId = p.id;
      repaired = true;
    } else if (state.activeProfileId !== picked) {
      state.activeProfileId = picked;
      repaired = true;
    }

    if (repaired) {
      state.updatedAt = nowIso();
      await writeState(state);
    }
    return state;
  }
  return await migrateToV3();
}

async function recoverValidProfile(state) {
  if (!state.profilesById || typeof state.profilesById !== "object") {
    state.profilesById = {};
  }
  let recovered = false;
  let activeProfileId = pickActiveId(state.activeProfileId, state.profilesById);
  if (!activeProfileId || !state.profilesById?.[activeProfileId]) {
    const p = emptyProfile();
    state.profilesById[p.id] = p;
    activeProfileId = p.id;
    recovered = true;
  } else if (state.activeProfileId !== activeProfileId) {
    recovered = true;
  }
  state.activeProfileId = activeProfileId;
  if (recovered) {
    state.updatedAt = nowIso();
    await writeState(state);
  }
  return { state, activeProfileId, recovered };
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Masking â€” applied to any profile returned to the popup / options UI.
// Raw (unmasked) profiles are only ever delivered to verified content scripts
// via handleFillActiveProfile or handleGetProfileForFill.
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
function maskProfile(profile) {
  if (!profile) return null;
  const fields = { ...(profile.fields || {}) };
  if (fields.email) {
    const e = String(fields.email);
    const at = e.indexOf("@");
    fields.email = at > 1 ? e.slice(0, 2) + "***@" + e.slice(at + 1) : "***";
  }
  if (fields.phone) fields.phone = String(fields.phone).replace(/\d(?=\d{2})/g, "*");
  if (fields.address1) fields.address1 = String(fields.address1).slice(0, 6) + "***";
  return { ...profile, fields };
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Domain logic
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

async function setActiveProfile(profileId) {
  const state = await getState();
  if (state.profilesById?.[profileId]) {
    state.activeProfileId = profileId;
    state.updatedAt = nowIso();
    await writeState(state);
    return { ok: true, activeProfileId: state.activeProfileId, recovered: false };
  }
  const recovered = await recoverValidProfile(state);
  return { ok: true, activeProfileId: recovered.activeProfileId, recovered: true };
}

async function saveProfile(profileId, patch, options = {}) {
  const state = await getState();
  let id = profileId || state.activeProfileId;
  let current = state.profilesById?.[id];
  let recovered = false;
  if (!current) {
    const recoveredState = await recoverValidProfile(state);
    id = recoveredState.activeProfileId;
    current = recoveredState.state.profilesById?.[id];
    recovered = true;
  }
  const fieldsPatch = patch?.fields || {};
  const fields = { ...(current.fields || {}), ...fieldsPatch };
  const defaults = inferMetaDefaults(patch, options);
  const fieldMeta = mergeFieldMeta(current.fieldMeta, fieldsPatch, defaults, patch?.fieldMeta || {});
  const name = patch?.name || current.name || computeNameFromFields(fields, "Applicant");
  const rules = Array.isArray(current.rules) ? [...current.rules] : [];
  const nextUpdatedAt = normalizeStoredTimestamp(options.updatedAt);
  const next = { ...current, name, fields, fieldMeta, rules, updatedAt: nextUpdatedAt };
  state.profilesById[id] = next;
  state.updatedAt = nowIso();
  await writeState(state);
  return { ok: true, profile: next, recovered };
}

async function saveSettings(settings) {
  const state = await getState();
  state.settings = { ...(state.settings || {}), ...(settings || {}) };
  state.updatedAt = nowIso();
  await writeState(state);
  return state.settings;
}

async function createProfile(name) {
  const state = await getState();
  const p = emptyProfile();
  p.name = normalizeName(name) || p.name;
  state.profilesById[p.id] = p;
  state.activeProfileId = p.id;
  state.updatedAt = nowIso();
  await writeState(state);
  return p;
}

async function duplicateProfile(profileId) {
  const state = await getState();
  const src = state.profilesById?.[profileId || state.activeProfileId];
  if (!src) throw new Error("Unknown profile");
  const p = { ...src, id: newId(), name: `${src.name} (Copy)`, updatedAt: nowIso() };
  state.profilesById[p.id] = p;
  state.activeProfileId = p.id;
  state.updatedAt = nowIso();
  await writeState(state);
  return p;
}

async function renameProfile(profileId, name) {
  const state = await getState();
  const p = state.profilesById?.[profileId];
  if (!p) throw new Error("Unknown profile");
  p.name = normalizeName(name) || p.name;
  p.updatedAt = nowIso();
  state.updatedAt = nowIso();
  await writeState(state);
  return p;
}

async function deleteProfile(profileId) {
  const state = await getState();
  if (!state.profilesById?.[profileId]) return state;
  delete state.profilesById[profileId];
  state.activeProfileId = pickActiveId(state.activeProfileId, state.profilesById);
  if (!state.activeProfileId) {
    const p = emptyProfile();
    state.profilesById[p.id] = p;
    state.activeProfileId = p.id;
  }
  state.updatedAt = nowIso();
  await writeState(state);
  return state;
}

async function wipeLegacyAndDemo() {
  const state = await getState();
  for (const [id, prof] of Object.entries(state.profilesById || {})) {
    if (isDemoProfile(prof)) delete state.profilesById[id];
  }
  await chrome.storage.local.remove(LEGACY_KEYS);
  await chrome.storage.sync.remove(LEGACY_KEYS);
  state.activeProfileId = pickActiveId(state.activeProfileId, state.profilesById);
  if (!state.activeProfileId) {
    const p = emptyProfile();
    state.profilesById[p.id] = p;
    state.activeProfileId = p.id;
  }
  state.updatedAt = nowIso();
  await writeState(state);
  return state;
}

async function resetKeepCurrent() {
  const state = await getState();
  const current = state.profilesById?.[state.activeProfileId];
  state.profilesById = current ? { [current.id]: current } : {};
  if (!current) {
    const p = emptyProfile();
    state.profilesById[p.id] = p;
    state.activeProfileId = p.id;
  }
  state.updatedAt = nowIso();
  await writeState(state);
  return state;
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Message handlers â€” Sprint 1 Fix E (dispatch table) +
//                   Sprint 1.5 (split profile access by caller context)
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

async function handleStorageSelfTest(payload, sender) {
  const key = "formpilot_diag_test";
  const value = { t: Date.now(), nonce: Math.random().toString(16).slice(2) };
  await chrome.storage.local.set({ [key]: value });
  const read = await chrome.storage.local.get(key);
  return {
    ok: true,
    runtimeId: chrome.runtime?.id || null,
    url: sender?.url || null,
    storageArea: "local",
    writeOk: true,
    readBackMatches: JSON.stringify(read?.[key]) === JSON.stringify(value)
  };
}

async function handleGetState() {
  const state = await getState();
  return {
    ok: true,
    state: {
      ...state,
      profilesById: Object.fromEntries(
        Object.entries(state.profilesById).map(([id, p]) => [id, maskProfile(p)])
      )
    }
  };
}

/**
 * GET_ONBOARDING_STATE
 * Caller: extension pages only (onboarding/options/popup).
 * Returns only which active-profile fields are currently non-empty.
 */
async function handleGetOnboardingState(_payload, sender) {
  if (!sender.url?.startsWith("chrome-extension://")) {
    throw new Error(
      "GET_ONBOARDING_STATE: unauthorized â€” only extension pages may call this action"
    );
  }
  const state = await getState();
  const profile = state.profilesById?.[state.activeProfileId] || null;
  const fields = profile?.fields || {};
  const filledKeys = Object.keys(fields).filter((k) => {
    const v = fields[k];
    if (Array.isArray(v)) return v.length > 0;
    return v !== null && v !== undefined && String(v).trim() !== "";
  });
  return { ok: true, filledKeys };
}

/**
 * GET_ONBOARDING_STATUS
 * Caller: extension pages only (onboarding/options/popup).
 * Returns true when onboarding was explicitly completed, or when key profile
 * fields already exist on the active profile.
 */
async function handleGetOnboardingStatus(_payload, sender) {
  if (!sender.url?.startsWith("chrome-extension://")) {
    throw new Error(
      "GET_ONBOARDING_STATUS: unauthorized - only extension pages may call this action"
    );
  }

  const simple = await chrome.storage.local.get(ONBOARDING_DONE_KEY);
  if (Boolean(simple?.[ONBOARDING_DONE_KEY])) {
    return { ok: true, completed: true };
  }

  const state = await getState();
  const activeId = state.activeProfileId;
  const profile = state.profilesById?.[activeId] || null;
  const fields = profile?.fields || {};

  if (Boolean(state?.onboardingComplete)) {
    await chrome.storage.local.set({ [ONBOARDING_DONE_KEY]: true });
    return { ok: true, completed: true };
  }

  const legacyFlag = Boolean(profile?.onboardingComplete || fields?.onboardingComplete);
  if (legacyFlag) {
    state.onboardingComplete = true;
    state.updatedAt = nowIso();
    await writeState(state);
    await chrome.storage.local.set({ [ONBOARDING_DONE_KEY]: true });
    return { ok: true, completed: true };
  }

  const hasName = Boolean(String(fields.firstName || fields.fullName || "").trim());
  const hasEmail = Boolean(String(fields.email || "").trim());
  const hasAuth = Boolean(String(fields.workAuthUS || fields.workAuthorization || "").trim());
  const hasRole = Boolean(
    String(fields.currentTitle || "").trim() ||
    String(fields.resumeFileName || "").trim() ||
    (Array.isArray(fields.experience) && fields.experience.length > 0) ||
    (Array.isArray(fields.workExperience) && fields.workExperience.length > 0)
  );

  const isComplete = hasName && hasEmail && hasAuth && hasRole;
  if (isComplete) {
    await chrome.storage.local.set({ [ONBOARDING_DONE_KEY]: true });
    return { ok: true, completed: true };
  }

  return { ok: true, completed: false };
}

/**
 * SET_ONBOARDING_COMPLETE
 * Caller: extension pages only.
 * Persists a simple local key for durability across restarts and keeps a
 * backup root-state flag for migration/fallback checks.
 */
async function handleSetOnboardingComplete(_payload, sender) {
  if (!sender.url?.startsWith("chrome-extension://")) {
    throw new Error(
      "SET_ONBOARDING_COMPLETE: unauthorized - only extension pages may call this action"
    );
  }

  console.log("[FP BG] SET_ONBOARDING_COMPLETE called");
  await chrome.storage.local.set({ [ONBOARDING_DONE_KEY]: true });

  const state = await getState();
  state.onboardingComplete = true;
  state.updatedAt = nowIso();
  await writeState(state);
  console.log("[FP BG] state after:", state.onboardingComplete);
  return { ok: true, completed: true };
}

/**
 * CLEAR_ONBOARDING_COMPLETE
 * Caller: extension pages only.
 * Removes the durable local onboarding key and clears backup onboarding flags.
 */
async function handleClearOnboardingComplete(_payload, sender) {
  if (!sender.url?.startsWith("chrome-extension://")) {
    throw new Error(
      "CLEAR_ONBOARDING_COMPLETE: unauthorized - only extension pages may call this action"
    );
  }

  await chrome.storage.local.remove(ONBOARDING_DONE_KEY);

  const state = await getState();
  state.onboardingComplete = false;

  const activeId = state.activeProfileId;
  const current = activeId ? state.profilesById?.[activeId] : null;
  if (current) {
    const fields = { ...(current.fields || {}) };
    delete fields.onboardingComplete;
    state.profilesById[activeId] = {
      ...current,
      onboardingComplete: false,
      fields,
      updatedAt: nowIso()
    };
  }

  state.updatedAt = nowIso();
  await writeState(state);
  return { ok: true, completed: false };
}

// Sprint 1 Fix B: validates incoming state shape before writing.
async function handleSaveState(payload) {
  const next = payload.state;
  if (!next || next.version !== 3) {
    throw new Error("Invalid state: version must be 3");
  }
  if (
    next.profilesById !== undefined &&
    (typeof next.profilesById !== "object" || Array.isArray(next.profilesById))
  ) {
    throw new Error("Invalid state: profilesById must be a plain object");
  }
  if (next.activeProfileId !== undefined && typeof next.activeProfileId !== "string") {
    throw new Error("Invalid state: activeProfileId must be a string");
  }
  if (
    next.settings !== undefined &&
    (typeof next.settings !== "object" || Array.isArray(next.settings))
  ) {
    throw new Error("Invalid state: settings must be a plain object");
  }
  await writeState(next);
  return { ok: true, state: next };
}

function stripLargeResumeData(profile) {
  if (!profile || typeof profile !== "object") return profile;
  const fields = profile?.fields;
  if (!fields || typeof fields !== "object") return profile;
  if (!("resumeFileData" in fields)) return profile;
  const trimmedFields = { ...fields };
  delete trimmedFields.resumeFileData;
  return { ...profile, fields: trimmedFields };
}

function buildResumeMeta(fields = {}) {
  const fileName = String(fields.resumeFileName || "").trim();
  if (!fileName) return { hasResume: false };
  return {
    hasResume: true,
    fileName,
    fileSize: fields.resumeFileSize ?? null,
    uploadedAt: fields.resumeUploadedAt || null
  };
}

// â”€â”€ Sprint 1.5: Split profile access â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/**
 * GET_PROFILE_FOR_DISPLAY
 * Caller: popup / options page (extension pages only).
 * Returns: masked profile â€” safe to render in UI.
 * Rejects: any non-extension sender (content scripts, web pages).
 */
async function handleGetProfileForDisplay(payload, sender) {
  if (!sender.url?.startsWith("chrome-extension://")) {
    throw new Error(
      "GET_PROFILE_FOR_DISPLAY: unauthorized â€” only extension pages may call this action"
    );
  }
  const state = await getState();
  const profile = state.profilesById?.[state.activeProfileId] || null;
  return {
    ok: true,
    profileId: state.activeProfileId,
    profile: maskProfile(profile),
    settings: state.settings || {},
    strength: calculateStrength(profile?.fields || {})
  };
}

/**
 * GET_PROFILE_FOR_FILL
 * Caller: content script (must have sender.tab and sender.frameId).
 * Returns: full unmasked profile â€” for form autofill only.
 * Rejects: extension pages (popup/options must use GET_PROFILE_FOR_DISPLAY).
 * Logs: fill event with timestamp, tabId, and url for audit trail.
 *
 * Sprint 2: once content.js is replaced with real source modules, the
 * content script should call this action instead of receiving profile from popup.
 * Currently FILL_ACTIVE_PROFILE handles the delivery (background â†’ content).
 */
async function handleGetProfileForFill(payload, sender) {
  const isContentSender = Boolean(sender?.tab && sender?.frameId !== undefined);
  const isOnboardingSender = Boolean(
    sender?.url?.startsWith("chrome-extension://") &&
    sender.url.includes("/onboarding/onboarding.html")
  );
  if (!isContentSender && !isOnboardingSender) {
    throw new Error(
      "GET_PROFILE_FOR_FILL: unauthorized — only verified content script contexts may call this action"
    );
  }
  const state = await getState();
  const profile = state.profilesById?.[state.activeProfileId] || null;
  const safeProfile = stripLargeResumeData(profile);
  const fields = safeProfile?.fields || {};
  const resumeMeta = buildResumeMeta(profile?.fields || {});
  if (isContentSender) {
    console.log(
      `[FormPilot BG] GET_PROFILE_FOR_FILL timestamp=${nowIso()} ` +
      `tabId=${sender.tab.id} url=${sender.tab.url} frameId=${sender.frameId}`
    );
  }
  // Full unmasked profile — only returned to a verified content script context.
  return {
    ok: true,
    profileId: state.activeProfileId,
    profile: safeProfile,
    settings: state.settings || {},
    rules: Array.isArray(profile?.rules) ? profile.rules : [],
    strength: calculateStrength(fields),
    resumeMeta
  };
}

/**
 * GET_RESUME_FILE
 * Caller: content script only.
 * Returns active profile resume payload for DataTransfer upload.
 */
async function handleGetResumeFile(_payload, sender) {
  const isContentSender = Boolean(sender?.tab && sender?.frameId !== undefined);
  if (!isContentSender) {
    throw new Error("GET_RESUME_FILE: unauthorized - only content scripts may call this action");
  }
  const state = await getState();
  const profile = state.profilesById?.[state.activeProfileId] || null;
  const fields = profile?.fields || {};
  return {
    ok: true,
    resumeFileData: fields.resumeFileData || null,
    resumeFileName: fields.resumeFileName || null,
    resumeFileType: fields.resumeFileType || null,
    resumeFileSize: fields.resumeFileSize ?? null,
    resumeUploadedAt: fields.resumeUploadedAt || null
  };
}

/**
 * FILL_ACTIVE_PROFILE
 * Caller: popup (extension page only).
 * Operation: background reads the full profile from storage, then delivers it
 *   to the content script via chrome.tabs.sendMessage. The popup never touches
 *   raw PII â€” it only triggers the operation and receives a fill summary.
 *
 * Data flow:
 *   Popup â†’ [FP_BG / FILL_ACTIVE_PROFILE] â†’ Background
 *   Background reads storage â†’ chrome.tabs.sendMessage(MSG.APPLY + full profile)
 *   Content script fills form â†’ returns { filled, skipped, failed, notFound }
 *   Background â†’ [response] â†’ Popup (fill summary only, no raw PII)
 */
async function handleFillActiveProfile(payload, sender) {
  if (!sender.url?.startsWith("chrome-extension://")) {
    throw new Error(
      "FILL_ACTIVE_PROFILE: unauthorized â€” only extension pages may initiate a fill"
    );
  }

  const { tabId, frameId } = payload;
  if (typeof tabId !== "number") {
    throw new Error("FILL_ACTIVE_PROFILE: payload.tabId must be a number");
  }

  const state = await getState();
  const profile = state.profilesById?.[state.activeProfileId] || null;
  if (!profile) {
    return {
      ok: false,
      error: "no active profile",
      frameId,
      filled: [],
      skipped: [],
      failed: [],
      notFound: []
    };
  }

  const settings = state.settings || {};
  // frameId 0 is the main document; undefined also maps to 0.
  const resolvedFrameId = frameId !== undefined ? frameId : 0;

  console.log(
    `[FormPilot BG] FILL_ACTIVE_PROFILE tabId=${tabId} ` +
    `frameId=${resolvedFrameId} profileId=${profile.id}`
  );

  // Sprint 16: Duplicate application warning (main frame only to avoid repeated warnings per iframe).
  if (resolvedFrameId === 0 && !payload.confirmed) {
    try {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      const tabUrl = tab?.url || "";
      const dupCheck = await checkDuplicate(tabUrl);
      if (dupCheck.isDuplicate) {
        const latest = dupCheck.matches
          .slice()
          .sort((a, b) => Number(b.appliedAt || 0) - Number(a.appliedAt || 0))[0];
        const daysAgo = latest?.appliedAt
          ? Math.max(1, Math.round((Date.now() - Number(latest.appliedAt)) / (1000 * 60 * 60 * 24)))
          : 0;
        return {
          ok: true,
          warning: "duplicate",
          warningMessage: `âš ï¸ Looks like you may have applied here before â€” ${daysAgo} days ago. Want to continue anyway?`,
          duplicates: dupCheck.matches,
          frameId: resolvedFrameId,
          filled: [],
          skipped: [],
          failed: [],
          notFound: []
        };
      }
    } catch (_) {
      // Non-fatal â€” proceed with fill if duplicate check fails.
    }
  }

  try {
    const rules = Array.isArray(profile?.rules) ? profile.rules : [];
    const safeProfile = stripLargeResumeData(profile);
    const result = await chrome.tabs.sendMessage(
      tabId,
      {
        type: MSG.APPLY,
        frameId: resolvedFrameId,
        profile: safeProfile,
        profileId: profile.id,
        settings,
        rules
      },
      { frameId: resolvedFrameId }
    );
    const out = result || { ok: true, filled: [], skipped: [], failed: [], notFound: [] };
    // Ensure frameId is always set on results so popup can correlate frames.
    if (out.frameId === undefined) out.frameId = resolvedFrameId;

    // Sprint 11: Auto-record the application after a successful fill.
    if (out.ok && Array.isArray(out.filled) && out.filled.length > 0) {
      try {
        const tab = await chrome.tabs.get(tabId).catch(() => null);
        const title = String(tab?.title || "").trim();
        // Extract company from common title patterns: "Jobs at X", "X - Careers", "Apply to X", "X | Jobs"
        const companyMatch =
          title.match(/^(?:jobs at|apply (?:to|at))s+(.+?)(?:s*[|-â€“â€”]|$)/i)?.[1] ||
          title.match(/^(.+?)s*(?:[|-â€“â€”]s*(?:careers?|jobs?|apply|application))/i)?.[1] ||
          title.match(/^(.+?)s*[|-â€“â€”]/)?.[1] ||
          title;
        const roleMatch =
          title.match(/^(.+?)s*(?:at|@)s+/i)?.[1] ||
          title.match(/^(.+?)s*[|-â€“â€”]/)?.[1] ||
          "Unknown Role";
        await recordApplication({
          company:          (companyMatch || "Unknown").trim().slice(0, 120),
          role:             (roleMatch    || "Unknown").trim().slice(0, 120),
          url:              tab?.url || "",
          platform:         out.adapterUsed || "Generic",
          fieldsFilledCount: out.filled.length
        });
      } catch (_) {
        // Non-fatal â€” tracker record failure must not break the fill response.
      }

      // Sprint 16 Task 8: Update extension icon badge with field count.
      try {
        const count = out.filled.length;
        await chrome.action.setBadgeText({ text: String(count), tabId });
        await chrome.action.setBadgeBackgroundColor({ color: "#4f46e5", tabId });
      } catch (_) { /* Non-fatal */ }

      // Sprint 16 Task 9: Browser notification after fill.
      try {
        const filledCount = out.filled.length;
        if (filledCount > 0 && chrome.notifications) {
          chrome.notifications.create(`fp-fill-${Date.now()}`, {
            type:    "basic",
            iconUrl: chrome.runtime.getURL("assets/icon48.png"),
            title:   "FormPilot â€” Form Filled",
            message: `Filled ${filledCount} field${filledCount !== 1 ? "s" : ""} successfully.`
          });
        }
      } catch (_) { /* Non-fatal */ }
    }

    // Sprint 40: Forward fill summary to Telegram when paired.
      try {
        const summaryTab = await chrome.tabs.get(tabId).catch(() => null);
        await notifyFillComplete({
          filled: out?.filled || [],
          skipped: out?.skipped || [],
          aiCount: Number(out?.aiFilledCount || 0),
          resumeUploaded: Number(out?.fileUploadedCount || 0) > 0,
          pageTitle: summaryTab?.title || "",
          pageNumber: 1,
          totalPages: 1,
          autoAdvanced: false,
          companyName: "",
          isLastPage: false
        });
      } catch (_) {
        // Non-fatal - Telegram bridge should never break fills.
      }

    return out;
  } catch (err) {
    return {
      ok: false,
      frameId: resolvedFrameId,
      error: String(err),
      filled: [],
      skipped: [],
      failed: [{ reason: "frameNotReachable" }],
      notFound: []
    };
  }
}

// â”€â”€ Deprecated: kept for backward compatibility with options page â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
/**
 * @deprecated Use GET_PROFILE_FOR_DISPLAY from popup/options or
 *             GET_PROFILE_FOR_FILL from content scripts.
 */
async function handleGetActiveProfile() {
  console.warn(
    "[FormPilot BG] GET_ACTIVE_PROFILE is deprecated. " +
    "Use GET_PROFILE_FOR_DISPLAY (popup) or GET_PROFILE_FOR_FILL (content script)."
  );
  const state = await getState();
  const profile = state.profilesById?.[state.activeProfileId] || null;
  return {
    ok: true,
    profileId: state.activeProfileId,
    profile: maskProfile(profile), // Always masked â€” never returns raw PII.
    settings: state.settings || {}
  };
}

async function handleSetActiveProfile(payload) {
  const st = await setActiveProfile(payload.profileId);
  console.log(`[FormPilot BG] SET_ACTIVE_PROFILE activeProfileId=${st.activeProfileId}`);
  return {
    ok: true,
    activeProfileId: st.activeProfileId,
    ...(st.recovered ? { recovered: true } : {})
  };
}

async function handleSaveProfile(payload, sender) {
  const hostname = String(payload?.hostname || sender?.tab?.url || "").trim();
  const learnedFrom = (() => {
    if (!hostname) return "";
    try { return new URL(hostname).hostname; } catch { return hostname; }
  })();
  const incomingFields = payload?.fields || payload?.patch?.fields || {};
  console.log("[FP BG] SAVE_PROFILE received:", Object.keys(incomingFields || {}));
  const patch = {
    ...(payload?.patch && typeof payload.patch === "object" ? payload.patch : {}),
    fields: incomingFields
  };
  const result = await saveProfile(payload.profileId, patch, { hostname: learnedFrom });
  const p = result.profile;
  console.log("[FP BG] profile after merge:", Object.keys(p?.fields || {}));
  console.log(`[FormPilot BG] SAVE_PROFILE profileId=${p.id} updatedAt=${p.updatedAt}`);
  try {
    await syncProfileToTelegram();
  } catch {
    // Non-fatal - sync best effort.
  }
  return {
    ok: true,
    profile: p,
    ...(result.recovered ? { recovered: true } : {})
  };
}

async function handleUpdateProfileField(payload, sender) {
  if (!isExtensionPageSender(sender)) {
    throw new Error("UPDATE_PROFILE_FIELD: unauthorized");
  }

  const key = String(payload?.key || "").trim();
  if (!key) {
    return { ok: false, error: "Missing key" };
  }

  const updated = await updateActiveProfileFieldInState(key, payload?.value);
  if (!updated.ok) {
    return updated;
  }

  await syncProfileToTelegram();
  return { ok: true, key, value: payload?.value };
}

async function handleSaveSettings(payload) {
  const s = await saveSettings(payload.settings || {});
  console.log(`[FormPilot BG] SAVE_SETTINGS`);
  return { ok: true, settings: s };
}

async function handleCreateProfile(payload) {
  const p = await createProfile(payload.name || "Applicant");
  return { ok: true, profile: p };
}

async function handleDuplicateProfile(payload) {
  const p = await duplicateProfile(payload.profileId);
  return { ok: true, profile: p };
}

async function handleRenameProfile(payload) {
  const p = await renameProfile(payload.profileId, payload.name || "Applicant");
  return { ok: true, profile: p };
}

async function handleDeleteProfile(payload) {
  const st = await deleteProfile(payload.profileId);
  return { ok: true, activeProfileId: st.activeProfileId };
}

async function handleWipeLegacyAndDemo() {
  const st = await wipeLegacyAndDemo();
  return { ok: true, state: st };
}

async function handleResetKeepCurrent() {
  const st = await resetKeepCurrent();
  return { ok: true, state: st };
}

// â”€â”€ Sprint 7: Learning engine handlers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/**
 * GET_OVERRIDES
 * Caller: content script (via chrome.runtime.sendMessage).
 * Returns all learned overrides for the given hostname so the content script
 * can apply them before the label-text resolver during a fill.
 */
async function handleGetOverrides(payload) {
  const hostname = String(payload?.hostname || "");
  const overrides = await getAllOverrides(hostname);
  return { ok: true, overrides };
}

/**
 * SAVE_OVERRIDE
 * Caller: content script (correction observer â€” user changed a filled value).
 * Persists the correction keyed by hostname + field signature.
 */
async function handleSaveOverride(payload) {
  const { hostname, fieldSignature: sig, profileKey, value } = payload || {};
  if (!hostname || !sig || !profileKey) {
    return { ok: false, error: "SAVE_OVERRIDE: missing required fields" };
  }
  // Use the pre-computed sig sent by the content script directly â€” no re-hash.
  await saveOverrideBySig(hostname, sig, profileKey, String(value ?? ""), Date.now());
  const state = await getState();
  const activeId = state.activeProfileId;
  const profile = state.profilesById?.[activeId];
  if (profile) {
    const nextMeta = {
      source: "form_learned",
      confidence: "high",
      savedAt: nowIso(),
      learnedFrom: hostname
    };
    const currentMeta = profile.fieldMeta?.[profileKey];
    if (shouldUpdateFieldMeta(currentMeta, nextMeta)) {
      const fieldMeta = { ...(profile.fieldMeta || {}), [profileKey]: nextMeta };
      state.profilesById[activeId] = {
        ...profile,
        fieldMeta,
        rules: Array.isArray(profile.rules) ? profile.rules : [],
        updatedAt: nowIso()
      };
      state.updatedAt = nowIso();
      await writeState(state);
    }
  }
  return { ok: true };
}

async function handleMarkOverrideApplied(payload, sender) {
  if (!sender.tab) {
    throw new Error("MARK_OVERRIDE_APPLIED: unauthorized â€” only content scripts may call this action");
  }
  const hostname = String(payload?.hostname || "");
  const sig = String(payload?.fieldSignature || "");
  if (!hostname || !sig) {
    return { ok: false, error: "MARK_OVERRIDE_APPLIED: missing required fields" };
  }
  await incrementUseCount(hostname, sig);
  return { ok: true };
}

async function handleSaveRule(payload, sender) {
  if (!sender.url?.startsWith("chrome-extension://")) {
    throw new Error("SAVE_RULE: unauthorized â€” only extension pages may call this action");
  }
  const type = String(payload?.type || "");
  const field = String(payload?.field || "").trim();
  const note = String(payload?.note || "").trim();
  if (!["never_fill", "always_skip", "always_ask"].includes(type)) {
    throw new Error("SAVE_RULE: invalid type");
  }
  if (!field) throw new Error("SAVE_RULE: field is required");

  const rule = {
    id: newId(),
    type,
    field,
    note,
    createdAt: nowIso()
  };

  const state = await getState();
  const profile = state.profilesById?.[state.activeProfileId];
  if (!profile) throw new Error("SAVE_RULE: no active profile");
  const rules = Array.isArray(profile.rules) ? [...profile.rules, rule] : [rule];
  state.profilesById[state.activeProfileId] = {
    ...profile,
    rules,
    fieldMeta: profile.fieldMeta || {},
    updatedAt: nowIso()
  };
  state.updatedAt = nowIso();
  await writeState(state);
  return { ok: true, rule };
}

async function handleDeleteRule(payload, sender) {
  if (!sender.url?.startsWith("chrome-extension://")) {
    throw new Error("DELETE_RULE: unauthorized â€” only extension pages may call this action");
  }
  const ruleId = String(payload?.ruleId || "").trim();
  if (!ruleId) throw new Error("DELETE_RULE: ruleId is required");

  const state = await getState();
  const profile = state.profilesById?.[state.activeProfileId];
  if (!profile) return { ok: true };
  const rules = (Array.isArray(profile.rules) ? profile.rules : []).filter((r) => r?.id !== ruleId);
  state.profilesById[state.activeProfileId] = {
    ...profile,
    rules,
    fieldMeta: profile.fieldMeta || {},
    updatedAt: nowIso()
  };
  state.updatedAt = nowIso();
  await writeState(state);
  return { ok: true };
}

async function handleGetRules(_payload, sender) {
  if (!sender.url?.startsWith("chrome-extension://")) {
    throw new Error("GET_RULES: unauthorized â€” only extension pages may call this action");
  }
  const state = await getState();
  const profile = state.profilesById?.[state.activeProfileId];
  return { ok: true, rules: Array.isArray(profile?.rules) ? profile.rules : [] };
}

async function handleGetCorrections(_payload, sender) {
  if (!sender.url?.startsWith("chrome-extension://")) {
    throw new Error("GET_CORRECTIONS: unauthorized â€” only extension pages may call this action");
  }
  const corrections = await getAllCorrections();
  return { ok: true, corrections };
}

async function handlePing(message, sender) {
  const url = sender?.tab?.url || "unknown";
  console.log(`[${EXT_NAME}] PING from tab: ${url}`);
  return { type: MSG.PONG, ok: true, from: "background" };
}

async function handleDocGet(message) {
  const doc = await getDocument(message.kind);
  if (!doc) return { ok: false, error: "notFound" };
  return {
    ok: true,
    doc: {
      meta: {
        kind: doc.kind,
        name: doc.name,
        type: doc.type,
        size: doc.size,
        lastModified: doc.lastModified
      },
      buffer: doc.buffer
    }
  };
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Sprint 12: Cross-device sync handlers
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/**
 * EXPORT_STATE
 * Caller: options page (extension page only).
 * Returns the full decrypted state â€” profiles are unmasked so the export
 * contains real PII (intentional: the user is downloading their own data).
 */
async function handleExportState(_payload, sender) {
  if (!sender.url?.startsWith("chrome-extension://")) {
    throw new Error(
      "EXPORT_STATE: unauthorized â€” only extension pages may call this action"
    );
  }
  const state = await getState();
  return { ok: true, state };
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Sprint 11: Job tracker handlers
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

async function handleGetJobs() {
  const jobs = await getApplications();
  return { ok: true, jobs };
}

async function handleGetJobStats() {
  const stats = await getJobStats();
  return { ok: true, stats };
}

async function handleRecordJob(payload) {
  const record = await recordApplication(payload);
  let milestone = null;
  try {
    const jobs = await getApplications();
    const count = jobs.length;
    if (count === 1) milestone = "first_fill";
    else if (count === 5) milestone = "fifth_application";
    else if (count === 10) milestone = "tenth_application";
  } catch {
    milestone = null;
  }
  await syncJobsToTelegram();
  return { ok: true, record, milestone };
}

async function handleUpdateJob(payload) {
  await updateJobStatus(payload.id, payload.status);
  await syncJobsToTelegram();
  return { ok: true };
}

async function handleDeleteJob(payload) {
  await deleteApplication(payload.id);
  await syncJobsToTelegram();
  return { ok: true };
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Sprint 16: LinkedIn profile import handler
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/**
 * IMPORT_LINKEDIN
 * Caller: options page (extension page only).
 * Operation: sends LINKEDIN_EXTRACT to the active LinkedIn tab's content script,
 *   merges returned fields into the active profile.
 */
async function handleImportLinkedIn(payload, sender) {
  if (!sender.url?.startsWith("chrome-extension://")) {
    throw new Error("IMPORT_LINKEDIN: unauthorized â€” only extension pages may call this action");
  }

  const { tabId } = payload;
  if (typeof tabId !== "number") {
    throw new Error("IMPORT_LINKEDIN: payload.tabId must be a number");
  }

  // Verify this is a LinkedIn profile page
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || !tab.url?.includes("linkedin.com/in/")) {
    return {
      ok: false,
      error: "Please navigate to your professional profile page first."
    };
  }

  // Ask content script to extract
  let extractResult;
  try {
    extractResult = await chrome.tabs.sendMessage(tabId, { type: MSG.LINKEDIN_EXTRACT });
  } catch (err) {
    return { ok: false, error: `Could not reach page content script: ${err.message}` };
  }

  if (!extractResult?.ok) {
    return { ok: false, error: extractResult?.error || "Extraction failed" };
  }

  const fields = extractResult.fields || {};
  if (Object.keys(fields).length === 0) {
    return { ok: false, error: "No profile fields found on this page." };
  }

  // Save extracted fields to active profile
  const result = await saveProfile(null, { fields });
  console.log(`[FormPilot BG] IMPORT_LINKEDIN imported ${Object.keys(fields).length} fields`);
  return { ok: true, imported: fields, profile: result.profile };
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Sprint 14: AI proxy handler
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/**
 * Proxies an AI completion request from a content script.
 * Content scripts cannot hold API keys; this handler reads settings from
 * storage and forwards the prompt to the configured AI provider.
 *
 * Security: only content scripts (sender.tab present) may call this.
 */
function detectProvider(key) {
  const raw = String(key || "").trim();
  if (!raw) return null;
  if (raw.startsWith("AIza")) return "gemini";
  if (raw.startsWith("sk-ant")) return "claude";
  if (raw.startsWith("sk-")) return "openai";
  return null;
}

function resolveAIConfig(state) {
  const activeId = state?.activeProfileId;
  const profile = activeId ? state?.profilesById?.[activeId] : null;
  const fields = profile?.fields || {};
  const settings = state?.settings || {};

  const profileKey = String(
    fields.aiKey ||
    fields.openaiKey ||
    fields.geminiKey ||
    fields.claudeKey ||
    ""
  ).trim();
  const settingsKey = String(settings.apiKey || settings.aiKey || "").trim();
  const key = profileKey || settingsKey;

  let provider = String(fields.aiProvider || "").trim().toLowerCase();
  if (!provider) provider = detectProvider(key) || "";
  if (!provider && settings.aiProvider && settings.aiProvider !== "none") {
    provider = String(settings.aiProvider).trim().toLowerCase();
  }
  if (provider === "none") provider = "";

  return {
    key: key || "",
    provider: provider || null
  };
}

function buildAISettings(state) {
  const config = resolveAIConfig(state);
  if (!config.key || !config.provider) return null;
  return {
    aiProvider: config.provider,
    apiKey: config.key,
    ollamaUrl: state?.settings?.ollamaUrl,
    ollamaModel: state?.settings?.ollamaModel
  };
}

async function handleGetAIConfig(_payload, sender) {
  const isContentSender = Boolean(sender?.tab);
  const isExtensionSender = sender?.url?.startsWith("chrome-extension://");
  if (!isContentSender && !isExtensionSender) {
    throw new Error("GET_AI_CONFIG: unauthorized");
  }
  const state = await getState();
  const config = resolveAIConfig(state);
  if (!config.key || !config.provider) {
    return { ok: true, config: null };
  }
  return { ok: true, config };
}

async function handleAIComplete(payload, sender) {
  if (!sender.tab) {
    throw new Error("AI_COMPLETE: unauthorized - only content scripts may call this action");
  }
  const state = await getState();
  const aiSettings = buildAISettings(state);
  if (!aiSettings) return { ok: true, result: null };
  const result = await callAI(payload.prompt, aiSettings);
  return { ok: true, result };
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Sprint 17: Conversational chat assistant
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/**
 * Proxies a chat message from the content-script chat panel to the AI provider.
 * Builds a system prompt summarising the fill results so the AI can explain
 * what was filled, why something was skipped, or make corrections.
 *
 * Security: only content scripts (sender.tab present) may call this.
 */
async function handleAIChat(payload, sender) {
  if (!sender.tab) {
    throw new Error("AI_CHAT: unauthorized â€” only content scripts may call this action");
  }
  const state = await getState();
  const aiSettings = buildAISettings(state);

  // Build a context summary from fill results
  const filled  = (payload.fillResults?.filled  || []).map((f) => f.key).join(", ") || "none";
  const skipped = (payload.fillResults?.skipped || [])
    .map((f) => `${f.fieldId || f.key || "?"} (${f.reason || "unknown"})`)
    .join(", ") || "none";

  const firstName = state?.profilesById
    ? Object.values(state.profilesById ?? {})[0]?.fields?.firstName || "there"
    : "there";

  const systemContext =
    `You are FormPilot, a friendly assistant helping ${firstName} fill a job application.\n` +
    `You just filled this form:\n` +
    `  Filled fields: ${filled}\n` +
    `  Skipped fields: ${skipped}\n` +
    `Current page: ${payload.pageUrl || "job application"}\n\n` +
    `Rules: Keep replies to 2-3 sentences. Never use technical jargon. ` +
    `Speak like a helpful friend. Never fabricate profile data.`;

  const fullPrompt = `${systemContext}\n\nUser asks: "${payload.message}"\n\nReply briefly and helpfully:`;

  const result = await callAI(fullPrompt, aiSettings);
  const reply  = result?.answer || "I'm having trouble connecting. Please check your AI Brain ðŸ§  settings.";
  return { ok: true, reply };
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Sprint 40: Telegram + Railway bridge
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

async function triggerFillOnTab(tabId) {
  if (typeof tabId !== "number") {
    return { ok: false, error: "No active tab" };
  }
  try {
    const res = await chrome.tabs.sendMessage(tabId, {
      type: "FORMPILOT_TELEGRAM_TRIGGER_FILL"
    });
    fpTelegramTabId = tabId;
    return res || { ok: true };
  } catch {
    return await handleFillActiveProfile(
      { tabId, frameId: 0, confirmed: true },
      { url: chrome.runtime.getURL("options/options.html") }
    );
  }
}

async function triggerFillOnActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs?.[0];
  if (!tab?.id) return { ok: false, error: "No active tab to fill" };
  return await triggerFillOnTab(tab.id);
}

async function getTelegramTargetTabId() {
  if (typeof fpTelegramTabId === "number") {
    try {
      const tab = await chrome.tabs.get(fpTelegramTabId);
      if (tab?.id) return tab.id;
    } catch {
      fpTelegramTabId = null;
    }
  }
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs?.[0]?.id ?? null;
}

async function sendTelegramCommandToActiveTab(message = {}, tabId = null) {
  const targetTabId = typeof tabId === "number" ? tabId : await getTelegramTargetTabId();
  if (typeof targetTabId !== "number") return { ok: false, error: "No active tab" };
  try {
    const res = await chrome.tabs.sendMessage(targetTabId, message);
    fpTelegramTabId = targetTabId;
    return res || { ok: true };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

async function handleOpenAndFill(url, mode = "manual") {
  const target = String(url || "").trim();
  if (!/^https?:\/\//i.test(target)) {
    return { ok: false, error: "Invalid URL" };
  }

  const tab = await chrome.tabs.create({ url: target, active: true });
  if (!tab?.id) return { ok: false, error: "Could not open tab" };
  fpTelegramTabId = tab.id;

  await waitForTabComplete(tab.id);
  await new Promise((resolve) => setTimeout(resolve, 2000));
  if (String(mode || "").toLowerCase() === "smart") {
    const fillResult = await triggerFillOnTab(tab.id);
    return { ok: true, tabId: tab.id, fillResult, mode: "smart" };
  }
  return { ok: true, tabId: tab.id, mode: "manual" };
}

async function handleServerMessage(msg) {
  if (!msg || typeof msg !== "object") return;

  switch (msg.type) {
    case "PAIRED": {
      const chatId = String(msg.chatId || "").trim();
      if (!chatId) return;
      fpChatId = chatId;
      fpPairError = null;
      const cfg = await getTelegramConfig();
      const serverUrl = String(cfg.serverUrl || fpServerUrl || "").trim();
      await chrome.storage.local.set({
        [TELEGRAM_KEY]: {
          ...cfg,
          serverUrl,
          chatId,
          paired: true,
          pairError: null
        }
      });
      await syncProfileToTelegram();
      await syncJobsToTelegram();
      break;
    }

    case "RECONNECTED": {
      fpPairError = null;
      await setTelegramConfig({ paired: true, pairError: null });
      await syncProfileToTelegram();
      await syncJobsToTelegram();
      break;
    }

    case "TRIGGER_FILL": {
      await triggerFillOnActiveTab();
      break;
    }

    case "OPEN_AND_FILL": {
      const url = String(msg.url || "").trim();
      if (url) {
        await handleOpenAndFill(url, msg.mode || "manual");
      }
      break;
    }

    case "SAVE_AND_FILL": {
      const key = String(msg.key || "").trim();
      if (key) {
        await saveProfile(null, { fields: { [key]: msg.value } }, { hostname: "telegram" });
      }
      if (msg.fillNow !== false) {
        await triggerFillOnActiveTab();
      }
      break;
    }

    case "FILL_FIELD": {
      await sendTelegramCommandToActiveTab({
        type: "FORMPILOT_TELEGRAM_FILL_FIELD",
        fieldId: String(msg.fieldId || ""),
        fieldLabel: String(msg.fieldLabel || ""),
        key: String(msg.key || ""),
        value: msg.value
      });
      break;
    }

    case "EXECUTE_FILL_PLAN": {
      await sendTelegramCommandToActiveTab({
        type: "FORMPILOT_TELEGRAM_EXECUTE_FILL_PLAN",
        fillable: Array.isArray(msg.fillable) ? msg.fillable : [],
        skipIds: Array.isArray(msg.skipIds) ? msg.skipIds : [],
        waitForAnswers: Boolean(msg.waitForAnswers)
      });
      break;
    }

    case "FILL_WITH_ANSWERS": {
      await sendTelegramCommandToActiveTab({
        type: "FORMPILOT_TELEGRAM_FILL_WITH_ANSWERS",
        answers: Array.isArray(msg.answers) ? msg.answers : []
      });
      break;
    }

    case "UPDATE_FIELD": {
      await sendTelegramCommandToActiveTab({
        type: "FORMPILOT_TELEGRAM_UPDATE_FIELD",
        instruction: String(msg.instruction || ""),
        fieldLabel: String(msg.fieldLabel || ""),
        fieldId: String(msg.fieldId || ""),
        key: String(msg.key || ""),
        value: msg.value,
        action: String(msg.action || "fill")
      });
      break;
    }

    case "REFILL_FIELD": {
      await sendTelegramCommandToActiveTab({
        type: "FORMPILOT_TELEGRAM_REFILL_FIELD",
        fieldId: String(msg.fieldId || ""),
        fieldLabel: String(msg.fieldLabel || ""),
        key: String(msg.key || ""),
        value: msg.value
      });
      break;
    }

    case "SUBMIT_FORM": {
      await sendTelegramCommandToActiveTab({
        type: "FORMPILOT_TELEGRAM_SUBMIT_FORM"
      });
      break;
    }

    case "SAVE_PROFILE_FIELD": {
      const key = String(msg.key || "").trim();
      if (key) {
        if (Boolean(msg.merge) && Array.isArray(msg.value)) {
          const state = await getState();
          const active = state.profilesById?.[state.activeProfileId] || null;
          const existing = Array.isArray(active?.fields?.[key]) ? active.fields[key] : [];
          await saveProfile(null, {
            fields: {
              [key]: [...existing, ...msg.value]
            }
          }, { hostname: "telegram" });
        } else {
          await saveProfile(null, { fields: { [key]: msg.value } }, { hostname: "telegram" });
        }
      }
      break;
    }

    case "UPDATE_PROFILE_FIELD": {
      const key = String(msg.key || "").trim();
      try {
        const updated = await updateActiveProfileFieldInState(key, msg.value, {
          updatedAt: msg.profileUpdatedAt,
          fieldMeta: msg?.fieldMeta?.[key] || msg?.fieldMeta || null,
          source: "server_sync",
          hostname: "telegram_sync"
        });
        if (!updated.ok) {
          socketSend({
            type: "PROFILE_FIELD_SAVED",
            ok: false,
            error: updated.error || "No active profile"
          });
          break;
        }

        socketSend({
          type: "PROFILE_FIELD_SAVED",
          ok: true,
          key,
          value: msg.value
        });

        console.log("[Profile] Field updated:", key, "=", msg.value);
      } catch (err) {
        console.error("[Profile] Update error:", err?.message || err);
        socketSend({
          type: "PROFILE_FIELD_SAVED",
          ok: false,
          error: String(err?.message || err)
        });
      }
      break;
    }

    case "UPDATE_PROFILE_BATCH": {
      const fields = msg?.fields && typeof msg.fields === "object" ? msg.fields : {};
      try {
        const updated = await updateActiveProfileBatchInState(fields, {
          updatedAt: msg.profileUpdatedAt,
          fieldMeta: msg?.fieldMeta,
          source: "server_sync",
          hostname: "telegram_sync"
        });
        if (!updated.ok) {
          socketSend({
            type: "PROFILE_BATCH_SAVED",
            ok: false,
            error: updated.error || "No active profile"
          });
          break;
        }

        socketSend({
          type: "PROFILE_BATCH_SAVED",
          ok: true,
          count: updated.count
        });
      } catch (err) {
        socketSend({
          type: "PROFILE_BATCH_SAVED",
          ok: false,
          error: String(err?.message || err)
        });
      }
      break;
    }

    case "REQUEST_JOBS": {
      try {
        const jobsResult = await handleGetJobs();
        const statsResult = await handleGetJobStats();
        socketSend({
          type: "JOBS_DATA",
          payload: {
            jobs: Array.isArray(jobsResult?.jobs) ? jobsResult.jobs : [],
            stats: statsResult?.stats || {}
          }
        });
      } catch (err) {
        socketSend({
          type: "JOBS_DATA",
          payload: {
            jobs: [],
            stats: {}
          },
          error: String(err?.message || err)
        });
      }
      break;
    }

    case "UPDATE_JOB_STATUS": {
      const id = String(msg?.payload?.id || "").trim();
      const status = String(msg?.payload?.status || "").trim();
      if (!id || !status) {
        socketSend({
          type: "JOB_STATUS_UPDATED",
          payload: { id, status, ok: false }
        });
        break;
      }
      try {
        await handleUpdateJob({ id, status });
        socketSend({
          type: "JOB_STATUS_UPDATED",
          payload: { id, status, ok: true }
        });
      } catch {
        socketSend({
          type: "JOB_STATUS_UPDATED",
          payload: { id, status, ok: false }
        });
      }
      break;
    }

    case "FILL_COVER_LETTER": {
      const coverLetter = String(msg.coverLetter || msg?.payload?.coverLetter || "").trim();
      if (!coverLetter) break;

      chrome.tabs.query({
        active: true,
        currentWindow: true
      }, (tabs) => {
        const tabId = tabs?.[0]?.id;
        if (!tabId) return;
        chrome.tabs.sendMessage(tabId, {
          type: "FILL_COVER_LETTER",
          coverLetter
        }).catch?.(() => {});
      });
      break;
    }

    case "PONG": {
      break;
    }

    default:
      break;
  }
}

async function connectToServer(force = false) {
  console.log("[TG] connectToServer called");
  if (typeof WebSocket === "undefined") {
    console.log("[TG] WebSocket unavailable");
    return { ok: false, error: "WebSocket unavailable" };
  }

  const config = await getTelegramConfig();
  const serverUrlRaw = String(config.serverUrl || "").trim();
  const chatId = String(config.chatId || "").trim();
  console.log("[TG] serverUrl:", serverUrlRaw);
  console.log("[TG] chatId:", chatId);
  if (!serverUrlRaw || !chatId) {
    return { ok: false, reason: "not_configured" };
  }

  const wsUrl = normalizeSocketUrl(serverUrlRaw);
  if (!wsUrl) {
    fpPairError = "Invalid server URL";
    await setTelegramConfig({ pairError: fpPairError });
    return { ok: false, error: "Invalid server URL" };
  }

  if (!force && isSocketOpen() && fpServerUrl === wsUrl && fpChatId === chatId) {
    return { ok: true, connected: true, chatId: fpChatId };
  }

  clearReconnectTimer();
  closeSocket();
  fpServerUrl = wsUrl;
  fpChatId = chatId;
  fpWs = new WebSocket(wsUrl);

  fpWs.onopen = async () => {
    console.log("[WS] Connected to server");
    fpPairError = null;
    const cfg = await getTelegramConfig();
    const reconnectChatId = String(cfg.chatId || fpChatId || "").trim();
    if (reconnectChatId) {
      socketSend({ type: "RECONNECT", chatId: reconnectChatId });
      console.log("[WS] Sent RECONNECT for chatId:", reconnectChatId);
    } else {
      console.log("[WS] No chatId found for RECONNECT");
    }
    await setTelegramConfig({ paired: true, pairError: null });
    await syncProfileToTelegram();
    await syncJobsToTelegram();

    const pending = await chrome.storage.local.get(TELEGRAM_PENDING_URL_KEY);
    const pendingUrl = String(pending?.[TELEGRAM_PENDING_URL_KEY] || "").trim();
    if (pendingUrl) {
      await handleOpenAndFill(pendingUrl);
      await chrome.storage.local.remove(TELEGRAM_PENDING_URL_KEY);
    }
  };

  fpWs.onmessage = async (event) => {
    try {
      const msg = JSON.parse(event.data);
      await handleServerMessage(msg);
    } catch (err) {
      console.error("[FP TG] socket message error:", err?.message || err);
    }
  };

  fpWs.onclose = () => {
    console.log("[FP TG] server disconnected");
    fpWs = null;
    scheduleReconnect();
  };

  fpWs.onerror = (err) => {
    console.warn("[FP TG] socket error:", err?.message || err);
  };

  return { ok: true, connecting: true };
}

async function pairWithCode(code, serverUrl) {
  if (typeof WebSocket === "undefined") {
    return { ok: false, error: "WebSocket unavailable" };
  }

  const normalizedCode = String(code || "").trim().toUpperCase();
  const wsUrl = normalizeSocketUrl(serverUrl);
  if (!/^FP-[A-Z0-9]{4}$/.test(normalizedCode)) {
    throw new Error("Invalid pairing code");
  }
  if (!wsUrl) {
    throw new Error("Invalid server URL");
  }

  clearReconnectTimer();
  closeSocket();
  fpServerUrl = wsUrl;
  fpChatId = null;
  fpPairError = null;

  await setTelegramConfig({
    serverUrl: String(serverUrl || "").trim(),
    paired: false,
    chatId: "",
    pairError: null
  });

  fpWs = new WebSocket(wsUrl);

  fpWs.onopen = async () => {
    console.log("[FP TG] pairing socket opened");
    const state = await getState();
    const profile = state.profilesById?.[state.activeProfileId] || null;
    socketSend({
      type: "PAIR",
      code: normalizedCode,
      ...buildProfileSyncPayload(profile, state)
    });
  };

  fpWs.onmessage = async (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === "PAIR_FAILED") {
        fpPairError = String(msg.reason || "Pair failed");
        await setTelegramConfig({ paired: false, pairError: fpPairError });
        return;
      }
      await handleServerMessage(msg);
    } catch (err) {
      console.error("[FP TG] pair message error:", err?.message || err);
    }
  };

  fpWs.onclose = () => {
    console.log("[FP TG] pairing socket closed");
    fpWs = null;
    if (fpChatId) {
      scheduleReconnect();
    }
  };

  fpWs.onerror = (err) => {
    fpPairError = "Pairing failed";
    console.warn("[FP TG] pair socket error:", err?.message || err);
  };

  return { ok: true };
}

async function handleConnectTelegram(_payload, sender) {
  if (!isExtensionPageSender(sender)) {
    throw new Error("CONNECT_TELEGRAM: unauthorized");
  }
  const result = await connectToServer(true);
  return { ok: true, ...result };
}

async function handlePairCode(payload, sender) {
  if (!isExtensionPageSender(sender)) {
    throw new Error("PAIR_CODE: unauthorized");
  }
  await pairWithCode(payload?.code, payload?.serverUrl);
  return { ok: true };
}

async function handleGetTelegramStatus(_payload, sender) {
  if (!isExtensionPageSender(sender)) {
    throw new Error("GET_TELEGRAM_STATUS: unauthorized");
  }
  const cfg = await getTelegramConfig();
  return {
    ok: true,
    connected: isSocketOpen(),
    paired: Boolean(cfg.paired || fpChatId),
    chatId: fpChatId || cfg.chatId || null,
    serverUrl: cfg.serverUrl || null,
    pairError: cfg.pairError || fpPairError || null
  };
}

async function handleTelegramStatus(payload, sender) {
  if (!sender?.tab) {
    throw new Error("TELEGRAM_STATUS: unauthorized");
  }
  await notifyTelegramStatus(payload || {});
  return { ok: true };
}

async function handleGenerateCoverLetter(payload, sender) {
  if (!sender?.tab) {
    throw new Error("GENERATE_COVER_LETTER: unauthorized");
  }
  if (!isSocketOpen()) {
    return { ok: false, reason: "socket_disconnected" };
  }
  fpTelegramTabId = sender.tab.id;
  socketSend({
    type: "GENERATE_COVER_LETTER",
    payload: payload || {}
  });
  return { ok: true };
}

async function handleTelegramFillComplete(payload, sender) {
  if (!sender?.tab) {
    throw new Error("TELEGRAM_FILL_COMPLETE: unauthorized");
  }
  await notifyFillComplete(payload || {});
  return { ok: true };
}

async function handleTelegramPageComplete(payload, sender) {
  if (!sender?.tab) {
    throw new Error("TELEGRAM_PAGE_COMPLETE: unauthorized");
  }
  await notifyPageComplete(payload || {});
  return { ok: true };
}

async function handleTelegramSubmitted(payload, sender) {
  if (!sender?.tab) {
    throw new Error("TELEGRAM_SUBMITTED: unauthorized");
  }
  await notifySubmitted(payload || {});
  return { ok: true };
}

async function handleTelegramSubmitFailed(payload, sender) {
  if (!sender?.tab) {
    throw new Error("TELEGRAM_SUBMIT_FAILED: unauthorized");
  }
  await notifySubmitFailed(payload || {});
  return { ok: true };
}

async function handleFormSnapshot(payload, sender) {
  if (!sender?.tab) {
    throw new Error("FORM_SNAPSHOT: unauthorized");
  }
  if (!isSocketOpen()) {
    return { ok: false, reason: "socket_disconnected" };
  }
  fpTelegramTabId = sender.tab.id;
  socketSend({
    type: "FORM_SNAPSHOT",
    payload: payload || {},
    tabId: sender.tab.id
  });
  return { ok: true };
}

async function handleFormBlocked(payload, sender) {
  if (!sender?.tab) {
    throw new Error("FORM_BLOCKED: unauthorized");
  }
  if (!isSocketOpen()) {
    return { ok: false, reason: "socket_disconnected" };
  }
  fpTelegramTabId = sender.tab.id;
  socketSend({
    type: "FORM_BLOCKED",
    blocker: payload || {},
    tabId: sender.tab.id
  });
  return { ok: true };
}

async function handleFieldUpdated(payload, sender) {
  if (!sender?.tab) {
    throw new Error("FIELD_UPDATED: unauthorized");
  }
  if (!isSocketOpen()) {
    return { ok: false, reason: "socket_disconnected" };
  }
  fpTelegramTabId = sender.tab.id;
  socketSend({
    type: "FIELD_UPDATED",
    payload: payload || {},
    tabId: sender.tab.id
  });
  return { ok: true };
}

async function handleFieldUpdateFailed(payload, sender) {
  if (!sender?.tab) {
    throw new Error("FIELD_UPDATE_FAILED: unauthorized");
  }
  if (!isSocketOpen()) {
    return { ok: false, reason: "socket_disconnected" };
  }
  fpTelegramTabId = sender.tab.id;
  socketSend({
    type: "FIELD_UPDATE_FAILED",
    payload: payload || {},
    tabId: sender.tab.id
  });
  return { ok: true };
}

async function initTelegramSocketOnStartup() {
  const cfg = await getTelegramConfig();
  const serverUrlRaw = String(cfg.serverUrl || "").trim();
  const chatId = String(cfg.chatId || "").trim();
  if (!serverUrlRaw || !chatId) {
    return { ok: false, reason: "not_configured", hook: TELEGRAM_INIT_HOOK };
  }

  fpChatId = chatId;
  fpServerUrl = normalizeSocketUrl(serverUrlRaw) || serverUrlRaw;
  const result = await connectToServer();
  return { ...result, hook: TELEGRAM_INIT_HOOK };
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Dispatch tables (Sprint 1 Fix E + Sprint 1.5 additions)
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/** Sub-action dispatch for messages with type "FP_BG". */
const BG_ACTION_HANDLERS = {
  STORAGE_SELF_TEST:           handleStorageSelfTest,
  GET_STATE:                   handleGetState,
  [BG_ACTIONS.GET_ONBOARDING_STATE]: handleGetOnboardingState,
  [BG_ACTIONS.GET_ONBOARDING_STATUS]: handleGetOnboardingStatus,
  [BG_ACTIONS.SET_ONBOARDING_COMPLETE]: handleSetOnboardingComplete,
  [BG_ACTIONS.CLEAR_ONBOARDING_COMPLETE]: handleClearOnboardingComplete,
  SAVE_STATE:                  handleSaveState,

  // Sprint 1.5: Split profile access by caller context.
  [BG_ACTIONS.GET_PROFILE_FOR_DISPLAY]: handleGetProfileForDisplay,
  [BG_ACTIONS.GET_PROFILE_FOR_FILL]:    handleGetProfileForFill,
  [BG_ACTIONS.GET_RESUME_FILE]:         handleGetResumeFile,
  [BG_ACTIONS.GET_AI_CONFIG]:           handleGetAIConfig,
  [BG_ACTIONS.FILL_ACTIVE_PROFILE]:     handleFillActiveProfile,

  // @deprecated â€” kept for backward compat with options page.
  [BG_ACTIONS.GET_ACTIVE_PROFILE]:      handleGetActiveProfile,

  SET_ACTIVE_PROFILE:          handleSetActiveProfile,
  SAVE_PROFILE:                handleSaveProfile,
  UPDATE_PROFILE_FIELD:        handleUpdateProfileField,
  SAVE_SETTINGS:               handleSaveSettings,
  CREATE_PROFILE:              handleCreateProfile,
  DUPLICATE_PROFILE:           handleDuplicateProfile,
  RENAME_PROFILE:              handleRenameProfile,
  DELETE_PROFILE:              handleDeleteProfile,
  WIPE_ALL_LEGACY_AND_DEMO:    handleWipeLegacyAndDemo,
  RESET_KEEP_CURRENT:          handleResetKeepCurrent,

  // Sprint 7: Learning engine
  GET_OVERRIDES:               handleGetOverrides,
  SAVE_OVERRIDE:               handleSaveOverride,
  [BG_ACTIONS.MARK_OVERRIDE_APPLIED]: handleMarkOverrideApplied,
  [BG_ACTIONS.GET_CORRECTIONS]:       handleGetCorrections,

  // Sprint 21: Profile rules
  [BG_ACTIONS.SAVE_RULE]:      handleSaveRule,
  [BG_ACTIONS.DELETE_RULE]:    handleDeleteRule,
  [BG_ACTIONS.GET_RULES]:      handleGetRules,

  // Sprint 11: Job tracker
  [BG_ACTIONS.GET_JOBS]:      handleGetJobs,
  [BG_ACTIONS.GET_JOB_STATS]: handleGetJobStats,
  [BG_ACTIONS.RECORD_JOB]:    handleRecordJob,
  [BG_ACTIONS.UPDATE_JOB]:    handleUpdateJob,
  [BG_ACTIONS.DELETE_JOB]:    handleDeleteJob,

  // Sprint 12: Cross-device sync
  [BG_ACTIONS.EXPORT_STATE]:  handleExportState,

  // Sprint 14: AI proxy (content script â†’ background â†’ AI provider)
  [BG_ACTIONS.AI_COMPLETE]:   handleAIComplete,

  // Sprint 16: LinkedIn profile import
  [BG_ACTIONS.IMPORT_LINKEDIN]: handleImportLinkedIn,

  // Sprint 17: Conversational chat assistant (content script â†’ background â†’ AI)
  [BG_ACTIONS.AI_CHAT]: handleAIChat,

  // Sprint 40: Telegram + Railway bridge
  [BG_ACTIONS.CONNECT_TELEGRAM]:    handleConnectTelegram,
  [BG_ACTIONS.PAIR_CODE]:           handlePairCode,
  [BG_ACTIONS.GET_TELEGRAM_STATUS]: handleGetTelegramStatus,
  GENERATE_COVER_LETTER:            handleGenerateCoverLetter,
  [TELEGRAM_ACTIONS.STATUS]:        handleTelegramStatus,
  [TELEGRAM_ACTIONS.FORM_SNAPSHOT]: handleFormSnapshot,
  [TELEGRAM_ACTIONS.FORM_BLOCKED]:  handleFormBlocked,
  [TELEGRAM_ACTIONS.FIELD_UPDATED]: handleFieldUpdated,
  [TELEGRAM_ACTIONS.FIELD_UPDATE_FAILED]: handleFieldUpdateFailed,
  [TELEGRAM_ACTIONS.FILL_COMPLETE]: handleTelegramFillComplete,
  [TELEGRAM_ACTIONS.PAGE_COMPLETE]: handleTelegramPageComplete,
  [TELEGRAM_ACTIONS.SUBMITTED]:     handleTelegramSubmitted,
  [TELEGRAM_ACTIONS.SUBMIT_FAILED]: handleTelegramSubmitFailed
};

async function handleFpBg(message, sender) {
  const handler = BG_ACTION_HANDLERS[message.action];
  if (!handler) {
    return { ok: false, error: `Unknown FP_BG action: ${message.action}` };
  }
  return await handler(message.payload || {}, sender);
}

/** Top-level message type dispatch. */
const MSG_TYPE_HANDLERS = {
  FP_BG:          handleFpBg,
  [MSG.PING]:     handlePing,
  [MSG.DOC_GET]:  handleDocGet
};

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Runtime event listeners
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

// â”€â”€ Sprint 16: Keyboard shortcut (Alt+Shift+F) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "fill-form") return;

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;

    const state = await getState();
    const profile = state.profilesById?.[state.activeProfileId] || null;
    if (!profile) return;

    const settings = state.settings || {};
    const rules = Array.isArray(profile?.rules) ? profile.rules : [];
    await chrome.tabs.sendMessage(
      tab.id,
      { type: MSG.APPLY, frameId: 0, profile, profileId: profile.id, settings, rules },
      { frameId: 0 }
    );
  } catch (err) {
    console.error(`[${EXT_NAME}] keyboard shortcut error`, err);
  }
});

// Sprint 16 Task 8: Clear badge when a tab starts loading a new page.
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    chrome.action.setBadgeText({ text: "", tabId }).catch(() => {});
  }
});

chrome.runtime.onInstalled.addListener(async (details) => {
  console.log(`[${EXT_NAME}] installed reason=${details.reason}`);
  await migrateToV3();
  const state = await getState();
  await migrateEncryptedProfiles(state);
  ensureTelegramKeepAliveAlarm();
  await initTelegramSocketOnStartup().catch(() => {});
  if (details.reason === "install") {
    chrome.tabs.create({ url: chrome.runtime.getURL("onboarding/onboarding.html") });
  }
});

chrome.runtime.onStartup.addListener(async () => {
  await migrateToV3();
  const state = await getState();
  await migrateEncryptedProfiles(state);
  ensureTelegramKeepAliveAlarm();
  await initTelegramSocketOnStartup().catch(() => {});
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message?.type) return;
  const handler = MSG_TYPE_HANDLERS[message.type];
  if (!handler) return;

  (async () => {
    try {
      const result = await handler(message, sender);
      sendResponse(result);
    } catch (err) {
      console.error(`[${EXT_NAME}] background error`, err);
      sendResponse({ type: "ERROR", ok: false, error: String(err) });
    }
  })();

  // Return true keeps the message channel open for the async response.
  return true;
});

// Best-effort reconnect for already paired Telegram sessions when the
// service worker wakes outside onStartup/onInstalled hooks.
// Always init on service worker startup
(async function init() {
  console.log("[BG] Service worker started - initTelegramSocketOnStartup");
  ensureTelegramKeepAliveAlarm();
  await initTelegramSocketOnStartup();
})().catch((err) => {
  console.warn("[BG] init failed:", err?.message || err);
});

