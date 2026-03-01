function n(s) {
  return String(s || "").toLowerCase();
}

// Key descriptions used for matching
export const KEY_DEFS = {
  fullName: ["full name", "your name", "name"],
  firstName: ["first name", "given name"],
  middleName: ["middle name", "middle initial"],
  lastName: ["last name", "family name", "surname"],
  email: ["email", "email address"],
  phone: ["phone", "mobile", "cell", "telephone", "contact number"],
  address1: ["address line 1", "address 1", "street address", "street", "address"],
  address2: ["address line 2", "address 2", "apt", "apartment", "suite", "unit"],
  city: ["city", "town"],
  state: ["state", "province", "region"],
  postalCode: ["postal code", "post code", "zip code", "zip", "zipcode", "postal", "pin code"],
  country: ["country", "nation"],
  linkedin: ["linkedin"],
  github: ["github", "git hub", "github profile", "github url"],
  portfolio: ["portfolio", "work samples"],
  website: ["website", "personal site", "personal website", "homepage", "url"],
  currentCompany: ["current company", "company", "employer", "organization", "current employer", "where do you work"],
  currentTitle: ["current title", "job title", "role", "position", "your title"],
  yearsExperience: ["years of experience", "years experience", "how many years", "experience level", "experience", "yoe"],
  workAuth: ["work authorization", "authorized to work", "legally work", "work permit", "legally authorized", "eligible to work", "right to work"],
  visaStatus: ["visa", "immigration", "h1b", "opt", "cpt", "status"],
  noticePeriod: ["notice period", "notice", "availability"],
  desiredSalary: ["desired salary", "expected pay", "desired pay"],

  // Education (expanded)
  educationLevel: [
    "highest level of education",
    "education level",
    "highest education",
    "highest level",
    "highest qualification",
    "qualification",
    "level of education"
  ],
  university: ["university", "college", "school", "institution", "alma mater"],
  degree: ["degree earned", "degree completed"],
  major: ["specialization"],
  graduationYear: ["graduation year", "graduated", "year of graduation", "year completed", "grad year", "class of"],

  summary: ["summary", "about you", "bio"],
  coverLetter: ["cover letter", "covering letter", "why do you want", "tell us about yourself", "additional information", "anything else"],

  // ── Sprint 6A additions ────────────────────────────────────────────────────

  // Work & Experience
  startDate:          ["start date", "available to start", "earliest start", "when can you start"],
  visaSponsorship:    ["visa sponsorship", "sponsorship", "require sponsorship", "need sponsorship", "work visa"],

  // Compensation
  salaryExpectation:  ["salary", "compensation", "expected salary", "pay expectation"],
  salaryMin:          ["minimum salary", "salary minimum", "lowest acceptable"],
  salaryMax:          ["maximum salary", "salary maximum", "highest expected"],

  // Education
  highestDegree:      ["degree", "highest degree", "education level", "highest education", "qualification"],
  fieldOfStudy:       ["major", "field of study", "area of study", "concentration", "discipline"],

  // Online presence
  githubUrl:          ["github", "git hub", "github profile", "github url"],
  portfolioUrl:       ["portfolio", "personal website", "personal site", "work samples"],
  twitterUrl:         ["twitter", "x.com", "twitter handle", "twitter profile"],

  // Job application
  hearAboutUs:        ["how did you hear", "where did you find", "how did you find", "referral source"],

  // Preferences
  willingToRelocate:  ["relocate", "relocation", "willing to move", "open to relocation"],
  remotePreference:   ["remote", "work from home", "hybrid", "on-site preference", "work arrangement"],

  // Sprint 17: Phone device type field (many ATS show a "Phone type" dropdown)
  phoneType:          ["phone type", "phone device type", "device type", "mobile type"]
};

const AUTOCOMPLETE_MAP = {
  email: ["email"],
  phone: ["tel", "tel-national", "tel-country-code"],
  firstName: ["given-name"],
  lastName: ["family-name"],
  fullName: ["name"],
  address1: ["address-line1"],
  address2: ["address-line2"],
  city: ["address-level2"],
  state: ["address-level1"],
  postalCode: ["postal-code"],
  country: ["country"],
  currentCompany: ["organization"],
  currentTitle: ["organization-title"]
};

