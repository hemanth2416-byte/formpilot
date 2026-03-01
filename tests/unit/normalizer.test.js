import { describe, it, expect } from "vitest";
import {
  normalizeSelectValue,
  normalizePhoneValue,
  COUNTRY_CODES,
  US_STATES,
  YES_VARIANTS,
  NO_VARIANTS,
  DEGREE_MAP
} from "../../src/shared/normalizer.js";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeSelect(...options) {
  const sel = document.createElement("select");
  for (const { value, text } of options) {
    const opt = document.createElement("option");
    opt.value = value;
    opt.textContent = text;
    sel.appendChild(opt);
  }
  return sel;
}

// ── Country code expansion ────────────────────────────────────────────────────

describe("normalizeSelectValue — country code expansion", () => {
  it('"US" matches "United States" option', () => {
    const sel = makeSelect({ value: "us", text: "United States" });
    expect(normalizeSelectValue(sel, "US")).toBe("us");
  });

  it('"GB" matches "United Kingdom" option', () => {
    const sel = makeSelect(
      { value: "uk", text: "United Kingdom" },
      { value: "us", text: "United States" }
    );
    expect(normalizeSelectValue(sel, "GB")).toBe("uk");
  });

  it('"AU" matches an option whose text includes "Australia"', () => {
    const sel = makeSelect(
      { value: "AUS", text: "Australia" },
      { value: "USA", text: "United States" }
    );
    expect(normalizeSelectValue(sel, "AU")).toBe("AUS");
  });
});

// ── US state code expansion ───────────────────────────────────────────────────

describe("normalizeSelectValue — US state code expansion", () => {
  it('"CA" matches "California" in a state dropdown', () => {
    const sel = makeSelect(
      { value: "California", text: "California" },
      { value: "New York",   text: "New York" }
    );
    expect(normalizeSelectValue(sel, "CA")).toBe("California");
  });

  it('"NY" matches "New York" option', () => {
    const sel = makeSelect(
      { value: "CA", text: "California" },
      { value: "NY", text: "New York" }
    );
    // Exact value match for "NY" → returns "NY"
    expect(normalizeSelectValue(sel, "NY")).toBe("NY");
  });

  it('"TX" matches "Texas" when option text is full state name', () => {
    const sel = makeSelect({ value: "texas", text: "Texas" });
    expect(normalizeSelectValue(sel, "TX")).toBe("texas");
  });
});

// ── Yes/No normalisation ──────────────────────────────────────────────────────

describe("normalizeSelectValue — yes/no normalisation", () => {
  it('"yes" matches "Yes, I am authorized" option', () => {
    const sel = makeSelect(
      { value: "yes_auth", text: "Yes, I am authorized" },
      { value: "no_auth",  text: "No, I am not" }
    );
    expect(normalizeSelectValue(sel, "yes")).toBe("yes_auth");
  });

  it('"y" matches an option starting with "yes"', () => {
    const sel = makeSelect(
      { value: "Y", text: "Yes" },
      { value: "N", text: "No" }
    );
    expect(normalizeSelectValue(sel, "y")).toBe("Y");
  });

  it('"1" matches "Yes" option', () => {
    const sel = makeSelect(
      { value: "1", text: "Yes" },
      { value: "0", text: "No" }
    );
    // Exact value match "1" === "1" → returns "1"
    expect(normalizeSelectValue(sel, "1")).toBe("1");
  });

  it('"no" matches "No" option', () => {
    const sel = makeSelect(
      { value: "yes", text: "Yes" },
      { value: "no",  text: "No" }
    );
    expect(normalizeSelectValue(sel, "no")).toBe("no");
  });
});

// ── Degree normalisation ──────────────────────────────────────────────────────

describe("normalizeSelectValue — degree normalisation", () => {
  it('"BS" matches "Bachelor\'s Degree" option', () => {
    const sel = makeSelect(
      { value: "bachelors", text: "Bachelor's Degree" },
      { value: "masters",   text: "Master's Degree" },
      { value: "phd",       text: "Doctorate / PhD" }
    );
    expect(normalizeSelectValue(sel, "BS")).toBe("bachelors");
  });

  it('"PhD" matches "Doctorate / PhD" option', () => {
    const sel = makeSelect(
      { value: "bachelors", text: "Bachelor's Degree" },
      { value: "masters",   text: "Master's Degree" },
      { value: "phd",       text: "Doctorate / PhD" }
    );
    expect(normalizeSelectValue(sel, "PhD")).toBe("phd");
  });

  it('"MBA" matches "Master\'s / MBA" option', () => {
    const sel = makeSelect(
      { value: "ms", text: "Master's / MBA" },
      { value: "bs", text: "Bachelor's" }
    );
    expect(normalizeSelectValue(sel, "MBA")).toBe("ms");
  });
});

// ── Exact match ───────────────────────────────────────────────────────────────

describe("normalizeSelectValue — exact match still works", () => {
  it("exact value match returns without normalisation", () => {
    const sel = makeSelect(
      { value: "remote", text: "Remote" },
      { value: "hybrid", text: "Hybrid" }
    );
    expect(normalizeSelectValue(sel, "remote")).toBe("remote");
  });

  it("exact text match (case-insensitive) works", () => {
    const sel = makeSelect({ value: "REM", text: "Remote" });
    expect(normalizeSelectValue(sel, "remote")).toBe("REM");
  });

  it("returns null when no match is possible", () => {
    const sel = makeSelect(
      { value: "a", text: "Option A" },
      { value: "b", text: "Option B" }
    );
    expect(normalizeSelectValue(sel, "zzz_no_match")).toBeNull();
  });
});

