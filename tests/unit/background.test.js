import { describe, it, expect, vi, beforeEach } from "vitest";
import { encryptProfile } from "../../src/shared/crypto.js";

// Import background.js at module top-level so its onMessage.addListener call
// fires exactly once. ES modules are cached, so subsequent imports (in other
// tests within this file) are no-ops. The chrome-mock setup file captures the
// listener into _messageListeners and keeps it there for the duration of this
// test file (afterEach does NOT clear _messageListeners).
import "../../src/background.js";

const FAKE_PROFILE_ID = "test-profile-id";
const FAKE_PROFILE = {
  id: FAKE_PROFILE_ID,
  name: "Test User",
  fields: {
    firstName: "Test",
    lastName: "User",
    email: "test@example.org",
    phone: "5550001234",
    address1: "1 Test Street"
  },
  updatedAt: new Date().toISOString()
};

const INITIAL_STATE = {
  version: 3,
  activeProfileId: FAKE_PROFILE_ID,
  profilesById: { [FAKE_PROFILE_ID]: FAKE_PROFILE },
  settings: { autoFillEEO: false, consentEnabled: false, safeMode: true },
  updatedAt: new Date().toISOString()
};

function makeStorageGet(state) {
  return vi.fn(async (keys) => {
    const arr = Array.isArray(keys) ? keys : [keys];
    if (arr.includes("formpilot_state_v3")) {
      return { formpilot_state_v3: state };
    }
    return {};
  });
}

beforeEach(() => {
  // Reset storage mock to return a clean valid v3 state before each test.
  globalThis.chrome.storage.local.get = makeStorageGet(INITIAL_STATE);
  globalThis.chrome.storage.local.set = vi.fn(async () => {});
  // tabs.sendMessage default: success with empty fill result
  globalThis.chrome.tabs.sendMessage = vi.fn(async () => ({
    ok: true, filled: [], skipped: [], failed: [], notFound: []
  }));
});

// Helper: send a FP_BG message via the captured listener
async function sendFpBg(action, payload = {}, sender = {}) {
  return globalThis.dispatchExtMessage(
    { type: "FP_BG", action, payload },
    sender
  );
}

const POPUP_SENDER = { url: "chrome-extension://fakeid/popup.html" };
const CONTENT_SENDER = {
  tab: { id: 1, url: "https://jobs.example.com" },
  frameId: 0
};
const WEB_PAGE_SENDER = { url: "https://malicious.example.com" };

// ── GET_PROFILE_FOR_DISPLAY ───────────────────────────────────────────────────

describe("GET_PROFILE_FOR_DISPLAY", () => {
  it("rejects requests from web pages (non-extension sender)", async () => {
    const res = await sendFpBg("GET_PROFILE_FOR_DISPLAY", {}, WEB_PAGE_SENDER);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unauthorized/i);
  });

  it("rejects requests from content scripts (sender.tab present)", async () => {
    const res = await sendFpBg("GET_PROFILE_FOR_DISPLAY", {}, CONTENT_SENDER);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unauthorized/i);
  });

  it("returns masked profile for popup sender", async () => {
    const res = await sendFpBg("GET_PROFILE_FOR_DISPLAY", {}, POPUP_SENDER);
    expect(res.ok).toBe(true);
    expect(res.profile).not.toBeNull();
    // email must be masked
    expect(res.profile.fields.email).not.toBe("test@example.org");
    expect(res.profile.fields.email).toContain("***");
    // phone must be masked (digits replaced with *)
    expect(res.profile.fields.phone).not.toBe("5550001234");
    expect(res.profile.fields.phone).toContain("*");
    // address must be truncated
    expect(res.profile.fields.address1).toContain("***");
    expect(res.profile.fields.address1).not.toBe("1 Test Street");
  });

  it("returns settings alongside masked profile", async () => {
    const res = await sendFpBg("GET_PROFILE_FOR_DISPLAY", {}, POPUP_SENDER);
    expect(res.ok).toBe(true);
    expect(res.settings).toBeDefined();
    expect(typeof res.settings.autoFillEEO).toBe("boolean");
  });
});

