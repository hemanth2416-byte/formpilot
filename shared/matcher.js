function n(s) {
  return String(s || "").toLowerCase();
}

function includesAny(text, arr) {
  const t = n(text);
  return arr.some(k => t.includes(k));
}

// Key descriptions used for matching (Phase 5 will embed these for MiniLM)
export const KEY_DEFS = {
  fullName: ["full name", "your name", "name"],
  firstName: ["first name", "given name"],
  lastName: ["last name", "family name", "surname"],
  email: ["email", "email address"],
  phone: ["phone", "mobile", "cell", "telephone", "contact number"],
  address1: ["address", "street", "address line 1"],
  address2: ["address line 2", "apt", "suite", "unit"],
  city: ["city", "town"],
  state: ["state", "province", "region"],
  postalCode: ["zip", "zipcode", "postal", "pin code"],
  country: ["country", "nation"],
  linkedin: ["linkedin"],
  github: ["github"],
  portfolio: ["portfolio"],
  website: ["website", "personal site", "homepage", "url"],
  currentCompany: ["current company", "company", "employer"],
  currentTitle: ["current title", "job title", "role", "position"],
  yearsExperience: ["years of experience", "experience", "yoe"],
  workAuth: ["work authorization", "authorized to work", "legally work", "work permit"],
  visaStatus: ["visa", "immigration", "h1b", "opt", "cpt", "status"],
  noticePeriod: ["notice period", "notice", "availability", "start date"],
  desiredSalary: ["salary", "compensation", "expected pay", "desired pay"],
  university: ["university", "college", "school"],
  degree: ["degree"],
  major: ["major", "field of study"],
  graduationYear: ["graduation year", "graduated", "year of graduation"],
  summary: ["summary", "about you", "bio"],
  coverLetter: ["cover letter"]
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

function matchAutocomplete(field) {
  const ac = n(field.autocomplete);
  if (!ac) return null;

  for (const [key, vals] of Object.entries(AUTOCOMPLETE_MAP)) {
    for (const v of vals) {
      if (ac === v) {
        return { profileKey: key, confidence: 0.99, reason: `autocomplete=${v}` };
      }
    }
  }

  // common combos
  if (ac.includes("email")) return { profileKey: "email", confidence: 0.95, reason: "autocomplete contains email" };
  if (ac.includes("tel")) return { profileKey: "phone", confidence: 0.95, reason: "autocomplete contains tel" };

  return null;
}

function scoreByKeywords(field, key) {
  const text = n(field.signatureText);
  const terms = KEY_DEFS[key] || [];
  let score = 0;

  // exact-ish boosts
  for (const t of terms) {
    if (text.includes(t)) score += 3;
  }

  // structural boosts
  if (key === "email" && (field.type === "email" || text.includes("email"))) score += 4;
  if (key === "phone" && (field.type === "tel" || text.includes("phone") || text.includes("mobile"))) score += 4;

  if (key === "firstName" && text.includes("first")) score += 2;
  if (key === "lastName" && (text.includes("last") || text.includes("surname"))) score += 2;

  if (key === "linkedin" && text.includes("linkedin")) score += 5;
  if (key === "github" && text.includes("github")) score += 5;

  // penalties to avoid mistakes
  if (key === "fullName" && (text.includes("first name") || text.includes("last name"))) score -= 3;

  return score;
}

export function heuristicMatch(field) {
  // 1) autocomplete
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

  // normalize score -> confidence
  // bestScore around 6-10 is usually strong; margin matters.
  const margin = bestScore - secondScore;
  const base = Math.max(0, Math.min(1, bestScore / 10));
  const bonus = Math.max(0, Math.min(0.2, margin / 10));
  const confidence = Math.max(0, Math.min(0.95, base + bonus));

  if (!bestKey || bestScore <= 0) {
    return { profileKey: null, confidence: 0.0, reason: "no strong match" };
  }

  return { profileKey: bestKey, confidence, reason: `keyword score=${bestScore} margin=${margin}` };
}
