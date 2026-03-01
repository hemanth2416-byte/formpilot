/**
 * normalizer.js — Value normalisation for <select> / dropdown form elements.
 *
 * The problem: profile stores "US" but dropdown says "United States".
 * Profile stores "yes" but dropdown says "Y", "1", or "Yes, I am authorized".
 *
 * normalizeSelectValue() tries several strategies in order, returning the
 * first matching option's .value, or null when no match can be found.
 */

// ── Country codes (ISO 3166-1 alpha-2, top 30) ────────────────────────────────
export const COUNTRY_CODES = {
  US: "United States",
  GB: "United Kingdom",
  UK: "United Kingdom",
  CA: "Canada",
  AU: "Australia",
  IN: "India",
  DE: "Germany",
  FR: "France",
  JP: "Japan",
  CN: "China",
  BR: "Brazil",
  MX: "Mexico",
  IT: "Italy",
  ES: "Spain",
  RU: "Russia",
  KR: "South Korea",
  NL: "Netherlands",
  SE: "Sweden",
  CH: "Switzerland",
  NO: "Norway",
  DK: "Denmark",
  FI: "Finland",
  BE: "Belgium",
  AT: "Austria",
  NZ: "New Zealand",
  SG: "Singapore",
  ZA: "South Africa",
  AR: "Argentina",
  PL: "Poland",
  PT: "Portugal"
};

// ── US state codes (all 50 + DC) ──────────────────────────────────────────────
export const US_STATES = {
  AL: "Alabama",        AK: "Alaska",         AZ: "Arizona",
  AR: "Arkansas",       CA: "California",     CO: "Colorado",
  CT: "Connecticut",    DE: "Delaware",       FL: "Florida",
  GA: "Georgia",        HI: "Hawaii",         ID: "Idaho",
  IL: "Illinois",       IN: "Indiana",        IA: "Iowa",
  KS: "Kansas",         KY: "Kentucky",       LA: "Louisiana",
  ME: "Maine",          MD: "Maryland",       MA: "Massachusetts",
  MI: "Michigan",       MN: "Minnesota",      MS: "Mississippi",
  MO: "Missouri",       MT: "Montana",        NE: "Nebraska",
  NV: "Nevada",         NH: "New Hampshire",  NJ: "New Jersey",
  NM: "New Mexico",     NY: "New York",       NC: "North Carolina",
  ND: "North Dakota",   OH: "Ohio",           OK: "Oklahoma",
  OR: "Oregon",         PA: "Pennsylvania",   RI: "Rhode Island",
  SC: "South Carolina", SD: "South Dakota",   TN: "Tennessee",
  TX: "Texas",          UT: "Utah",           VT: "Vermont",
  VA: "Virginia",       WA: "Washington",     WV: "West Virginia",
  WI: "Wisconsin",      WY: "Wyoming",        DC: "District of Columbia"
};

// ── Yes / No variant lists ─────────────────────────────────────────────────────
export const YES_VARIANTS = ["yes", "y", "1", "true", "yeah", "yep", "affirmative"];
export const NO_VARIANTS  = ["no",  "n", "0", "false", "nope", "negative"];

// ── Degree normalisation ───────────────────────────────────────────────────────
export const DEGREE_MAP = {
  bs:   "bachelor",
  ba:   "bachelor",
  bsc:  "bachelor",
  ms:   "master",
  ma:   "master",
  msc:  "master",
  mba:  "master",
  phd:  "doctor",
  "ph.d": "doctor",
  md:   "doctor",
  jd:   "doctor",
  edd:  "doctor"
};

// ── Salary normalisation ──────────────────────────────────────────────────────

/**
 * Strips currency symbols, commas, and "k"/"K" shorthand from a salary string
 * and returns a plain numeric string (e.g. "$75,000" → "75000", "85k" → "85000").
 * Returns the original string unchanged if it doesn't look like a salary value.
 *
 * @param {string|number} value
 * @returns {string}
 */
