export function calculateProfileStrength(fields) {
  if (!fields || typeof fields !== "object") {
    return { score: 0, missing: [], partial: [] };
  }

  const required = [
    "firstName", "lastName", "email", "phone",
    "locationCity", "locationState",
    "currentTitle", "currentCompany",
    "education",
    "experience"
  ];

  const important = [
    "skills",
    "workAuthUS",
    "workModePreference",
    "desiredSalary",
    "relocate",
    "linkedin",
    "availableStartDate"
  ];

  function isFilled(key, value) {
    if (key === "education" || key === "experience") {
      return Array.isArray(value) && value.length >= 1;
    }
    if (key === "skills") {
      return Array.isArray(value) && value.length >= 3;
    }
    if (typeof value === "boolean") return value;
    return String(value || "").trim().length > 0;
  }

  let score = 0;
  const missing = [];
  const partial = [];

  for (const key of required) {
    const val = fields[key];
    if (isFilled(key, val)) {
      score += 8;
    } else {
      missing.push(key);
    }
  }

  for (const key of important) {
    const val = fields[key];
    if (isFilled(key, val)) {
      score += 2;
    } else {
      partial.push(key);
    }
  }

  const finalScore = missing.length === 0 && partial.length === 0
    ? 100
    : Math.min(100, score);

  return {
    score: finalScore,
    missing,
    partial
  };
}
