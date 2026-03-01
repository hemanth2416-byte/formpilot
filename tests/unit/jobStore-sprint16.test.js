/**
 * jobStore-sprint16.test.js — Tests for the checkDuplicate() function added in Sprint 16.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { recordApplication, checkDuplicate } from "../../src/shared/jobStore.js";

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

beforeEach(() => {
  makeStorage();
});

describe("checkDuplicate()", () => {
  it("returns isDuplicate:false when no previous applications exist", async () => {
    const result = await checkDuplicate("https://jobs.greenhouse.io/company/apply");
    expect(result.isDuplicate).toBe(false);
    expect(result.matches).toHaveLength(0);
  });

  it("returns isDuplicate:true when same hostname applied within 30 days", async () => {
    await recordApplication({
      company: "Acme",
      role: "Engineer",
      url: "https://jobs.greenhouse.io/acme/apply?ref=1",
      platform: "Greenhouse",
      fieldsFilledCount: 5
    });

    const result = await checkDuplicate("https://jobs.greenhouse.io/acme/apply?ref=2");
    expect(result.isDuplicate).toBe(true);
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].company).toBe("Acme");
  });

  it("returns isDuplicate:false when application is from a different hostname", async () => {
    await recordApplication({
      company: "Acme",
      role: "Engineer",
      url: "https://jobs.lever.co/acme/apply",
      platform: "Lever",
      fieldsFilledCount: 5
    });

    const result = await checkDuplicate("https://jobs.greenhouse.io/acme/apply");
    expect(result.isDuplicate).toBe(false);
  });

  it("returns isDuplicate:false for null/undefined URL", async () => {
    const r1 = await checkDuplicate(null);
    expect(r1.isDuplicate).toBe(false);
    const r2 = await checkDuplicate(undefined);
    expect(r2.isDuplicate).toBe(false);
  });

  it("counts multiple matches from the same hostname", async () => {
    await recordApplication({ company: "X", role: "A", url: "https://workday.com/job/1", platform: "Workday", fieldsFilledCount: 3 });
    await recordApplication({ company: "X", role: "B", url: "https://workday.com/job/2", platform: "Workday", fieldsFilledCount: 3 });

    const result = await checkDuplicate("https://workday.com/job/3");
    expect(result.isDuplicate).toBe(true);
    expect(result.matches).toHaveLength(2);
  });
});