export function normalizeSalaryValue(value) {
  const s = String(value ?? "").trim();
  // Strip currency symbols and whitespace
  let n = s.replace(/[$£€¥₹\s,]/g, "");
  // Expand "k" shorthand (e.g. "85k" → "85000")
  const kMatch = n.match(/^(\d+(?:\.\d+)?)k$/i);
  if (kMatch) {
    n = String(Math.round(parseFloat(kMatch[1]) * 1000));
  }
  // Only return the normalised value when the result is purely numeric
  return /^\d+$/.test(n) ? n : s;
}

function formatNorthAmericanPhone(digits) {
  if (!digits) return "";
  if (digits.length === 11 && digits.startsWith("1")) {
    const local = digits.slice(1);
    return `(${local.slice(0, 3)}) ${local.slice(3, 6)}-${local.slice(6)}`;
  }
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  return digits;
}

/**
 * Normalizes phone values for text/tel fields.
 *
 * @param {*} profileValue
 * @param {HTMLInputElement|HTMLElement|null} field
 * @returns {string}
 */
export function normalizePhoneValue(profileValue, field = null) {
  const raw = String(profileValue ?? "").trim();
  if (!raw) return "";

  const digits = raw.replace(/\D/g, "");
  if (!digits) return raw;

  const type = String(field?.getAttribute?.("type") || field?.type || "").toLowerCase();
  const hintText = [
    field?.getAttribute?.("placeholder") || "",
    field?.getAttribute?.("aria-label") || "",
    field?.name || "",
    field?.id || ""
  ]
    .join(" ")
    .toLowerCase();

  const wantsIntl = hintText.includes("+") || hintText.includes("international") || hintText.includes("country code");
  if (wantsIntl) {
    if (digits.length === 10) return `+1${digits}`;
    if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
    return `+${digits}`;
  }

  const wantsPrettyUs =
    hintText.includes("(") ||
    hintText.includes("xxx") ||
    hintText.includes("###") ||
    hintText.includes("-");

  if (type === "tel") {
    if (wantsPrettyUs) return formatNorthAmericanPhone(digits);
    return digits;
  }

  if (wantsPrettyUs) return formatNorthAmericanPhone(digits);
  return digits || raw;
}

// ── Core normalisation function ───────────────────────────────────────────────

/**
 * Given a <select> element and a raw profile value, find the best matching
 * <option> and return its .value attribute.
 *
 * Strategies (in priority order):
 *   1. Exact match on option.value
 *   2. Exact match on option.text (case-insensitive)
 *   3. Country code expansion  ("US" → "United States")
 *   4. US state code expansion ("CA" → "California")
 *   5. Yes/No normalisation    ("yes" / "y" / "1" → option containing "yes")
 *   6. Degree normalisation    ("BS" / "B.S." → option containing "bachelor")
 *
 * @param {HTMLSelectElement} selectElement
 * @param {*}                 profileValue
 * @returns {string|null} Matching option.value, or null if no match found.
 */
