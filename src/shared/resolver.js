// ── Autocomplete → profile key map (confidence 0.99) ─────────────────────────
// Checked before all keyword matching in resolveKeyWithConfidence.
const AUTOCOMPLETE_MAP = {
  "given-name":         "firstName",
  "family-name":        "lastName",
  "name":               "fullName",
  "email":              "email",
  "tel":                "phone",
  "tel-national":       "phone",
  "street-address":     "address1",
  "address-line1":      "address1",
  "address-line2":      "address2",
  "address-level1":     "state",
  "address-level2":     "city",
  "postal-code":        "postalCode",
  "country":            "country",
  "country-name":       "country",
  "organization":       "currentCompany",
  "organization-title": "currentTitle",
  "url":                "website",
  "bday":               "dateOfBirth",
  "sex":                "eeo.gender",
  "language":           "preferredLanguage"
};

export function normalizeText(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[\u2019']/g, "'")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function hasAny(t, terms) {
  return terms.some((k) => t.includes(k));
}

/**
 * Returns true if `word` appears as a whole word in `text`.
 */
function hasWholeWord(text, word) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(text);
}

export function resolveKeyFromField(field) {
  const optionSelectors = Array.isArray(field?.options)
    ? field.options.map((o) => o?.selector).filter(Boolean).join(" ")
    : "";
  const optionNames = Array.isArray(field?.options)
    ? field.options.map((o) => o?.name).filter(Boolean).join(" ")
    : "";
  const optionLabels = Array.isArray(field?.options)
    ? field.options.map((o) => o?.labelText).filter(Boolean).slice(0, 8).join(" ")
    : "";

  const text = normalizeText(
    [
      field.questionText,
      field.legendText,
      field.labelText,
      field.signatureText,
      field.ariaLabel,
      field.placeholder,
      field.name,
      field.id,
      field.selector,
      field.comboSelector,
      optionSelectors,
      optionNames,
      optionLabels
    ]
      .filter(Boolean)
      .join(" ")
  );

  if (hasAny(text, ["first name", "given name"])) return "firstName";
  if (hasAny(text, ["last name", "surname", "family name"])) return "lastName";
  if (hasAny(text, ["full name", "your name", "name"])) return "fullName";
  if (hasAny(text, ["email"])) return "email";
  if (hasAny(text, ["phone", "mobile", "telephone"])) return "phone";
  if (hasAny(text, ["address line 1", "street address"])) return "address1";
  if (hasAny(text, ["address line 2", "apt", "suite", "unit"])) return "address2";

  // FIX: was "locationCity"/"locationState" — corrected to match profile schema keys.
  if (hasAny(text, ["city", "town"])) return "city";
  if (hasAny(text, ["state", "province", "region"])) return "state";

  if (hasAny(text, ["postal", "zip"])) return "postalCode";
  if (hasAny(text, ["country"])) return "country";

  if (hasAny(text, ["authorized to work", "legally authorized", "right to work", "work in the us"])) return "workAuthUS";

  // Sprint 6B: visa sponsorship (more specific — checked before generic "visa")
  if (hasAny(text, ["visa sponsorship", "require sponsorship", "need sponsorship", "work visa sponsorship"])) return "visaSponsorship";
  if (hasAny(text, ["sponsorship", "immigration sponsorship", "h-1b", "visa"])) return "sponsorshipRequired";

  // Sprint 6B: start date
  if (hasAny(text, ["start date", "available to start", "earliest start", "when can you start"])) return "startDate";

  // Sprint 6B: salary (most specific first)
  if (hasAny(text, ["minimum salary", "salary minimum", "lowest acceptable"])) return "salaryMin";
  if (hasAny(text, ["maximum salary", "salary maximum", "highest expected"])) return "salaryMax";
  if (hasAny(text, ["salary", "compensation", "expected salary", "desired salary", "pay expectation", "desired pay", "expected pay"])) return "salaryExpectation";

  // Sprint 6B: online presence
  if (hasAny(text, ["github", "git hub"])) return "githubUrl";
  if (hasAny(text, ["portfolio", "work samples"])) return "portfolioUrl";
  if (hasAny(text, ["twitter", "x.com", "twitter handle"])) return "twitterUrl";

  // Sprint 6B: education
  if (hasAny(text, ["field of study", "area of study", "concentration", "major"])) return "fieldOfStudy";
  if (hasAny(text, ["highest degree", "degree earned", "degree completed", "highest education", "education level", "qualification"])) return "highestDegree";

  // Sprint 6B: how did you hear
  if (hasAny(text, ["how did you hear", "how did you find", "where did you find", "referral source"])) return "hearAboutUs";

  if (hasAny(text, ["gender identity", "gender", "sex"])) return "eeo.gender";
  if (hasAny(text, ["race", "ethnicity", "racial", "ethnic"])) return "eeo.raceEthnicity";
  if (hasAny(text, ["disability", "cc-305", "self-identify disability", "chronic condition"])) return "eeo.disability";
  if (hasAny(text, ["veteran", "vevraa", "protected veteran", "active member", "reservist"])) return "eeo.veteran";

  if (hasAny(text, ["18+", "18 or older", "minimum age"])) return "standard.over18";
  if (hasAny(text, ["background check", "drug test"])) return "standard.backgroundCheck";
  if (hasAny(text, ["nda", "privacy", "consent", "data processing"])) return "standard.privacyConsent";

  // Sprint 6B: relocation maps to profile field (was standard.relocate)
  if (hasAny(text, ["willing to relocate", "open to relocation", "willing to move", "relocate", "relocation"])) return "willingToRelocate";

  // FIX: "travel" false positive — require whole-word match and exclude
  // phrases that indicate expense/logistics contexts, not work-mode preference.
  if (
    hasWholeWord(text, "travel") &&
    !hasAny(text, ["business travel", "travel reimbursement", "travel expense", "expense travel"])
  ) {
    return "standard.travel";
  }

  // Sprint 6B: remote preference maps to profile field (was standard.workMode)
  if (hasAny(text, ["work from home", "wfh", "remote work", "work arrangement", "work mode", "remote", "hybrid", "on-site preference"])) return "remotePreference";

  return null;
}

