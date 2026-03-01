/**
 * exportImport.test.js — Unit tests for the Sprint 12 backup/restore utilities.
 *
 * Tests cover the pure utility functions (serializeBackup, parseBackup).
 * Drive API calls (syncStateToDrive, restoreStateFromDrive) require real
 * OAuth tokens and fetch() against Google's servers — those are integration-
 * level and are not tested here per the Sprint 12 spec.
 */

import { describe, it, expect } from "vitest";
import {
  serializeBackup,
  parseBackup,
  BACKUP_VERSION,
  DRIVE_FILE_NAME
} from "../../src/shared/exportImport.js";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeState(overrides = {}) {
  return {
    version: 3,
    activeProfileId: "abc123",
    profilesById: {
      abc123: {
        id: "abc123",
        name: "Alice",
        fields: { firstName: "Alice", lastName: "Smith", email: "alice@example.com" },
        updatedAt: "2026-02-22T00:00:00.000Z"
      }
    },
    settings: { autoFillEEO: false, consentEnabled: false, safeMode: false },
    updatedAt: "2026-02-22T00:00:00.000Z",
    ...overrides
  };
}

// ── serializeBackup ───────────────────────────────────────────────────────────

describe("serializeBackup", () => {
  it("produces valid JSON containing version 3 and _exportedAt", () => {
    const state = makeState();
    const json = serializeBackup(state);
    const parsed = JSON.parse(json);

    expect(parsed.version).toBe(BACKUP_VERSION);
    expect(typeof parsed._exportedAt).toBe("number");
    expect(parsed.activeProfileId).toBe("abc123");
  });

  it("throws for a state with the wrong version", () => {
    const bad = makeState({ version: 2 });
    expect(() => serializeBackup(bad)).toThrow(/version/i);
  });

  it("throws when called with a non-object", () => {
    expect(() => serializeBackup(null)).toThrow();
    expect(() => serializeBackup("not a state")).toThrow();
  });
});

// ── parseBackup ───────────────────────────────────────────────────────────────

describe("parseBackup", () => {
  it("returns a valid state object from a correct v3 backup string", () => {
    const state = makeState();
    const json = serializeBackup(state);
    const result = parseBackup(json);

    expect(result.version).toBe(3);
    expect(result.activeProfileId).toBe("abc123");
    expect(result.profilesById).toBeDefined();
  });

  it("strips _exportedAt from the result", () => {
    const state = makeState();
    const json = serializeBackup(state);
    const result = parseBackup(json);

    expect(result._exportedAt).toBeUndefined();
  });

  it("throws for a backup with version !== 3", () => {
    const bad = JSON.stringify({ version: 2, profilesById: {}, activeProfileId: "x" });
    expect(() => parseBackup(bad)).toThrow(/version/i);
  });

  it("throws for malformed JSON", () => {
    expect(() => parseBackup("{ this is not json }")).toThrow(/not valid JSON/i);
  });

  it("throws when profilesById is missing", () => {
    const bad = JSON.stringify({ version: 3, activeProfileId: "x" });
    expect(() => parseBackup(bad)).toThrow(/profilesById/i);
  });
});

// ── Constants sanity ──────────────────────────────────────────────────────────

describe("module constants", () => {
  it("BACKUP_VERSION is 3", () => {
    expect(BACKUP_VERSION).toBe(3);
  });

  it("DRIVE_FILE_NAME is formpilot-sync.json", () => {
    expect(DRIVE_FILE_NAME).toBe("formpilot-sync.json");
  });
});