// ── GET_PROFILE_FOR_FILL ─────────────────────────────────────────────────────

describe("GET_PROFILE_FOR_FILL", () => {
  it("rejects requests from extension pages (popup sender, no sender.tab)", async () => {
    const res = await sendFpBg("GET_PROFILE_FOR_FILL", {}, POPUP_SENDER);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unauthorized/i);
  });

  it("rejects requests with no sender context (no tab, no frameId)", async () => {
    const res = await sendFpBg("GET_PROFILE_FOR_FILL", {}, {});
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unauthorized/i);
  });

  it("returns UNMASKED profile for verified content script sender", async () => {
    const res = await sendFpBg("GET_PROFILE_FOR_FILL", {}, CONTENT_SENDER);
    expect(res.ok).toBe(true);
    expect(res.profile).not.toBeNull();
    // email must be UNMASKED
    expect(res.profile.fields.email).toBe("test@example.org");
    // phone must be UNMASKED
    expect(res.profile.fields.phone).toBe("5550001234");
    // address must be UNMASKED
    expect(res.profile.fields.address1).toBe("1 Test Street");
  });

  it("decrypts encrypted profile fields before returning to content script", async () => {
    const encrypted = await encryptProfile(FAKE_PROFILE);
    const encryptedState = {
      ...INITIAL_STATE,
      profilesById: { [FAKE_PROFILE_ID]: encrypted }
    };
    globalThis.chrome.storage.local.get = makeStorageGet(encryptedState);

    const res = await sendFpBg("GET_PROFILE_FOR_FILL", {}, CONTENT_SENDER);
    expect(res.ok).toBe(true);
    expect(res.profile.fields.firstName).toBe("Test");
    expect(res.profile.fields.email).toBe("test@example.org");
    expect(res.profile.fields.phone).toBe("5550001234");
  });
});

// â”€â”€ GET_AI_CONFIG â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

describe("GET_RESUME_FILE", () => {
  it("rejects requests from extension pages", async () => {
    const res = await sendFpBg("GET_RESUME_FILE", {}, POPUP_SENDER);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unauthorized/i);
  });

  it("returns active profile resume payload for content scripts", async () => {
    const stateWithResume = {
      ...INITIAL_STATE,
      profilesById: {
        [FAKE_PROFILE_ID]: {
          ...FAKE_PROFILE,
          fields: {
            ...FAKE_PROFILE.fields,
            resumeFileName: "resume.pdf",
            resumeFileData: "data:application/pdf;base64,JVBERi0x",
            resumeFileType: "application/pdf"
          }
        }
      }
    };
    globalThis.chrome.storage.local.get = makeStorageGet(stateWithResume);

    const res = await sendFpBg("GET_RESUME_FILE", {}, CONTENT_SENDER);
    expect(res.ok).toBe(true);
    expect(res.resumeFileName).toBe("resume.pdf");
    expect(res.resumeFileType).toBe("application/pdf");
    expect(res.resumeFileData).toContain("data:application/pdf;base64");
  });
});

describe("GET_AI_CONFIG", () => {
  it("rejects requests from web pages", async () => {
    const res = await sendFpBg("GET_AI_CONFIG", {}, WEB_PAGE_SENDER);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unauthorized/i);
  });

  it("returns provider+key from active profile fields", async () => {
    const stateWithKey = {
      ...INITIAL_STATE,
      profilesById: {
        [FAKE_PROFILE_ID]: {
          ...FAKE_PROFILE,
          fields: {
            ...FAKE_PROFILE.fields,
            aiKey: "AIzaTestGeminiKey"
          }
        }
      }
    };
    globalThis.chrome.storage.local.get = makeStorageGet(stateWithKey);

    const res = await sendFpBg("GET_AI_CONFIG", {}, CONTENT_SENDER);
    expect(res.ok).toBe(true);
    expect(res.config).toEqual({
      key: "AIzaTestGeminiKey",
      provider: "gemini"
    });
  });

  it("returns null config when key is not available", async () => {
    const res = await sendFpBg("GET_AI_CONFIG", {}, CONTENT_SENDER);
    expect(res.ok).toBe(true);
    expect(res.config).toBeNull();
  });
});

