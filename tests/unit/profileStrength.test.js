import { describe, it, expect } from "vitest";
import { calculateProfileStrength } from "../../src/shared/profileStrength.js";

function baseRequired() {
  return {
    firstName: "A",
    lastName: "B",
    email: "a@b.com",
    phone: "123",
    locationCity: "Denver",
    locationState: "CO",
    currentTitle: "Engineer",
    currentCompany: "Acme",
    education: [{ school: "X" }],
    experience: [{ company: "Y" }]
  };
}

describe("calculateProfileStrength", () => {
  it("empty fields object returns score 0", () => {
    const out = calculateProfileStrength({});
    expect(out.score).toBe(0);
  });

  it("all required filled returns score 80", () => {
    const out = calculateProfileStrength(baseRequired());
    expect(out.score).toBe(80);
  });

  it("all required and important filled returns score 100", () => {
    const out = calculateProfileStrength({
      ...baseRequired(),
      skills: ["JS", "TS", "SQL"],
      workAuthUS: "yes",
      workModePreference: "remote",
      desiredSalary: "120000",
      relocate: "yes",
      linkedin: "https://linkedin.com/in/test",
      availableStartDate: "2 weeks"
    });
    expect(out.score).toBe(100);
  });

  it("missing one required returns score 72", () => {
    const f = baseRequired();
    f.phone = "";
    const out = calculateProfileStrength(f);
    expect(out.score).toBe(72);
  });

  it("education empty array counts as missing", () => {
    const out = calculateProfileStrength({ ...baseRequired(), education: [] });
    expect(out.missing).toContain("education");
  });

  it("education array with one item counts as filled", () => {
    const out = calculateProfileStrength({ ...baseRequired(), education: [{ school: "U" }] });
    expect(out.missing).not.toContain("education");
  });

  it("skills array with two items counts as partial", () => {
    const out = calculateProfileStrength({ ...baseRequired(), skills: ["JS", "TS"] });
    expect(out.partial).toContain("skills");
  });

  it("skills array with three items counts as filled important", () => {
    const out = calculateProfileStrength({ ...baseRequired(), skills: ["JS", "TS", "SQL"] });
    expect(out.partial).not.toContain("skills");
  });

  it("returns missing array with unfilled required keys", () => {
    const out = calculateProfileStrength({ firstName: "A" });
    expect(out.missing).toContain("lastName");
    expect(out.missing).toContain("email");
  });

  it("returns partial array with unfilled important keys", () => {
    const out = calculateProfileStrength(baseRequired());
    expect(out.partial).toContain("skills");
    expect(out.partial).toContain("workAuthUS");
  });

  it("null and undefined input return score 0 safely", () => {
    expect(calculateProfileStrength(null).score).toBe(0);
    expect(calculateProfileStrength(undefined).score).toBe(0);
  });
});