function isChoiceControl(field) {
  const t = n(field.type);
  return t === "checkbox" || t === "radio";
}

// FIX: was checking only field.signatureText, causing misses when signatureText
// is empty but the label or placeholder clearly marks this as a referral field.
function isReferralLike(field) {
  const combined = [field.labelText, field.placeholder, field.name, field.signatureText]
    .filter(Boolean)
    .map(s => n(s))
    .join(" ");
  return (
    combined.includes("how did you find") ||
    combined.includes("how did you hear") ||
    combined.includes("source") ||
    combined.includes("referral") ||
    combined.includes("referred by") ||
    combined.includes("employee")
  );
}

// FIX: was checking `t === "input"` where t comes from field.type (e.g. "text",
// "email" — never the string "input"). Now checks field.tag for the element
// tag name and field.type for the input type attribute separately.
function isPickerLike(field) {
  const tag = n(field.tag);         // e.g. "input", "select", "textarea"
  const type = n(field.type);       // e.g. "text", "email", "tel"
  const ph = n(field.placeholder);
  const sig = n(field.signatureText);
  return (tag === "input" && type === "text") && (ph === "search" || sig.includes(" | search | "));
}

function matchAutocomplete(field) {
  const ac = n(field.autocomplete);
  if (!ac) return null;

  for (const [key, vals] of Object.entries(AUTOCOMPLETE_MAP)) {
    for (const v of vals) {
      if (ac === v) return { profileKey: key, confidence: 0.99, reason: `autocomplete=${v}` };
    }
  }

  if (ac.includes("email")) return { profileKey: "email", confidence: 0.95, reason: "autocomplete contains email" };
  if (ac.includes("tel")) return { profileKey: "phone", confidence: 0.95, reason: "autocomplete contains tel" };

  return null;
}

function scoreByKeywords(field, key) {
  const text = n(field.signatureText);
  const name = n(field.name);
  const id = n(field.id);
  const label = n(field.labelText);
  const terms = KEY_DEFS[key] || [];
  let score = 0;

  if (isReferralLike(field)) return -999;

  // Term hits
  for (const t of terms) {
    if (text.includes(t)) score += 3;
  }

  // Strong boosts
  if (key === "email" && (field.type === "email" || text.includes("email"))) score += 4;
  if (key === "phone" && (field.type === "tel" || text.includes("phone") || text.includes("mobile"))) score += 4;

  // Education boosts
  if (key === "educationLevel") {
    if (text.includes("highest level") || text.includes("education level") || label.includes("highest")) score += 5;
    if (label.includes("education") || name.includes("education")) score += 2;
  }
  if (key === "degree") {
    if (label.includes("degree") || text.includes("degree")) score += 4;
  }
  if (key === "major") {
    if (label.includes("field of study") || label.includes("major") || text.includes("field of study")) score += 4;
  }
  if (key === "university") {
    if (label.includes("university") || label.includes("college") || label.includes("institution")) score += 4;
  }
  if (key === "graduationYear") {
    if (label.includes("graduation") || text.includes("graduation year")) score += 4;
  }

  // Workday-like ids
  if (key === "city" && (name === "city" || id.includes("--city") || id.endsWith("city"))) score += 6;
  if (key === "postalCode" && (name === "postalcode" || id.includes("postalcode") || id.includes("--postalcode"))) score += 6;
  if (key === "state" && (name === "state" || id.includes("--state"))) score += 5;
  if (key === "country" && (name === "country" || id.includes("--country"))) score += 5;

  // Name boosts
  if (key === "firstName" && (label.includes("first") || name.includes("firstname") || id.includes("firstname"))) score += 3;
  if (key === "lastName" && (label.includes("last") || name.includes("lastname") || id.includes("lastname"))) score += 3;
  if (key === "middleName" && (label.includes("middle") || name.includes("middlename") || id.includes("middlename") || label.includes("middle initial"))) score += 4;

  // Penalties
  if (key === "fullName" && (text.includes("first name") || text.includes("last name") || text.includes("middle name"))) score -= 6;

  // Address guard
  if (key === "address1") {
    if (name === "city" || id.includes("--city") || label === "city") score -= 7;
    if (name === "postalcode" || id.includes("postalcode") || label.includes("postal")) score -= 7;
    if (label === "address line 1" || label.includes("street")) score += 3;
    // If the text/label explicitly says "address 2" or "line 2", this is not address1
    if (text.includes("address 2") || text.includes("address line 2") || label.includes("address 2") || label.includes("line 2")) score -= 8;
  }

  // Phone extension / phone type should not map to phone
  if (key === "phone" && (label.includes("extension") || name === "extension" || id.includes("extension"))) score -= 8;
  // "Phone Type" is a dropdown for Mobile/Home/Work — not the phone number field
  if (key === "phone" && (text.includes("phone type") || text.includes("phone device") || label.includes("type"))) score -= 8;

  return score;
}