export function resolveKeyWithConfidence(field) {
  // 0. Autocomplete attribute — highest-confidence signal, checked first.
  if (field.autocomplete) {
    const acKey = AUTOCOMPLETE_MAP[String(field.autocomplete).toLowerCase()];
    if (acKey) return { key: acKey, confidence: 0.99, source: "autocomplete" };
  }

  const textRaw = [
    field.questionText,
    field.legendText,
    field.labelText,
    field.signatureText,
    field.ariaLabel,
    field.placeholder,
    field.name,
    field.id
  ]
    .filter(Boolean)
    .join(" ");
  const text = normalizeText(textRaw);

  const key = resolveKeyFromField(field);
  if (!key) return { key: null, confidence: 0.0, source: "none" };

  const id = normalizeText(field.id || "");
  const name = normalizeText(field.name || "");

  // FIX: dotted keys like "eeo.gender" will never literally appear in an HTML
  // id or name attribute. Check each path segment independently instead.
  // e.g. "eeo.gender" → check for "eeo" OR "gender" in id/name.
  const keySegments = key.split(".");
  const keyLeaf = keySegments[keySegments.length - 1]; // e.g. "gender"
  const keyNs = keySegments.length > 1 ? keySegments[0] : null; // e.g. "eeo"

  const idNameHit =
    id.includes(keyLeaf) ||
    name.includes(keyLeaf) ||
    (keyNs && (id.includes(keyNs) || name.includes(keyNs)));

  let confidence = 0.7;
  let source = "label";

  if (idNameHit) {
    confidence = 0.98;
    source = "id/name";
  } else if (text.includes(keyLeaf)) {
    confidence = 0.85;
    source = "label";
  } else {
    confidence = 0.55;
    source = "fuzzy";
  }

  return { key, confidence, source };
}

export function maskResolvedValue(key, value) {
  const v = String(value || "");
  if (!v) return "";

  const k = String(key || "").toLowerCase();
  const lower = v.toLowerCase();
  const sensitiveTerms = [
    "ssn",
    "social security",
    "dob",
    "date of birth",
    "passport",
    "iban",
    "routing",
    "account number",
    "bank"
  ];
  if (sensitiveTerms.some((t) => k.includes(t) || lower.includes(t))) return "[redacted]";

  if (k.includes("email")) {
    const [u, d] = v.split("@");
    if (!d) return "[redacted]";
    return `${u.slice(0, 2)}***@${d}`;
  }
  if (k.includes("phone")) {
    return v.replace(/\d(?=\d{2})/g, "*");
  }
  if (k.includes("address")) {
    return v.length > 6 ? `${v.slice(0, 6)}***` : "[redacted]";
  }
  if (k.includes("postal") || k.includes("zip")) {
    return v.replace(/\d(?=\d{2})/g, "*");
  }
  return v.length > 24 ? `${v.slice(0, 24)}…` : v;
}

function getNested(obj, path) {
  const parts = path.split(".");
  let cur = obj;
  for (const p of parts) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = cur[p];
  }
  return cur;
}

export function getValueForKey(key, profile, settings) {
  if (!key) return null;

  if (key.startsWith("eeo.")) {
    if (!settings?.autoFillEEO) return null;
    return getNested(profile, key);
  }

  if (key.startsWith("consent.")) {
    if (!settings?.consentEnabled) return null;
    return getNested(profile, key);
  }

  if (key.startsWith("standard.")) {
    return getNested(profile, key) || getNested(profile.standardAnswers || {}, key.replace("standard.", ""));
  }

  if (key === "fullName") {
    const fullName = String(profile?.fullName || "").trim();
    if (fullName) return fullName;
    const firstName = String(profile?.firstName || "").trim();
    const lastName = String(profile?.lastName || "").trim();
    const combined = [firstName, lastName].filter(Boolean).join(" ").trim();
    return combined || null;
  }

  if (key === "firstName") {
    const firstName = String(profile?.firstName || "").trim();
    if (firstName) return firstName;
    const fullName = String(profile?.fullName || "").trim();
    if (!fullName) return null;
    return fullName.split(/\s+/)[0] || null;
  }

  if (key === "lastName") {
    const lastName = String(profile?.lastName || "").trim();
    if (lastName) return lastName;
    const fullName = String(profile?.fullName || "").trim();
    if (!fullName) return null;
    const parts = fullName.split(/\s+/);
    const derivedLastName = parts.slice(1).join(" ").trim();
    return derivedLastName || null;
  }

  if (key === "phoneType") {
    const phoneType = String(profile?.phoneType || "").trim();
    return phoneType || "Mobile";
  }

  if (key === "city") {
    const city = String(profile?.city || "").trim();
    if (city) return city;
    const locationCity = String(profile?.locationCity || "").trim();
    return locationCity || null;
  }

  if (key === "state") {
    const state = String(profile?.state || "").trim();
    if (state) return state;
    const locationState = String(profile?.locationState || "").trim();
    return locationState || null;
  }

  return profile?.[key] ?? null;
}
