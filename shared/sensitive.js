const SENSITIVE_KEYWORDS = [
  "ssn",
  "social security",
  "passport",
  "bank",
  "routing",
  "account number",
  "iban",
  "swift",
  "tax",
  "ein",
  "pan",
  "aadhar",
  "dob",
  "date of birth",
  "birth",
  "driver",
  "license",
  "signature"
];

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

export function isSensitiveField(field) {
  // field: { tag, type, signatureText }
  const type = norm(field.type);
  const sig = norm(field.signatureText);

  // Hard blocks by type
  if (type === "password") return { blocked: true, reason: "password field" };
  if (type === "file") return { blocked: true, reason: "file upload" };

  // Captcha-like
  for (const k of CAPTCHA_KEYWORDS) {
    if (sig.includes(k)) return { blocked: true, reason: "captcha-like" };
  }

  // Sensitive keywords
  for (const k of SENSITIVE_KEYWORDS) {
    if (sig.includes(k)) return { blocked: true, reason: `sensitive: ${k}` };
  }

  return { blocked: false, reason: "" };
}