function normalizeConfidence(bestScore, secondScore) {
  const margin = bestScore - secondScore;
  const base = Math.max(0, Math.min(1, bestScore / 10));
  const bonus = Math.max(0, Math.min(0.2, margin / 10));
  return Math.max(0, Math.min(0.95, base + bonus));
}

const EEO_KEYWORDS = {
  disability: ["disability", "disabilities", "cc-305", "do you have a disability", "chronic condition"],
  gender: ["gender", "sex", "gender identity"],
  raceEthnicity: [
    "race",
    "ethnicity",
    "ethnic origin",
    "hispanic",
    "latino",
    "ethnicity/race"
  ],
  veteran: ["veteran", "vevraa", "protected veteran", "military", "active member", "reservist"]
};

// FIX: removed hardcoded demographic defaults (gender: "male", raceEthnicity:
// ["asian"], etc.). EEO fields require explicit user configuration — never
// assume demographic values. An empty object causes EEO matching to return
// null/undefined if the user hasn't set these fields, which is the correct
// safe behavior (the field will be skipped rather than filled with wrong data).
const DEFAULT_EEO = {};

function normalizeEeoProfile(profile) {
  const eeo = { ...DEFAULT_EEO, ...(profile?.eeo || {}) };
  if (eeo.raceEthnicity !== undefined && !Array.isArray(eeo.raceEthnicity)) {
    eeo.raceEthnicity = eeo.raceEthnicity ? [eeo.raceEthnicity] : [];
  }
  return eeo;
}

function detectEeoKey(text) {
  const t = n(text);
  for (const [key, terms] of Object.entries(EEO_KEYWORDS)) {
    for (const term of terms) {
      if (t.includes(term)) return key;
    }
  }
  return null;
}

export function matchEEOGroup(group, profile) {
  const text = [
    group?.questionText,
    group?.legendText,
    group?.name,
    ...(group?.options || []).map((o) => o.labelText),
    ...(group?.options || []).map((o) => o.value)
  ]
    .filter(Boolean)
    .join(" ");

  const eeoKey = detectEeoKey(text);
  if (!eeoKey) return null;

  const eeo = normalizeEeoProfile(profile);
  const desired = eeo[eeoKey];

  // If the user hasn't configured this EEO field, do not fill it.
  if (desired === undefined || desired === null) return null;

  return {
    eeoKey,
    desired,
    reason: `eeo:${eeoKey}`
  };
}

export function heuristicMatch(field) {
  if (isReferralLike(field)) {
    return { profileKey: null, confidence: 0.0, reason: "skipped referral/source field" };
  }

  if (isChoiceControl(field)) {
    return { profileKey: null, confidence: 0.0, reason: "skipped checkbox/radio by default" };
  }

  // 1) autocomplete attribute — highest confidence
  const ac = matchAutocomplete(field);
  if (ac) return ac;

  // 2) keyword scoring
  let bestKey = null;
  let bestScore = -999;
  let secondScore = -999;

  const allKeys = Object.keys(KEY_DEFS);
  for (const key of allKeys) {
    const s = scoreByKeywords(field, key);
    if (s > bestScore) {
      secondScore = bestScore;
      bestScore = s;
      bestKey = key;
    } else if (s > secondScore) {
      secondScore = s;
    }
  }

  if (!bestKey || bestScore <= 0) {
    return { profileKey: null, confidence: 0.0, reason: "no strong match" };
  }

  let confidence = normalizeConfidence(bestScore, secondScore);
  let reason = `keyword score=${bestScore} margin=${bestScore - secondScore}`;

  if (isPickerLike(field) && confidence > 0.60) {
    confidence = 0.60;
    reason += " • picker cap";
  }

  return { profileKey: bestKey, confidence, reason };
}
