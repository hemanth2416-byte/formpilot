// THIS IS THE SINGLE SOURCE OF TRUTH for sensitive / blocked field keywords.
// The content script previously maintained a separate inline copy (the `qt`
// array in the minified IIFE). Sprint 2 must update the content script build
// to import from this module instead of duplicating the list.

// ── Phrase keywords (substring match is safe — long enough to be unambiguous) ─
const SENSITIVE_PHRASES = [
  "social security",
  "passport",
  "routing number",     // FIX: was just "routing" — too broad
  "account number",
  "swift",
  "aadhar",
  "date of birth",
  "driver's license",   // FIX: was split into "driver" + "license" separately,
  "drivers license",    //      which caused false positives on "licensed" and
  "driver license",     //      "driver of change", etc.
  "credit card",
  "card number",
  "security code",
  "sort code",
  "signature",
  // FIX: specific bank phrases replace the over-broad "bank" whole-word token.
  // "bank" alone matched "bank holiday", "question bank", etc.
  "bank account",
  "bank details",
  "bank transfer",
  "bank statement"
];

// ── Whole-word keywords (token must appear as a standalone word) ──────────────
// FIX: "bank" removed — too broad as a standalone word. It matched "bank holiday",
//      "question bank", and blocked "Citibank" (via substring "iban" co-match).
//      Replaced with specific "bank ..." phrases above.
// FIX: "iban" moved here from SENSITIVE_PHRASES — substring "iban" appeared inside
//      "Citibank" (cit-i-b-a-n-k), causing a false positive. As a whole-word token,
//      IBAN is always a standalone banking term and won't match brand names.
// FIX: added "cvv", "pin", "ssn", "ein", "pan", "dob", "tax" here.
const SENSITIVE_WORDS = [
  "ssn",
  "iban",
  "cvv",
  "pin",
  "tax",
  "ein",
  "pan",
  "dob"
];

// ── Captcha detection keywords (substring match) ──────────────────────────────
const CAPTCHA_KEYWORDS = [
  "captcha",
  "recaptcha",
  "hcaptcha",
  "verify you are human",
  "i am not a robot"
];

function norm(s) {
  return String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function hasWholeWord(text, word) {
  const t = norm(text);
  const w = norm(word).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(^|[^a-z0-9])${w}([^a-z0-9]|$)`, "i");
  return re.test(t);
}

export function isSensitiveField(field) {
  const type = norm(field.type);
  const sig = norm(field.signatureText);

  // Hard blocks by input type
  if (type === "password") return { blocked: true, reason: "password field" };
  if (type === "file") return { blocked: true, reason: "file upload" };

  // Captcha
  for (const k of CAPTCHA_KEYWORDS) {
    if (sig.includes(k)) return { blocked: true, reason: "captcha-like" };
  }

  // Phrase-level matches (substring is safe here — phrases are long enough)
  for (const phrase of SENSITIVE_PHRASES) {
    if (sig.includes(phrase)) return { blocked: true, reason: `sensitive: ${phrase}` };
  }

  // Whole-word token matches (guards against substring false positives)
  for (const word of SENSITIVE_WORDS) {
    if (hasWholeWord(sig, word)) return { blocked: true, reason: `sensitive: ${word}` };
  }

  return { blocked: false, reason: "" };
}