// ── Edge cases ────────────────────────────────────────────────────────────────

describe("normalizeSelectValue — edge cases", () => {
  it("returns null for null profileValue", () => {
    const sel = makeSelect({ value: "x", text: "X" });
    expect(normalizeSelectValue(sel, null)).toBeNull();
  });

  it("returns null for empty string profileValue", () => {
    const sel = makeSelect({ value: "x", text: "X" });
    expect(normalizeSelectValue(sel, "")).toBeNull();
  });

  it("returns null for null selectElement", () => {
    expect(normalizeSelectValue(null, "yes")).toBeNull();
  });

  it("returns null for select with no options", () => {
    const sel = document.createElement("select");
    expect(normalizeSelectValue(sel, "yes")).toBeNull();
  });
});

// ── Exported constant sanity checks ──────────────────────────────────────────

describe("normalizer constants", () => {
  it("COUNTRY_CODES includes United States for US", () => {
    expect(COUNTRY_CODES.US).toBe("United States");
  });

  it("US_STATES includes all 50 states", () => {
    expect(Object.keys(US_STATES).length).toBeGreaterThanOrEqual(50);
  });

  it("US_STATES includes California", () => {
    expect(US_STATES.CA).toBe("California");
  });

  it("YES_VARIANTS includes 'yes' and 'y'", () => {
    expect(YES_VARIANTS).toContain("yes");
    expect(YES_VARIANTS).toContain("y");
  });

  it("DEGREE_MAP maps 'phd' to 'doctor'", () => {
    expect(DEGREE_MAP.phd).toBe("doctor");
  });
});

// ── "How did you hear about us?" normalisation (Strategy 9) ───────────────────

describe("normalizeSelectValue — hearAboutUs normalisation", () => {
  const OPTS = [
    { value: "li",      text: "LinkedIn" },
    { value: "ind",     text: "Indeed" },
    { value: "ref",     text: "Employee Referral" },
    { value: "board",   text: "Job Board" },
    { value: "other",   text: "Other" },
  ];

  function makeHearSel() {
    return makeSelect(...OPTS);
  }

  it('"linkedin" matches the LinkedIn option', () => {
    expect(normalizeSelectValue(makeHearSel(), "linkedin")).toBe("li");
  });

  it('"indeed" matches the Indeed option', () => {
    expect(normalizeSelectValue(makeHearSel(), "indeed")).toBe("ind");
  });

  it('"referral" matches the Employee Referral option', () => {
    expect(normalizeSelectValue(makeHearSel(), "referral")).toBe("ref");
  });

  it('"job board" matches the Job Board option', () => {
    expect(normalizeSelectValue(makeHearSel(), "job board")).toBe("board");
  });

  it('falls back to "Other" when no specific match exists', () => {
    // "glassdoor" is not in the option list → should return "other"
    expect(normalizeSelectValue(makeHearSel(), "glassdoor")).toBe("other");
  });

  it('never matches a company-branded option (no "Adobe Source" in list)', () => {
    const branded = makeSelect(
      { value: "adobe", text: "Adobe Careers Page" },
      { value: "other", text: "Other" }
    );
    // "linkedin" has no match → falls back to "Other"
    expect(normalizeSelectValue(branded, "linkedin")).toBe("other");
  });
});

// ── Phone type normalisation (Strategy 10) ───────────────────────────────────

describe("normalizeSelectValue — phoneType normalisation", () => {
  const makePhoneSel = () => makeSelect(
    { value: "mb", text: "Mobile / Cell" },
    { value: "hm", text: "Home" },
    { value: "wk", text: "Work" }
  );

  it('"mobile" matches the Mobile option', () => {
    expect(normalizeSelectValue(makePhoneSel(), "mobile")).toBe("mb");
  });

  it('"cell" also matches the Mobile / Cell option', () => {
    expect(normalizeSelectValue(makePhoneSel(), "cell")).toBe("mb");
  });

  it('"home" matches the Home option', () => {
    expect(normalizeSelectValue(makePhoneSel(), "home")).toBe("hm");
  });

  it('"work" matches the Work option', () => {
    expect(normalizeSelectValue(makePhoneSel(), "work")).toBe("wk");
  });
});

describe("normalizePhoneValue", () => {
  it("returns digits for tel inputs by default", () => {
    const el = document.createElement("input");
    el.type = "tel";
    expect(normalizePhoneValue("(415) 555-1234", el)).toBe("4155551234");
  });

  it("returns formatted US number when placeholder suggests formatted pattern", () => {
    const el = document.createElement("input");
    el.type = "tel";
    el.placeholder = "(###) ###-####";
    expect(normalizePhoneValue("4155551234", el)).toBe("(415) 555-1234");
  });

  it("returns +1 format when field hint suggests international format", () => {
    const el = document.createElement("input");
    el.type = "tel";
    el.setAttribute("aria-label", "Phone (international)");
    expect(normalizePhoneValue("4155551234", el)).toBe("+14155551234");
  });
});
