/**
 * sprint17-background.test.js
 *
 * Tests for Sprint 17 background.js additions:
 *   - AI_CHAT action security (content-script-only gate)
 *   - AI_CHAT returns { ok, reply } on success
 *   - AI_CHAT falls back gracefully when callAI returns null
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import "../../src/background.js";

const FAKE_ID = "pid-s17";
const INITIAL_STATE = {
  version: 3,
  activeProfileId: FAKE_ID,
  profilesById: {
    [FAKE_ID]: {
      id: FAKE_ID,
      name: "Sprint 17 User",
      fields: { firstName: "Sprint", lastName: "User", email: "s17@example.com" },
      updatedAt: 0,
    },
  },
  settings: { aiProvider: "none", aiKey: "" },
  updatedAt: 0,
};

function makeStorageGet(state) {
  return vi.fn(async (keys) => {
    const arr = Array.isArray(keys) ? keys : [keys];
    if (arr.includes("formpilot_state_v3")) return { formpilot_state_v3: state };
    return {};
  });
}

beforeEach(() => {
  globalThis.chrome.storage.local.get = makeStorageGet(INITIAL_STATE);
  globalThis.chrome.storage.local.set = vi.fn(async () => {});
  globalThis.chrome.tabs.sendMessage = vi.fn(async () => ({
    ok: true, filled: [], skipped: [], failed: [], notFound: []
  }));
});

async function sendFpBg(action, payload = {}, sender = {}) {
  return globalThis.dispatchExtMessage(
    { type: "FP_BG", action, payload },
    sender
  );
}

const CONTENT_SENDER = { tab: { id: 1, url: "https://jobs.example.com" }, frameId: 0 };
const POPUP_SENDER   = { url: "chrome-extension://fakeid/popup.html" };

// ── AI_CHAT security gate ─────────────────────────────────────────────────────

describe("AI_CHAT — security gate", () => {
  it("rejects requests from popup (no sender.tab)", async () => {
    const res = await sendFpBg("AI_CHAT", { message: "hello" }, POPUP_SENDER);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unauthorized/i);
  });

  it("rejects requests from bare web page (no sender.tab)", async () => {
    const res = await sendFpBg("AI_CHAT", { message: "hello" }, { url: "https://evil.example" });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unauthorized/i);
  });

  it("allows requests from content scripts (sender.tab present)", async () => {
    // callAI will attempt a fetch → will fail in jsdom (no network).
    // But the handler should not throw with an "unauthorized" error.
    const res = await sendFpBg(
      "AI_CHAT",
      { message: "What did you fill?", fillResults: { filled: [], skipped: [] } },
      CONTENT_SENDER
    );
    // May be ok:true with fallback reply or ok:false from network error —
    // either way it must NOT be the auth error.
    if (res.ok === false) {
      expect(res.error).not.toMatch(/unauthorized/i);
    }
  });
});

// ── AI_CHAT response shape ────────────────────────────────────────────────────

describe("AI_CHAT — response shape", () => {
  it("returns fallback reply when callAI returns null (no provider configured)", async () => {
    // With aiProvider: "none", callAI returns null → handler uses fallback string.
    const res = await sendFpBg(
      "AI_CHAT",
      {
        message: "Why did you skip the salary field?",
        fillResults: {
          filled:  [{ key: "email" }, { key: "phone" }],
          skipped: [{ fieldId: "salary", reason: "sensitive" }],
        },
        pageUrl: "https://jobs.example.com/apply",
      },
      CONTENT_SENDER
    );
    // When AI provider is "none" / disabled, callAI returns null.
    // The handler should still return { ok:true, reply: <fallback string> }.
    expect(res.ok).toBe(true);
    expect(typeof res.reply).toBe("string");
    expect(res.reply.length).toBeGreaterThan(0);
  });

  it("includes a human-readable fallback when network unavailable", async () => {
    // Same as above: no network in jsdom → fallback message used.
    const res = await sendFpBg(
      "AI_CHAT",
      { message: "Hello!", fillResults: { filled: [], skipped: [] } },
      CONTENT_SENDER
    );
    if (res.ok) {
      // Fallback reply must not be empty
      expect(res.reply).toBeTruthy();
    } else {
      // Error path — must not be an auth error
      expect(res.error).not.toMatch(/unauthorized/i);
    }
  });
});
