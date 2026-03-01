/**
 * userContext.test.js
 * Tests for src/shared/userContext.js
 */

import { describe, it, expect } from "vitest";
import { buildUserContext, buildLLMPrompt } from "../../src/shared/userContext.js";

// ── buildUserContext ───────────────────────────────────────────────────────────

describe("buildUserContext", () => {
  it("maps profile.fields to structured context", async () => {
    const profile = {
      fields: {
        firstName: "Jane", lastName: "Smith",
        email: "jane@example.com", phone: "555-1234",
        city: "Austin", state: "TX", country: "US",
        currentTitle: "Engineer", currentCompany: "Acme",
        yearsExperience: "5", highestDegree: "BS", university: "UT",
        linkedin: "https://linkedin.com/in/jane",
      }
    };
    const ctx = await buildUserContext(profile);

    expect(ctx.identity.firstName).toBe("Jane");
    expect(ctx.identity.lastName).toBe("Smith");
    expect(ctx.identity.email).toBe("jane@example.com");
    expect(ctx.identity.location.city).toBe("Austin");
    expect(ctx.identity.location.state).toBe("TX");
    expect(ctx.career.currentTitle).toBe("Engineer");
    expect(ctx.career.yearsExperience).toBe("5");
    expect(ctx.career.education.degree).toBe("BS");
    expect(ctx.online.linkedin).toBe("https://linkedin.com/in/jane");
  });

  it("accepts a flat fields object (no .fields wrapper)", async () => {
    const ctx = await buildUserContext({ firstName: "Bob", lastName: "Lee" });
    expect(ctx.identity.firstName).toBe("Bob");
    expect(ctx.identity.lastName).toBe("Lee");
  });

  it("handles missing fields gracefully with empty strings", async () => {
    const ctx = await buildUserContext({});
    expect(ctx.identity.firstName).toBe("");
    expect(ctx.career.currentTitle).toBe("");
    expect(ctx.career.skills).toEqual([]);
  });

  it("falls back locationCity/locationState aliases", async () => {
    const ctx = await buildUserContext({ locationCity: "Denver", locationState: "CO" });
    expect(ctx.identity.location.city).toBe("Denver");
    expect(ctx.identity.location.state).toBe("CO");
  });

  it("preserves skills array", async () => {
    const ctx = await buildUserContext({ skills: ["JavaScript", "Python"] });
    expect(ctx.career.skills).toEqual(["JavaScript", "Python"]);
  });
});

// ── buildLLMPrompt ────────────────────────────────────────────────────────────

describe("buildLLMPrompt", () => {
  const ctx = { identity: { firstName: "Jane" }, career: {}, preferences: {}, online: {} };

  it("includes the question text", () => {
    const p = buildLLMPrompt("Are you authorized to work in the US?", null, ctx);
    expect(p).toContain("Are you authorized to work in the US?");
  });

  it("includes applicant name in intro", () => {
    const p = buildLLMPrompt("Any question?", null, ctx);
    expect(p).toContain("Jane");
  });

  it("includes numbered options when provided", () => {
    const p = buildLLMPrompt("Preferred work style?", ["Remote", "Hybrid", "On-site"], ctx);
    expect(p).toContain("1. Remote");
    expect(p).toContain("2. Hybrid");
    expect(p).toContain("3. On-site");
  });

  it("requests JSON-only response", () => {
    const p = buildLLMPrompt("test?", null, ctx);
    expect(p).toContain('"answer"');
    expect(p).toContain('"confidence"');
  });
});
