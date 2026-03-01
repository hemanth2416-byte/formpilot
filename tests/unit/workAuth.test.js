/**
 * workAuth.test.js — Tests for expanded work authorization fields.
 *
 * Covers:
 *  - questionPatterns.js new patterns (workAuthType, requiresSponsorshipNow/Future, stemOptEligible)
 *  - userContext.js new preference fields
 */

import { describe, it, expect } from "vitest";
import { QUESTION_PATTERNS, matchQuestionPattern } from "../../src/shared/questionPatterns.js";
import { buildUserContext } from "../../src/shared/userContext.js";

// ── questionPatterns: new Sprint 16 patterns ──────────────────────────────────

describe("questionPatterns — Sprint 16 work auth expansions", () => {
  it("matches work auth type question to workAuthType key", () => {
    const result = matchQuestionPattern("What is your work authorization type?");
    expect(result).not.toBeNull();
    expect(result.key).toBe("workAuthType");
    expect(result.answerType).toBe("choice");
  });

  it("matches immigration status question to workAuthType key", () => {
    const result = matchQuestionPattern("Please indicate your immigration status");
    expect(result).not.toBeNull();
    expect(result.key).toBe("workAuthType");
  });

  it("matches sponsorship now question to requiresSponsorshipNow", () => {
    const result = matchQuestionPattern("Will you require sponsorship now to begin employment?");
    expect(result).not.toBeNull();
    expect(result.key).toBe("requiresSponsorshipNow");
    expect(result.answerType).toBe("yesno");
  });

  it("matches sponsorship in future question to requiresSponsorshipFuture", () => {
    // "sponsorship in the future" — sponsor appears before future, so the future pattern fires.
    const result = matchQuestionPattern("Will you need visa sponsorship in the future?");
    expect(result).not.toBeNull();
    expect(result.key).toBe("requiresSponsorshipFuture");
  });

  it("matches STEM OPT question to stemOptEligible", () => {
    const result = matchQuestionPattern("Are you eligible for STEM OPT extension?");
    expect(result).not.toBeNull();
    expect(result.key).toBe("stemOptEligible");
    expect(result.answerType).toBe("yesno");
  });

  it("still matches generic sponsorship question to visaSponsorship", () => {
    const result = matchQuestionPattern("Will you require visa sponsorship?");
    expect(result).not.toBeNull();
    expect(result.key).toBe("visaSponsorship");
  });

  it("still matches work authorization to workAuthUS", () => {
    const result = matchQuestionPattern("Are you legally authorized to work in the United States?");
    expect(result).not.toBeNull();
    expect(result.key).toBe("workAuthUS");
  });

  it("total QUESTION_PATTERNS count is >= 19 (15 original + 4 new + 1 modified)", () => {
    expect(QUESTION_PATTERNS.length).toBeGreaterThanOrEqual(19);
  });
});

// ── userContext: new preference fields ────────────────────────────────────────

describe("buildUserContext — Sprint 16 work auth fields", () => {
  it("includes workAuthType in preferences", async () => {
    const ctx = await buildUserContext({ fields: { workAuthType: "h1b" } });
    expect(ctx.preferences.workAuthType).toBe("h1b");
  });

  it("includes requiresSponsorshipNow in preferences", async () => {
    const ctx = await buildUserContext({ fields: { requiresSponsorshipNow: "no" } });
    expect(ctx.preferences.requiresSponsorshipNow).toBe("no");
  });

  it("includes requiresSponsorshipFuture in preferences", async () => {
    const ctx = await buildUserContext({ fields: { requiresSponsorshipFuture: "yes" } });
    expect(ctx.preferences.requiresSponsorshipFuture).toBe("yes");
  });

  it("includes stemOptEligible in preferences", async () => {
    const ctx = await buildUserContext({ fields: { stemOptEligible: "yes" } });
    expect(ctx.preferences.stemOptEligible).toBe("yes");
  });

  it("includes visaExpiryDate in preferences", async () => {
    const ctx = await buildUserContext({ fields: { visaExpiryDate: "2026-05-15" } });
    expect(ctx.preferences.visaExpiryDate).toBe("2026-05-15");
  });

  it("defaults missing new fields to empty string", async () => {
    const ctx = await buildUserContext({ fields: { firstName: "Jane" } });
    expect(ctx.preferences.workAuthType).toBe("");
    expect(ctx.preferences.requiresSponsorshipNow).toBe("");
    expect(ctx.preferences.stemOptEligible).toBe("");
  });
});
