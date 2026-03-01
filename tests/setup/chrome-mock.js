import { vi, afterEach } from "vitest";

// ── Chrome API global mock ───────────────────────────────────────────────────
// Captures onMessage.addListener callbacks so tests can dispatch messages
// directly without needing a real extension environment.

const _messageListeners = [];

const chrome = {
  runtime: {
    id: "fakeid",
    sendMessage: vi.fn(),
    onMessage: {
      addListener: vi.fn((fn) => {
        _messageListeners.push(fn);
      }),
      removeListener: vi.fn()
    },
    onInstalled: {
      addListener: vi.fn()
    },
    onStartup: {
      addListener: vi.fn()
    },
    getURL: vi.fn((path) => `chrome-extension://fakeid/${path}`)
  },
  storage: {
    local: {
      get: vi.fn(async () => ({})),
      set: vi.fn(async () => {}),
      remove: vi.fn(async () => {})
    },
    sync: {
      get: vi.fn(async () => ({})),
      set: vi.fn(async () => {}),
      remove: vi.fn(async () => {})
    },
    // Sprint 4B: session storage for the AES-GCM session key (background only).
    // Returns empty by default so crypto.js always generates a fresh key per test.
    session: {
      get: vi.fn(async () => ({})),
      set: vi.fn(async () => {}),
      remove: vi.fn(async () => {})
    }
  },
  tabs: {
    sendMessage: vi.fn(async () => ({ ok: true, filled: [], skipped: [], failed: [], notFound: [] })),
    query: vi.fn(async () => []),
    get: vi.fn(async () => ({})),
    onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
    onRemoved: { addListener: vi.fn(), removeListener: vi.fn() }
  },
  // Sprint 12: identity mock — getAuthToken calls the callback with a fake token.
  // Tests that need to simulate token failure should override via mockImplementation.
  identity: {
    getAuthToken: vi.fn((_opts, cb) => { if (cb) cb("fake-oauth-token"); }),
    removeCachedAuthToken: vi.fn((_opts, cb) => { if (cb) cb(); }),
    getRedirectURL: vi.fn(() => "https://fakeid.chromiumapp.org/")
  },
  // Sprint 16: keyboard commands
  commands: {
    onCommand: { addListener: vi.fn() },
    getAll: vi.fn(async () => [])
  },
  // Sprint 16: badge + notifications
  action: {
    setBadgeText: vi.fn(),
    setBadgeBackgroundColor: vi.fn(),
    setTitle: vi.fn()
  },
  notifications: {
    create: vi.fn(),
    clear: vi.fn()
  }
};

// Expose on globalThis so any module that references `chrome` directly works
globalThis.chrome = chrome;

// ── CSS.escape polyfill ───────────────────────────────────────────────────────
// jsdom does not expose CSS.escape. scanner.js calls CSS.escape() to build
// label[for="..."] selectors. Add a standards-compliant polyfill so the
// scanner works inside the jsdom test environment.
if (typeof globalThis.CSS === "undefined") {
  globalThis.CSS = {};
}
if (typeof globalThis.CSS.escape !== "function") {
  globalThis.CSS.escape = function cssescape(value) {
    value = String(value);
    let result = "";
    for (let i = 0; i < value.length; i++) {
      const char = value[i];
      const code = value.charCodeAt(i);
      if (code === 0) { result += "\uFFFD"; continue; }
      if ((code >= 1 && code <= 31) || code === 127) {
        result += "\\" + code.toString(16) + " "; continue;
      }
      // Leading digit
      if (i === 0 && code >= 0x30 && code <= 0x39) {
        result += "\\" + code.toString(16) + " "; continue;
      }
      // Digit after a leading hyphen
      if (i === 1 && code >= 0x30 && code <= 0x39 && value.charCodeAt(0) === 0x2D) {
        result += "\\" + code.toString(16) + " "; continue;
      }
      // Non-ASCII, letters, digits, hyphen, underscore — pass through unchanged
      if (code >= 0x80 || /[a-zA-Z0-9_-]/.test(char)) { result += char; continue; }
      result += "\\" + char;
    }
    return result;
  };
}

/**
 * Dispatch a message to all registered onMessage listeners.
 * Simulates chrome.runtime.sendMessage arriving in the background.
 *
 * @param {object} message  - The message object (must have `type` or `action`)
 * @param {object} sender   - Fake sender object (tab, url, frameId, etc.)
 * @returns {Promise<any>}  - Resolves to the first non-undefined handler response
 */
async function dispatchExtMessage(message, sender = {}) {
  let response;
  for (const listener of _messageListeners) {
    const result = await new Promise((resolve) => {
      const maybeResult = listener(message, sender, resolve);
      // If the listener returned true it will call sendResponse asynchronously;
      // if it returns a value or nothing, resolve immediately.
      if (maybeResult !== true) resolve(maybeResult);
    });
    if (result !== undefined) {
      response = result;
      break;
    }
  }
  return response;
}

// Make the helper available globally for tests
globalThis._messageListeners = _messageListeners;
globalThis.dispatchExtMessage = dispatchExtMessage;

// ── Cleanup after each test ──────────────────────────────────────────────────
// NOTE: _messageListeners is intentionally NOT cleared here.
// background.js registers its onMessage listener once at module-import time
// (ES module caching). Clearing the array would make the background listener
// invisible to dispatchExtMessage on every test after the first.
// Tests that register their own ad-hoc listeners should clean up themselves.
afterEach(() => {
  vi.clearAllMocks();

  // Re-apply default mock implementations that clearAllMocks() resets.
  chrome.storage.local.get.mockResolvedValue({});
  chrome.storage.local.set.mockResolvedValue(undefined);
  chrome.storage.session.get.mockResolvedValue({});
  chrome.storage.session.set.mockResolvedValue(undefined);
  chrome.tabs.sendMessage.mockResolvedValue({
    ok: true, filled: [], skipped: [], failed: [], notFound: []
  });

  // Re-apply identity default (callback style).
  chrome.identity.getAuthToken.mockImplementation((_opts, cb) => {
    if (cb) cb("fake-oauth-token");
  });
  chrome.identity.removeCachedAuthToken.mockImplementation((_opts, cb) => {
    if (cb) cb();
  });
});