export function normalizeSelectValue(selectElement, profileValue) {
  if (!selectElement || profileValue == null) return null;

  const options = Array.from(selectElement.options || []);
  if (!options.length) return null;

  const raw = String(profileValue);
  const pv  = raw.toLowerCase().trim();
  if (!pv) return null;

  // 1. Exact match on option.value
  const byValue = options.find((o) => o.value === raw);
  if (byValue) return byValue.value;

  // 2. Exact match on option.text (case-insensitive)
  const byText = options.find((o) => (o.text || o.label || "").toLowerCase().trim() === pv);
  if (byText) return byText.value;

  // 3. Country code expansion
  const countryFull = COUNTRY_CODES[raw.toUpperCase()];
  if (countryFull) {
    const cf = countryFull.toLowerCase();
    const m = options.find(
      (o) =>
        (o.text || o.label || "").toLowerCase().includes(cf) ||
        o.value.toLowerCase().includes(cf)
    );
    if (m) return m.value;
  }

  // 4. US state code expansion
  const stateFull = US_STATES[raw.toUpperCase()];
  if (stateFull) {
    const sf = stateFull.toLowerCase();
    const m = options.find(
      (o) =>
        (o.text || o.label || "").toLowerCase().includes(sf) ||
        o.value.toLowerCase().includes(sf)
    );
    if (m) return m.value;
  }

  // 5. Yes / No normalisation
  if (YES_VARIANTS.includes(pv)) {
    const m = options.find((o) => {
      const t = (o.text || o.label || "").toLowerCase().trim();
      return t === "yes" || t.startsWith("yes") || t.includes("true") || t.includes("agree");
    });
    if (m) return m.value;
  }
  if (NO_VARIANTS.includes(pv)) {
    const m = options.find((o) => {
      const t = (o.text || o.label || "").toLowerCase().trim();
      return t === "no" || t.startsWith("no") || t.includes("false");
    });
    if (m) return m.value;
  }

  // 6. Degree normalisation — strip punctuation then look up
  const degreeKey = pv.replace(/[^a-z0-9]/g, "");
  const degreeTerm = DEGREE_MAP[degreeKey] || DEGREE_MAP[pv];
  if (degreeTerm) {
    const m = options.find((o) =>
      (o.text || o.label || "").toLowerCase().includes(degreeTerm)
    );
    if (m) return m.value;
  }

  // 7. Remote / work-arrangement normalisation
  // Profile values like "remote", "wfh", "work from home" → option containing "remote"
  const REMOTE_TRIGGERS = ["remote", "wfh", "work from home"];
  if (REMOTE_TRIGGERS.some((t) => pv.includes(t))) {
    const m = options.find((o) =>
      (o.text || o.label || "").toLowerCase().includes("remote")
    );
    if (m) return m.value;
  }

  // 8. Salary range normalisation
  // Profile stores a number (e.g. "75000"); find the salary-range option that
  // contains the number or whose range encompasses it.
  const numericSalary = parseInt(normalizeSalaryValue(raw), 10);
  if (!isNaN(numericSalary) && numericSalary > 0) {
    // Try: option text contains the exact number string
    const asStr = String(numericSalary);
    const exact = options.find((o) => (o.text || o.label || "").replace(/[,$\s]/g, "").includes(asStr));
    if (exact) return exact.value;

    // Try: find a range like "$50,000 - $75,000" that encompasses the value
    for (const o of options) {
      const t = (o.text || o.label || "").replace(/[$,\s]/g, "");
      const rangeMatch = t.match(/(\d+)[^0-9]+(\d+)/);
      if (rangeMatch) {
        const lo = parseInt(rangeMatch[1], 10);
        const hi = parseInt(rangeMatch[2], 10);
        if (numericSalary >= lo && numericSalary <= hi) return o.value;
      }
    }
  }

  // 9. "How did you hear about us?" / referral-source normalisation.
  // Maps common job-source values to safe, generic options without guessing
  // company-branded entries (e.g. "Adobe Source", "Company Careers Page").
  const HEAR_ABOUT_US_MAP = {
    linkedin:    ["linkedin"],
    indeed:      ["indeed"],
    google:      ["google", "search engine", "search"],
    referral:    ["referral", "employee referral", "referred"],
    "job board": ["job board", "board"],
    glassdoor:   ["glassdoor"],
    twitter:     ["twitter", "x.com"],
    facebook:    ["facebook"],
    other:       ["other"],
  };
  const hvTerms = HEAR_ABOUT_US_MAP[pv] || HEAR_ABOUT_US_MAP[pv.replace(/\s+/g, " ").trim()];
  if (hvTerms) {
    const m = options.find((o) =>
      hvTerms.some((t) => (o.text || o.label || "").toLowerCase().includes(t))
    );
    if (m) return m.value;
    // No matching option — fall back to "Other" rather than a wrong branded choice.
    const otherOpt = options.find(
      (o) => (o.text || o.label || "").toLowerCase().trim() === "other"
    );
    if (otherOpt) return otherOpt.value;
  }

  // 10. Phone type normalisation.
  // Profile stores "mobile"/"cell" → find option containing "Mobile" or "Cell".
  const PHONE_TYPE_MAP = {
    mobile: ["mobile", "cell"],
    cell:   ["mobile", "cell"],
    home:   ["home"],
    work:   ["work", "office", "business"],
  };
  const ptTerms = PHONE_TYPE_MAP[pv];
  if (ptTerms) {
    const m = options.find((o) =>
      ptTerms.some((t) => (o.text || o.label || "").toLowerCase().includes(t))
    );
    if (m) return m.value;
  }

  return null;
}