// ── FILL_ACTIVE_PROFILE ───────────────────────────────────────────────────────

describe("FILL_ACTIVE_PROFILE", () => {
  it("rejects requests from web pages", async () => {
    const res = await sendFpBg(
      "FILL_ACTIVE_PROFILE",
      { tabId: 1, frameId: 0 },
      WEB_PAGE_SENDER
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unauthorized/i);
  });

  it("rejects when tabId is missing or not a number", async () => {
    const res = await sendFpBg(
      "FILL_ACTIVE_PROFILE",
      { frameId: 0 },
      POPUP_SENDER
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/tabId/i);
  });

  it("sends MSG.APPLY to the tab via chrome.tabs.sendMessage with full (unmasked) profile", async () => {
    const res = await sendFpBg(
      "FILL_ACTIVE_PROFILE",
      { tabId: 1, frameId: 0 },
      POPUP_SENDER
    );
    // The chrome mock returns ok: true by default
    expect(res.ok).toBe(true);

    // chrome.tabs.sendMessage must have been called with MSG.APPLY
    expect(globalThis.chrome.tabs.sendMessage).toHaveBeenCalledOnce();
    const [calledTabId, calledMsg] = globalThis.chrome.tabs.sendMessage.mock.calls[0];
    expect(calledTabId).toBe(1);
    expect(calledMsg.type).toBe("FORMPILOT_APPLY");
    // Profile passed to content script must be the FULL (unmasked) profile
    expect(calledMsg.profile.fields.email).toBe("test@example.org");
    expect(calledMsg.profile.fields.phone).toBe("5550001234");
  });
});

// ── SAVE_STATE — validation ───────────────────────────────────────────────────

describe("SAVE_STATE — payload validation", () => {
  it("rejects state with version !== 3", async () => {
    const res = await sendFpBg(
      "SAVE_STATE",
      { state: { version: 2, profilesById: {}, activeProfileId: "x" } },
      POPUP_SENDER
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/version/i);
  });

  it("rejects state with profilesById as an array", async () => {
    const res = await sendFpBg(
      "SAVE_STATE",
      { state: { version: 3, profilesById: [], activeProfileId: "x" } },
      POPUP_SENDER
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/profilesById/i);
  });

  it("rejects state with non-string activeProfileId", async () => {
    const res = await sendFpBg(
      "SAVE_STATE",
      { state: { version: 3, profilesById: {}, activeProfileId: 42 } },
      POPUP_SENDER
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/activeProfileId/i);
  });

  it("rejects state with settings as an array", async () => {
    const res = await sendFpBg(
      "SAVE_STATE",
      { state: { version: 3, profilesById: {}, activeProfileId: "x", settings: [] } },
      POPUP_SENDER
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/settings/i);
  });

  it("accepts valid v3 state", async () => {
    const validState = {
      version: 3,
      activeProfileId: "x",
      profilesById: {},
      settings: { autoFillEEO: false }
    };
    const res = await sendFpBg("SAVE_STATE", { state: validState }, POPUP_SENDER);
    expect(res.ok).toBe(true);
  });
});

// ── Unknown action ────────────────────────────────────────────────────────────

describe("background — unknown action handling", () => {
  it("returns ok: false for unknown FP_BG action", async () => {
    const res = await sendFpBg("TOTALLY_UNKNOWN_ACTION", {}, POPUP_SENDER);
    expect(res).toBeDefined();
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unknown/i);
  });
});
