import { describe, it, expect } from "vitest";
import {
  resolveKeyFromField,
  resolveKeyWithConfidence,
  getValueForKey
} from "../../src/shared/resolver.js";

function f(overrides = {}) {
  return {
    questionText: "",
    legendText: "",
    labelText: "",
    signatureText: "",
    ariaLabel: "",
    placeholder: "",
    name: "",
    id: "",
    selector: "",
    comboSelector: "",
    options: [],
    ...overrides
  };
}

// ── resolveKeyFromField ───────────────────────────────────────────────────────

describe("resolveKeyFromField — key name fixes", () => {
  it("returns 'city' (not locationCity) for city field", () => {
    expect(resolveKeyFromField(f({ labelText: "city" }))).toBe("city");
  });

  it("returns 'city' for town field", () => {
    expect(resolveKeyFromField(f({ labelText: "town" }))).toBe("city");
  });

  it("returns 'state' (not locationState) for state field", () => {
    expect(resolveKeyFromField(f({ labelText: "state" }))).toBe("state");
  });

  it("returns 'state' for province field", () => {
    expect(resolveKeyFromField(f({ labelText: "province or region" }))).toBe("state");
  });
});

describe("resolveKeyFromField — travel false positive prevention", () => {
  it("returns 'standard.travel' for 'Willing to travel?' field", () => {
    expect(resolveKeyFromField(f({ labelText: "Willing to travel?" }))).toBe("standard.travel");
  });

  it("returns 'standard.travel' for 'travel required' field", () => {
    expect(resolveKeyFromField(f({ labelText: "Is travel required for this role?" }))).toBe("standard.travel");
  });

  it("does NOT return standard.travel for 'business travel reimbursement'", () => {
    const key = resolveKeyFromField(f({ labelText: "business travel reimbursement" }));
    expect(key).not.toBe("standard.travel");
  });

  it("does NOT return standard.travel for 'travel reimbursement policy'", () => {
    const key = resolveKeyFromField(f({ labelText: "travel reimbursement policy" }));
    expect(key).not.toBe("standard.travel");
  });

  it("does NOT return standard.travel for 'travel expense report'", () => {
    const key = resolveKeyFromField(f({ signatureText: "travel expense report" }));
    expect(key).not.toBe("standard.travel");
  });
});

describe("resolveKeyFromField — common fields", () => {
  it("resolves firstName", () => {
    expect(resolveKeyFromField(f({ labelText: "First Name" }))).toBe("firstName");
  });

  it("resolves lastName from 'given name'", () => {
    expect(resolveKeyFromField(f({ labelText: "Given Name" }))).toBe("firstName");
  });

  it("resolves lastName from 'surname'", () => {
    expect(resolveKeyFromField(f({ labelText: "Surname" }))).toBe("lastName");
  });

  it("resolves email", () => {
    expect(resolveKeyFromField(f({ labelText: "Email Address" }))).toBe("email");
  });

  it("resolves eeo.gender for gender question", () => {
    expect(resolveKeyFromField(f({ labelText: "gender identity" }))).toBe("eeo.gender");
  });

  it("resolves eeo.veteran for veteran question", () => {
    expect(resolveKeyFromField(f({ labelText: "Are you a protected veteran?" }))).toBe("eeo.veteran");
  });

  it("returns null for unrecognized field", () => {
    expect(resolveKeyFromField(f({ labelText: "favorite color" }))).toBeNull();
  });
});

// ── resolveKeyWithConfidence ──────────────────────────────────────────────────

