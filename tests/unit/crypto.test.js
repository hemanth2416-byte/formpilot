/**
 * crypto.test.js
 *
 * Tests for src/shared/crypto.js.
 *
 * Web Crypto (crypto.subtle, crypto.getRandomValues) is available natively
 * in Node 18+ via globalThis.crypto — no mocking required.
 *
 * The module-level _keyCache means all tests in this file share the same
 * AES-GCM key, which is correct: encrypt() and decrypt() calls within a
 * single test run must use the same key for the round-trip to work.
 */

import { describe, it, expect, vi } from "vitest";
import {
  encrypt,
  decrypt,
  encryptProfile,
  decryptProfile,
  PII_FIELDS
} from "../../src/shared/crypto.js";

// ── encrypt / decrypt ─────────────────────────────────────────────────────────

describe("encrypt / decrypt — basic behaviour", () => {
  it("encrypt() returns a string (V1 plaintext mode)", async () => {
    const plaintext = "hello@example.com";
    const result    = await encrypt(plaintext);
    expect(typeof result).toBe("string");
    expect(result).toBe(plaintext);
  });

  it("round-trip: decrypt(encrypt(x)) === x", async () => {
    const plaintext = "test@example.org";
    const cipher    = await encrypt(plaintext);
    expect(await decrypt(cipher)).toBe(plaintext);
  });

  it("round-trip works for unicode / special characters", async () => {
    const plaintext = "Jäné Ö'Brien 🚀";
    expect(await decrypt(await encrypt(plaintext))).toBe(plaintext);
  });

  it("two encrypt() calls on the same plaintext return the same value in V1 mode", async () => {
    const plaintext = "same value";
    const a = await encrypt(plaintext);
    const b = await encrypt(plaintext);
    expect(a).toBe(b);
  });

  it("ciphertext is a valid base64 string", async () => {
    const cipher = await encrypt("test");
    expect(() => atob(cipher)).not.toThrow();
  });

  it("does not persist crypto keys in V1 plaintext mode", async () => {
    const sessionStore = {};
    const localStore = {};
    const read = (store, keys) => {
      const arr = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of arr) {
        if (Object.prototype.hasOwnProperty.call(store, k)) out[k] = store[k];
      }
      return out;
    };
    const write = (store, patch) => {
      Object.assign(store, patch || {});
    };

    globalThis.chrome.storage.session.get.mockImplementation(async (keys) => read(sessionStore, keys));
    globalThis.chrome.storage.session.set.mockImplementation(async (patch) => write(sessionStore, patch));
    globalThis.chrome.storage.local.get.mockImplementation(async (keys) => read(localStore, keys));
    globalThis.chrome.storage.local.set.mockImplementation(async (patch) => write(localStore, patch));

    vi.resetModules();
    const modA = await import("../../src/shared/crypto.js");
    const cipher = await modA.encrypt("resume-safe");
    expect(localStore.fp_local_key_v1).toBeUndefined();
    expect(sessionStore.fp_session_key).toBeUndefined();

    // Simulate browser restart: session storage cleared, but local key remains.
    delete sessionStore.fp_session_key;

    vi.resetModules();
    const modB = await import("../../src/shared/crypto.js");
    const plain = await modB.decrypt(cipher);
    expect(plain).toBe("resume-safe");
    expect(sessionStore.fp_session_key).toBeUndefined();
  });
});

// ── encryptProfile / decryptProfile ───────────────────────────────────────────

const SAMPLE_PROFILE = {
  id:        "test-uuid-001",
  name:      "Jane Smith",
  updatedAt: "2026-01-01T00:00:00.000Z",
  fields: {
    firstName: "Jane",
    lastName:  "Smith",
    email:     "jane@example.org",
    phone:     "5550001111",
    city:      "San Francisco",
    state:     "CA"
  }
};

describe("encryptProfile()", () => {
  it("keeps PII fields as plaintext in V1 mode", async () => {
    const enc = await encryptProfile(SAMPLE_PROFILE);
    expect(enc.fields.email).toBe("jane@example.org");
    expect(enc.fields.firstName).toBe("Jane");
    expect(enc.fields.phone).toBe("5550001111");
  });

  it("leaves non-PII fields (id, name, updatedAt) untouched", async () => {
    const enc = await encryptProfile(SAMPLE_PROFILE);
    expect(enc.id).toBe(SAMPLE_PROFILE.id);
    expect(enc.name).toBe(SAMPLE_PROFILE.name);
    expect(enc.updatedAt).toBe(SAMPLE_PROFILE.updatedAt);
  });

  it("does not set _encrypted in V1 mode", async () => {
    const enc = await encryptProfile(SAMPLE_PROFILE);
    expect(enc._encrypted).toBeUndefined();
  });

  it("does not mutate the original profile object", async () => {
    const copy = JSON.parse(JSON.stringify(SAMPLE_PROFILE));
    await encryptProfile(SAMPLE_PROFILE);
    expect(SAMPLE_PROFILE.fields.email).toBe(copy.fields.email);
  });
});

describe("decryptProfile()", () => {
  it("round-trip: decryptProfile(encryptProfile(p)) deep-equals original", async () => {
    const enc = await encryptProfile(SAMPLE_PROFILE);
    const dec = await decryptProfile(enc);
    expect(dec).toEqual(SAMPLE_PROFILE);
  });

  it("removes _encrypted flag from the returned object", async () => {
    const enc = await encryptProfile(SAMPLE_PROFILE);
    const dec = await decryptProfile(enc);
    expect(dec._encrypted).toBeUndefined();
  });

  it("returns a non-encrypted profile unchanged (migration safety)", async () => {
    const plain = { ...SAMPLE_PROFILE, fields: { email: "plain@example.com" } };
    const result = await decryptProfile(plain);
    expect(result).toEqual(plain);
    expect(result.fields.email).toBe("plain@example.com");
  });

  it("returns null/undefined as-is", async () => {
    expect(await decryptProfile(null)).toBeNull();
    expect(await decryptProfile(undefined)).toBeUndefined();
  });
});

// ── PII_FIELDS export ─────────────────────────────────────────────────────────

describe("PII_FIELDS", () => {
  it("is a non-empty array of strings", () => {
    expect(Array.isArray(PII_FIELDS)).toBe(true);
    expect(PII_FIELDS.length).toBeGreaterThan(0);
    for (const f of PII_FIELDS) expect(typeof f).toBe("string");
  });

  it("includes core identity and contact fields", () => {
    for (const field of ["firstName", "lastName", "email", "phone"]) {
      expect(PII_FIELDS).toContain(field);
    }
  });
});
