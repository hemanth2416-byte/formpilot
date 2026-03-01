import { describe, it, expect, beforeEach } from "vitest";
import {
  buildCoverLetterPrompt,
  buildFallbackCoverLetter,
  extractJobContext
} from "../../src/shared/coverLetter.js";

describe("buildCoverLetterPrompt", () => {
  const profile = {
    firstName: "Taylor",
    lastName: "Nguyen",
    currentTitle: "Senior Engineer",
    currentCompany: "Acme",
    yearsExperience: "7",
    skills: ["JavaScript", "TypeScript", "React"],
    experience: [
      { title: "Senior Engineer", company: "Acme", years: "2021-Present", summary: "Improved conversion by 18% and reduced page load times by 35%." }
    ],
    education: [{ school: "State University" }]
  };

  const jobContext = {
    company: "Orbit Labs",
    role: "Frontend Engineer",
    pageText: "We are hiring a frontend engineer to improve customer-facing product quality and performance."
  };

  it("returns a string", () => {
    expect(typeof buildCoverLetterPrompt(profile, jobContext)).toBe("string");
  });

  it("returns length under 6000 chars", () => {
    expect(buildCoverLetterPrompt(profile, jobContext).length).toBeLessThan(6000);
  });

  it("contains firstName from profile", () => {
    expect(buildCoverLetterPrompt(profile, jobContext)).toContain("Taylor");
  });

  it("contains role from jobContext", () => {
    expect(buildCoverLetterPrompt(profile, jobContext)).toContain("Frontend Engineer");
  });

  it("contains company from jobContext", () => {
    expect(buildCoverLetterPrompt(profile, jobContext)).toContain("Orbit Labs");
  });

  it("works with empty experience array", () => {
    const prompt = buildCoverLetterPrompt({ ...profile, experience: [] }, jobContext);
    expect(typeof prompt).toBe("string");
    expect(prompt.length).toBeGreaterThan(10);
  });

  it("works with empty skills array", () => {
    const prompt = buildCoverLetterPrompt({ ...profile, skills: [] }, jobContext);
    expect(typeof prompt).toBe("string");
    expect(prompt.length).toBeGreaterThan(10);
  });

  it("works with minimal profile (name only)", () => {
    const prompt = buildCoverLetterPrompt({ firstName: "A", lastName: "B" }, jobContext);
    expect(typeof prompt).toBe("string");
    expect(prompt).toContain("A B");
  });
});

describe("buildFallbackCoverLetter", () => {
  const profile = {
    firstName: "Jordan",
    lastName: "Lee",
    yearsExperience: "5",
    currentTitle: "Product Manager",
    skills: ["Roadmapping", "Stakeholder management", "Analytics"],
    experience: [{ company: "Northstar", summary: "Led roadmap execution and increased activation by 12%." }]
  };
  const jobContext = { company: "Nimbus", role: "Product Manager" };

  it("returns a string", () => {
    expect(typeof buildFallbackCoverLetter(profile, jobContext)).toBe("string");
  });

  it("contains firstName and lastName", () => {
    const letter = buildFallbackCoverLetter(profile, jobContext);
    expect(letter).toContain("Jordan");
    expect(letter).toContain("Lee");
  });

  it("contains role and company", () => {
    const letter = buildFallbackCoverLetter(profile, jobContext);
    expect(letter).toContain("Product Manager");
    expect(letter).toContain("Nimbus");
  });

  it("works with minimal profile", () => {
    const letter = buildFallbackCoverLetter({ firstName: "Sam" }, { role: "Engineer", company: "Acme" });
    expect(typeof letter).toBe("string");
    expect(letter).toContain("Sam");
  });

  it("never throws for any input", () => {
    expect(() => buildFallbackCoverLetter()).not.toThrow();
    expect(() => buildFallbackCoverLetter(null, null)).not.toThrow();
    expect(() => buildFallbackCoverLetter({}, {})).not.toThrow();
  });
});

describe("extractJobContext", () => {
  beforeEach(() => {
    document.title = "";
    document.body.innerHTML = "";
  });

  it("returns object with company, role, pageText keys", () => {
    document.title = "Jobs at Acme";
    document.body.innerHTML = "<h1>Senior Engineer</h1><p>Build scalable products.</p>";
    const out = extractJobContext();
    expect(out).toHaveProperty("company");
    expect(out).toHaveProperty("role");
    expect(out).toHaveProperty("pageText");
  });

  it("does not throw in jsdom environment", () => {
    expect(() => extractJobContext()).not.toThrow();
  });

  it("returns empty strings, not undefined, when metadata missing", () => {
    document.title = "";
    document.body.innerHTML = "<div></div>";
    const out = extractJobContext();
    expect(out.company).toBeTypeOf("string");
    expect(out.role).toBeTypeOf("string");
    expect(out.pageText).toBeTypeOf("string");
    expect(out.company).toBe("");
  });
});