describe("resolveKeyWithConfidence — confidence scoring", () => {
  it("assigns 0.98 when key leaf appears in id attribute", () => {
    // 'city' appears in id 'address--city'
    const result = resolveKeyWithConfidence(f({ labelText: "City", id: "address--city" }));
    expect(result.key).toBe("city");
    expect(result.confidence).toBe(0.98);
    expect(result.source).toBe("id/name");
  });

  it("assigns 0.98 when key leaf appears in name attribute", () => {
    const result = resolveKeyWithConfidence(f({ labelText: "State", name: "state" }));
    expect(result.key).toBe("state");
    expect(result.confidence).toBe(0.98);
    expect(result.source).toBe("id/name");
  });

  it("assigns high confidence for dotted EEO key when namespace appears in id", () => {
    // eeo.gender — should check 'eeo' namespace segment in id
    const result = resolveKeyWithConfidence(f({
      labelText: "gender identity",
      id: "eeo-gender-field"
    }));
    expect(result.key).toBe("eeo.gender");
    expect(result.confidence).toBeGreaterThan(0.7);
  });

  it("assigns 0.98 for dotted key when leaf appears in id", () => {
    const result = resolveKeyWithConfidence(f({
      labelText: "gender",
      id: "gender-field"
    }));
    expect(result.key).toBe("eeo.gender");
    expect(result.confidence).toBe(0.98);
  });

  it("assigns 0 confidence and null key for unrecognized field", () => {
    const result = resolveKeyWithConfidence(f({ labelText: "favorite color" }));
    expect(result.key).toBeNull();
    expect(result.confidence).toBe(0.0);
    expect(result.source).toBe("none");
  });

  it("assigns lower confidence (fuzzy) when key does not appear in text, id, or name", () => {
    // eeo.raceEthnicity — if text uses 'ethnic origin' but id has no segments
    const result = resolveKeyWithConfidence(f({
      labelText: "ethnic origin"
    }));
    expect(result.key).toBe("eeo.raceEthnicity");
    // Confidence can be 0.85 (label match) or lower — just not 0.98
    expect(result.confidence).toBeGreaterThan(0.0);
    expect(result.confidence).toBeLessThan(0.98);
  });
});

// ── Autocomplete attribute first-pass (Sprint 6A) ─────────────────────────────

describe("resolveKeyWithConfidence — autocomplete attribute as highest-confidence signal", () => {
  it("resolves autocomplete='email' to key 'email' with confidence 0.99", () => {
    const result = resolveKeyWithConfidence(f({ autocomplete: "email" }));
    expect(result.key).toBe("email");
    expect(result.confidence).toBe(0.99);
    expect(result.source).toBe("autocomplete");
  });

  it("resolves autocomplete='given-name' to key 'firstName' with confidence 0.99", () => {
    const result = resolveKeyWithConfidence(f({ autocomplete: "given-name" }));
    expect(result.key).toBe("firstName");
    expect(result.confidence).toBe(0.99);
    expect(result.source).toBe("autocomplete");
  });

  it("resolves autocomplete='postal-code' to key 'postalCode' with confidence 0.99", () => {
    const result = resolveKeyWithConfidence(f({ autocomplete: "postal-code" }));
    expect(result.key).toBe("postalCode");
    expect(result.confidence).toBe(0.99);
    expect(result.source).toBe("autocomplete");
  });

  it("autocomplete signal overrides any label text (higher priority)", () => {
    // label says 'city' but autocomplete says 'given-name' — autocomplete wins
    const result = resolveKeyWithConfidence(f({ autocomplete: "given-name", labelText: "city" }));
    expect(result.key).toBe("firstName");
    expect(result.source).toBe("autocomplete");
  });

  it("falls through to keyword matching when autocomplete value is unknown", () => {
    const result = resolveKeyWithConfidence(f({ autocomplete: "unknown-value", labelText: "Email Address" }));
    expect(result.key).toBe("email");
    expect(result.source).not.toBe("autocomplete");
  });
});

describe("getValueForKey — name fallbacks", () => {
  it("returns profile.fullName when present", () => {
    const value = getValueForKey("fullName", { fullName: "Hemanth Kumar Gajagiri" }, {});
    expect(value).toBe("Hemanth Kumar Gajagiri");
  });

  it("builds fullName from firstName + lastName when fullName is missing", () => {
    const value = getValueForKey("fullName", { firstName: "Hemanth", lastName: "Kumar" }, {});
    expect(value).toBe("Hemanth Kumar");
  });

  it("derives firstName from fullName when firstName is missing", () => {
    const value = getValueForKey("firstName", { fullName: "Hemanth Kumar Gajagiri" }, {});
    expect(value).toBe("Hemanth");
  });

  it("derives lastName from fullName when lastName is missing", () => {
    const value = getValueForKey("lastName", { fullName: "Hemanth Kumar Gajagiri" }, {});
    expect(value).toBe("Kumar Gajagiri");
  });

  it("returns default phoneType Mobile when missing", () => {
    const value = getValueForKey("phoneType", {}, {});
    expect(value).toBe("Mobile");
  });
});
