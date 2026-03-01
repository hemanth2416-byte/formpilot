/**
 * learningStore.test.js
 *
 * Tests for src/shared/learningStore.js.
 *
 * chrome.storage.local is mocked via tests/setup/chrome-mock.js.
 * Each test sets up its own in-memory store by mocking get/set with
 * a shared object so read-after-write works correctly within a test.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  fieldSignature,
  saveOverride,
  saveOverrideBySig,
  getOverride,
  getAllOverrides,
  incrementUseCount
} from "../../src/shared/learningStore.js";

// ── In-memory storage helper ─────────────────────────────────────────────────
// Replaces the chrome.storage.local mock with a real read/write Map so that
// save → read round-trips work inside a single test.

function makeStorage() {
  const db = {};
  chrome.storage.local.get.mockImplementation(async (key) => {
    const k = Array.isArray(key) ? key[0] : key;
    return k ? { [k]: db[k] } : { ...db };
  });
  chrome.storage.local.set.mockImplementation(async (obj) => {
    Object.assign(db, obj);
  });
  return db;
}

const HOST = "boards.greenhouse.io";
const FIELD = { labelText: "First name", name: "first_name", id: "field_first" };

beforeEach(() => {
  makeStorage();
});

// ── fieldSignature ────────────────────────────────────────────────────────────

describe("fieldSignature", () => {
  it("returns a non-empty string", () => {
    expect(typeof fieldSignature(FIELD)).toBe("string");
    expect(fieldSignature(FIELD).length).toBeGreaterThan(0);
  });

  it("is deterministic — same input always produces same hash", () => {
    expect(fieldSignature(FIELD)).toBe(fieldSignature({ ...FIELD }));
  });

  it("differs for fields with different labels", () => {
    const other = { labelText: "Last name", name: "last_name", id: "field_last" };
    expect(fieldSignature(FIELD)).not.toBe(fieldSignature(other));
  });

  it("handles missing attributes gracefully", () => {
    expect(() => fieldSignature({})).not.toThrow();
    expect(typeof fieldSignature({})).toBe("string");
  });
});

// ── getOverride — no data ─────────────────────────────────────────────────────

describe("getOverride — no stored data", () => {
  it("returns null when no override exists for the field", async () => {
    const result = await getOverride(HOST, FIELD);
    expect(result).toBeNull();
  });

  it("returns null for an unknown hostname", async () => {
    await saveOverride(HOST, FIELD, "firstName", "Jane");
    const result = await getOverride("other.example.com", FIELD);
    expect(result).toBeNull();
  });
});

// ── saveOverride → getOverride round-trip ─────────────────────────────────────

describe("saveOverride → getOverride", () => {
  it("stores and retrieves the override correctly", async () => {
    await saveOverride(HOST, FIELD, "firstName", "Jane");
    const result = await getOverride(HOST, FIELD);
    expect(result).not.toBeNull();
    expect(result.profileKey).toBe("firstName");
    expect(result.value).toBe("Jane");
  });

  it("sets useCount to 1 on first save", async () => {
    await saveOverride(HOST, FIELD, "firstName", "Jane");
    const result = await getOverride(HOST, FIELD);
    expect(result.useCount).toBe(1);
  });

  it("increments useCount on repeated saveOverride calls", async () => {
    await saveOverride(HOST, FIELD, "firstName", "Jane");
    await saveOverride(HOST, FIELD, "firstName", "Janet");
    const result = await getOverride(HOST, FIELD);
    expect(result.useCount).toBe(2);
    expect(result.value).toBe("Janet");
  });

  it("useCount >= 3 sets promoted = true", async () => {
    await saveOverride(HOST, FIELD, "firstName", "A");
    await saveOverride(HOST, FIELD, "firstName", "B");
    await saveOverride(HOST, FIELD, "firstName", "C");
    const result = await getOverride(HOST, FIELD);
    expect(result.useCount).toBe(3);
    expect(result.promoted).toBe(true);
  });

  it("promoted is false when useCount < 3", async () => {
    await saveOverride(HOST, FIELD, "firstName", "A");
    await saveOverride(HOST, FIELD, "firstName", "B");
    const result = await getOverride(HOST, FIELD);
    expect(result.useCount).toBe(2);
    expect(result.promoted).toBe(false);
  });
});

// ── saveOverrideBySig ─────────────────────────────────────────────────────────

describe("saveOverrideBySig", () => {
  it("stores using a pre-computed signature and retrieves via getOverride", async () => {
    const sig = fieldSignature(FIELD);
    await saveOverrideBySig(HOST, sig, "email", "jane@example.com");
    // getOverride re-computes the sig from the field object — should match
    const result = await getOverride(HOST, FIELD);
    expect(result).not.toBeNull();
    expect(result.profileKey).toBe("email");
    expect(result.value).toBe("jane@example.com");
  });
});

// ── getAllOverrides ────────────────────────────────────────────────────────────

describe("getAllOverrides", () => {
  it("returns an empty array when no overrides exist", async () => {
    const list = await getAllOverrides(HOST);
    expect(Array.isArray(list)).toBe(true);
    expect(list).toHaveLength(0);
  });

  it("returns only overrides for the requested hostname", async () => {
    const field2 = { labelText: "Email", name: "email", id: "field_email" };
    await saveOverride(HOST, FIELD,  "firstName", "Jane");
    await saveOverride(HOST, field2, "email",     "jane@example.com");
    await saveOverride("other.site.com", FIELD, "firstName", "Other");

    const list = await getAllOverrides(HOST);
    expect(list).toHaveLength(2);
    expect(list.every((o) => o.hostname === HOST)).toBe(true);
  });
});

// ── incrementUseCount ─────────────────────────────────────────────────────────

describe("incrementUseCount", () => {
  it("increments useCount on an existing override", async () => {
    await saveOverride(HOST, FIELD, "firstName", "Jane");
    const sig = fieldSignature(FIELD);
    await incrementUseCount(HOST, sig);
    const result = await getOverride(HOST, FIELD);
    expect(result.useCount).toBe(2);
  });

  it("is a no-op when the override does not exist", async () => {
    // Should not throw even when the key is missing
    await expect(incrementUseCount(HOST, "nonexistent-sig")).resolves.not.toThrow();
  });

  it("sets promoted = true once useCount reaches 3 via incrementUseCount", async () => {
    await saveOverride(HOST, FIELD, "firstName", "Jane"); // useCount=1
    const sig = fieldSignature(FIELD);
    await incrementUseCount(HOST, sig); // useCount=2
    await incrementUseCount(HOST, sig); // useCount=3
    const result = await getOverride(HOST, FIELD);
    expect(result.useCount).toBe(3);
    expect(result.promoted).toBe(true);
  });
});
