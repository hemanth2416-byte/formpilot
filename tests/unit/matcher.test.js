import { describe, it, expect } from "vitest";
import { heuristicMatch, matchEEOGroup, KEY_DEFS } from "../../src/shared/matcher.js";

function field(overrides = {}) {
  return {
    tag: "input",
    type: "text",
    name: "",
    id: "",
    autocomplete: "",
    placeholder: "",
    ariaLabel: "",
    labelText: "",
    signatureText: "",
    ...overrides
  };
}

// ── DEFAULT_EEO must be empty ─────────────────────────────────────────────────

describe("matchEEOGroup — EEO defaults are empty (no demographic assumptions)", () => {
  const genderGroup = {
    questionText: "gender identity",
    legendText: "",
    name: "gender",
    options: [
      { labelText: "Male", value: "male" },
      { labelText: "Female", value: "female" },
      { labelText: "Prefer not to say", value: "decline" }
    ]
  };

  it("returns null for gender when profile has no eeo object", () => {
    expect(matchEEOGroup(genderGroup, {})).toBeNull();
  });

  it("returns null for gender when eeo.gender is not set", () => {
    expect(matchEEOGroup(genderGroup, { eeo: {} })).toBeNull();
  });

  it("returns a match when eeo.gender is explicitly configured", () => {
    const result = matchEEOGroup(genderGroup, { eeo: { gender: "female" } });
    expect(result).not.toBeNull();
    expect(result.eeoKey).toBe("gender");
    expect(result.desired).toBe("female");
  });

  const raceGroup = {
    questionText: "race ethnicity",
    legendText: "",
    name: "race",
    options: [{ labelText: "Asian", value: "asian" }]
  };

  it("returns null for raceEthnicity when not configured", () => {
    expect(matchEEOGroup(raceGroup, {})).toBeNull();
  });

  it("returns a match when raceEthnicity is explicitly set", () => {
    const result = matchEEOGroup(raceGroup, { eeo: { raceEthnicity: ["asian"] } });
    expect(result).not.toBeNull();
    expect(result.eeoKey).toBe("raceEthnicity");
  });

  it("returns null for unrecognized question text", () => {
    const unknownGroup = { questionText: "favorite sport", legendText: "", name: "sport", options: [] };
    expect(matchEEOGroup(unknownGroup, { eeo: { gender: "male" } })).toBeNull();
  });
});

// ── isReferralLike fix ────────────────────────────────────────────────────────

describe("heuristicMatch — referral field is skipped", () => {
  it("skips field when labelText contains referral signal", () => {
    const f = field({ labelText: "How did you find us?", signatureText: "" });
    const result = heuristicMatch(f);
    expect(result.profileKey).toBeNull();
    expect(result.reason).toContain("referral");
  });

  it("skips field when placeholder contains 'how did you hear'", () => {
    const f = field({ placeholder: "How did you hear about us?", signatureText: "" });
    const result = heuristicMatch(f);
    expect(result.profileKey).toBeNull();
  });

  it("skips field when name attribute contains 'source'", () => {
    const f = field({ name: "referral_source", signatureText: "source" });
    const result = heuristicMatch(f);
    expect(result.profileKey).toBeNull();
  });
});

// ── isPickerLike — confidence cap ────────────────────────────────────────────

describe("heuristicMatch — picker-like fields are capped at 0.60", () => {
  it("caps confidence at 0.60 for input[type=text] with search placeholder", () => {
    const f = field({
      tag: "input",
      type: "text",
      placeholder: "search",
      signatureText: "Company | search | employer",
      labelText: "Current Company"
    });
    const result = heuristicMatch(f);
    // isPickerLike returns true → confidence must be capped
    if (result.profileKey !== null) {
      expect(result.confidence).toBeLessThanOrEqual(0.60);
      expect(result.reason).toContain("picker cap");
    }
  });

  it("does not cap confidence for non-search text input", () => {
    const f = field({
      tag: "input",
      type: "text",
      placeholder: "Enter your first name",
      signatureText: "first name",
      labelText: "First Name"
    });
    const result = heuristicMatch(f);
    expect(result.profileKey).toBe("firstName");
    expect(result.confidence).toBeGreaterThan(0.60);
    expect(result.reason).not.toContain("picker cap");
  });
});

// ── Autocomplete attribute — highest confidence tier ─────────────────────────

describe("heuristicMatch — autocomplete attribute gives 0.99 confidence", () => {
  it("matches email from autocomplete=email", () => {
    const f = field({ autocomplete: "email", signatureText: "email address" });
    const result = heuristicMatch(f);
    expect(result.profileKey).toBe("email");
    expect(result.confidence).toBe(0.99);
  });

  it("matches firstName from autocomplete=given-name", () => {
    const f = field({ autocomplete: "given-name", labelText: "First Name" });
    const result = heuristicMatch(f);
    expect(result.profileKey).toBe("firstName");
    expect(result.confidence).toBe(0.99);
  });

  it("matches phone from autocomplete=tel", () => {
    const f = field({ autocomplete: "tel", labelText: "Phone" });
    const result = heuristicMatch(f);
    expect(result.profileKey).toBe("phone");
    expect(result.confidence).toBe(0.99);
  });
});

// ── Checkbox/radio — skipped by default ──────────────────────────────────────

describe("heuristicMatch — checkbox and radio are skipped", () => {
  it("skips checkbox type", () => {
    const f = field({ type: "checkbox", labelText: "Email" });
    const result = heuristicMatch(f);
    expect(result.profileKey).toBeNull();
  });

  it("skips radio type", () => {
    const f = field({ type: "radio", labelText: "Email" });
    const result = heuristicMatch(f);
    expect(result.profileKey).toBeNull();
  });
});

// ── KEY_DEFS — key names ─────────────────────────────────────────────────────

describe("KEY_DEFS — key names match profile schema", () => {
  it("uses workAuth (not workAuthorization)", () => {
    expect(KEY_DEFS.workAuth).toBeDefined();
    expect(KEY_DEFS.workAuthorization).toBeUndefined();
  });

  it("has city and state (not locationCity/locationState)", () => {
    expect(KEY_DEFS.city).toBeDefined();
    expect(KEY_DEFS.state).toBeDefined();
    expect(KEY_DEFS.locationCity).toBeUndefined();
    expect(KEY_DEFS.locationState).toBeUndefined();
  });
});

// ── Common field matches ──────────────────────────────────────────────────────

describe("heuristicMatch — common field keyword matches", () => {
  it("matches firstName from 'First Name' label", () => {
    const f = field({ signatureText: "First Name", labelText: "First Name" });
    const result = heuristicMatch(f);
    expect(result.profileKey).toBe("firstName");
    expect(result.confidence).toBeGreaterThan(0.5);
  });

  it("matches email from 'email address' label", () => {
    const f = field({ type: "email", signatureText: "Email Address", labelText: "Email Address" });
    const result = heuristicMatch(f);
    expect(result.profileKey).toBe("email");
    expect(result.confidence).toBeGreaterThan(0.5);
  });

  it("returns no match for unrecognized label", () => {
    const f = field({ signatureText: "favorite color", labelText: "Favorite Color" });
    const result = heuristicMatch(f);
    expect(result.profileKey).toBeNull();
  });
});
