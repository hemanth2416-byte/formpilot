/**
 * jobStore.test.js — Unit tests for the Sprint 11 job application tracker store.
 *
 * chrome.storage.local is mocked via tests/setup/chrome-mock.js.
 * Each test sets up its own in-memory store by mocking get/set with
 * a shared object so read-after-write works correctly within a test.
 */

import { describe, it, expect, beforeEach } from "vitest";
import {
  recordApplication,
  getApplications,
  updateStatus,
  deleteApplication,
  getStats
} from "../../src/shared/jobStore.js";

// ── In-memory storage helper ──────────────────────────────────────────────────
// Mirrors the pattern used in learningStore.test.js:
// replaces the vi.fn() mock with a real read/write Map so that
// save → read round-trips work correctly within a single test.

function makeStorage() {
  const db = {};
  chrome.storage.local.get.mockImplementation(async (key) => {
    const k = Array.isArray(key) ? key[0] : key;
    return k ? { [k]: db[k] } : { ...db };
  });
  chrome.storage.local.set.mockImplementation(async (obj) => {
    Object.assign(db, obj);
  });
  chrome.storage.local.remove.mockImplementation(async (key) => {
    const k = Array.isArray(key) ? key[0] : key;
    delete db[k];
  });
  return db;
}

beforeEach(() => {
  makeStorage();
});

// ── recordApplication ─────────────────────────────────────────────────────────

describe("recordApplication", () => {
  it("saves a record with the correct shape and defaults", async () => {
    const rec = await recordApplication({
      company: "Acme Corp",
      role: "Software Engineer",
      url: "https://acme.example.com/apply",
      platform: "Greenhouse",
      fieldsFilledCount: 12
    });

    expect(rec.id).toBeTruthy();
    expect(rec.company).toBe("Acme Corp");
    expect(rec.role).toBe("Software Engineer");
    expect(rec.url).toBe("https://acme.example.com/apply");
    expect(rec.platform).toBe("Greenhouse");
    expect(rec.status).toBe("applied");
    expect(rec.fieldsFilledCount).toBe(12);
    expect(rec.notes).toBe("");
    expect(typeof rec.appliedAt).toBe("number");
  });

  it("persists the record so getApplications returns it", async () => {
    await recordApplication({ company: "LoopCo", role: "PM", platform: "Indeed" });
    const all = await getApplications();
    expect(all.length).toBe(1);
    expect(all[0].company).toBe("LoopCo");
  });

  it("accumulates multiple records", async () => {
    await recordApplication({ company: "Alpha", role: "Dev",    platform: "Generic" });
    await recordApplication({ company: "Beta",  role: "Design", platform: "Workday" });
    const all = await getApplications();
    expect(all.length).toBe(2);
  });
});

// ── getApplications ────────────────────────────────────────────────────────────

describe("getApplications", () => {
  it("returns empty array when store is empty", async () => {
    const all = await getApplications();
    expect(Array.isArray(all)).toBe(true);
    expect(all.length).toBe(0);
  });

  it("returns records sorted newest first", async () => {
    await recordApplication({ company: "First",  role: "Eng", platform: "Generic" });
    await new Promise((r) => setTimeout(r, 10));
    await recordApplication({ company: "Second", role: "Eng", platform: "Generic" });

    const all = await getApplications();
    expect(all[0].company).toBe("Second");
    expect(all[1].company).toBe("First");
  });
});

// ── updateStatus ───────────────────────────────────────────────────────────────

describe("updateStatus", () => {
  it("changes the status of an existing record", async () => {
    const rec = await recordApplication({ company: "Zeta", role: "QA", platform: "Lever" });
    await updateStatus(rec.id, "interviewing");
    const all = await getApplications();
    const updated = all.find((j) => j.id === rec.id);
    expect(updated.status).toBe("interviewing");
  });

  it("throws for an invalid status", async () => {
    const rec = await recordApplication({ company: "X", role: "Y", platform: "Generic" });
    await expect(updateStatus(rec.id, "unknown-status")).rejects.toThrow(/invalid status/i);
  });

  it("does nothing if id is not found (no crash)", async () => {
    await expect(updateStatus("non-existent-id", "rejected")).resolves.toBeUndefined();
  });
});

// ── deleteApplication ─────────────────────────────────────────────────────────

describe("deleteApplication", () => {
  it("removes the record with the matching id", async () => {
    const rec = await recordApplication({ company: "Omega", role: "CTO", platform: "Ashby" });
    await recordApplication({ company: "Gamma", role: "Dev",  platform: "Generic" });

    await deleteApplication(rec.id);
    const all = await getApplications();
    expect(all.length).toBe(1);
    expect(all[0].company).toBe("Gamma");
  });

  it("does nothing for a non-existent id (no crash)", async () => {
    await recordApplication({ company: "Solo", role: "Eng", platform: "Generic" });
    await expect(deleteApplication("bad-id")).resolves.toBeUndefined();
    const all = await getApplications();
    expect(all.length).toBe(1);
  });
});

// ── getStats ───────────────────────────────────────────────────────────────────

describe("getStats", () => {
  it("returns safe defaults when store is empty (no crashes)", async () => {
    const stats = await getStats();
    expect(stats.totalApplied).toBe(0);
    expect(stats.thisWeek).toBe(0);
    expect(stats.interviewing).toBe(0);
    expect(stats.responseRate).toBe(0);
    expect(stats.totalFieldsFilled).toBe(0);
    expect(stats.hoursSaved).toBe(0);
  });

  it("calculates responseRate correctly from interviewing + rejected", async () => {
    const b = await recordApplication({ company: "B", role: "Dev", platform: "Generic" });
    const c = await recordApplication({ company: "C", role: "Dev", platform: "Generic" });
    await recordApplication({ company: "D", role: "Dev", platform: "Generic" });
    await recordApplication({ company: "A", role: "Dev", platform: "Generic" });

    await updateStatus(b.id, "interviewing");
    await updateStatus(c.id, "rejected");

    const stats = await getStats();
    expect(stats.totalApplied).toBe(4);
    expect(stats.responseRate).toBe(50);
    expect(stats.interviewing).toBe(1);
  });

  it("thisWeek counts only records applied in the last 7 days", async () => {
    await recordApplication({ company: "OldCo", role: "Dev", platform: "Generic" });
    const stored = await chrome.storage.local.get("formpilot_jobs_v1");
    const jobs = stored["formpilot_jobs_v1"];
    jobs[0].appliedAt = Date.now() - 9 * 24 * 60 * 60 * 1000;
    await chrome.storage.local.set({ "formpilot_jobs_v1": jobs });

    await recordApplication({ company: "NewCo", role: "Eng", platform: "Generic" });

    const stats = await getStats();
    expect(stats.totalApplied).toBe(2);
    expect(stats.thisWeek).toBe(1);
  });

  it("returns totalFieldsFilled as a number", async () => {
    await recordApplication({ company: "A", role: "Eng", platform: "Generic", fieldsFilledCount: 7 });
    await recordApplication({ company: "B", role: "Eng", platform: "Generic", fieldsFilledCount: 13 });
    const stats = await getStats();
    expect(typeof stats.totalFieldsFilled).toBe("number");
    expect(stats.totalFieldsFilled).toBe(20);
  });

  it("returns hoursSaved as a number", async () => {
    await recordApplication({ company: "A", role: "Eng", platform: "Generic", fieldsFilledCount: 12 });
    const stats = await getStats();
    expect(typeof stats.hoursSaved).toBe("number");
  });

  it("calculates hoursSaved from totalFieldsFilled with 1 decimal rounding", async () => {
    await recordApplication({ company: "A", role: "Eng", platform: "Generic", fieldsFilledCount: 20 });
    await recordApplication({ company: "B", role: "Eng", platform: "Generic", fieldsFilledCount: 40 });
    const stats = await getStats();
    const expected = Math.round((((20 + 40) * 15) / 3600) * 10) / 10;
    expect(stats.totalFieldsFilled).toBe(60);
    expect(stats.hoursSaved).toBe(expected);
  });
});
