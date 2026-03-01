/**
 * questionPatterns.js — Regex patterns for matching common job application
 * questions to profile keys.
 *
 * Used by filler.js to resolve radio-group and checkbox-group questions to
 * the correct profile key so the right value can be selected automatically.
 *
 * Each pattern entry:
 *   pattern    — RegExp tested against the group's question text (case-insensitive).
 *   key        — Profile key string (dot-notation for nested: "eeo.gender").
 *   answerType — How filler.js should interpret the profile value:
 *                  "yesno"  → boolean coerced to Yes/No option text.
 *                  "choice" → string value matched fuzzily against option labels.
 */

/** @typedef {{ pattern: RegExp, key: string, answerType: "yesno" | "choice" }} QuestionPattern */

/** @type {QuestionPattern[]} */
export const QUESTION_PATTERNS = [
  // Work authorization type — must come BEFORE the general work auth pattern.
  // "What is your work authorization type?" / "immigration status"
  {
    pattern: /work\s+auth(orization)?\s+type|immigration\s+status|visa\s+type|employment\s+authorization\s+type/i,
    key: "workAuthType",
    answerType: "choice"
  },
  // Work authorization — "Are you legally authorized to work in the US?"
  {
    pattern: /legally\s+authorized|authorized\s+to\s+work|work\s+authorization|eligible\s+to\s+work/i,
    key: "workAuthUS",
    answerType: "yesno"
  },
  // Visa sponsorship (now) — "Will you require sponsorship to begin employment?"
  {
    pattern: /require\s+sponsor(ship)?\s*(now|to\s+begin|to\s+start|currently)|current(ly)?\s+(require|need)\s+sponsor/i,
    key: "requiresSponsorshipNow",
    answerType: "yesno"
  },
  // Visa sponsorship (future) — "visa sponsorship in the future" / "sponsorship in the future"
  // Matches when "sponsorship" appears BEFORE "future" in the sentence.
  {
    pattern: /sponsor(ship)?\s+(in\s+the\s+)?future/i,
    key: "requiresSponsorshipFuture",
    answerType: "yesno"
  },
  // STEM OPT — "Are you eligible for STEM OPT extension?"
  {
    pattern: /stem\s+opt|opt\s+extension|stem.*optional\s+practical/i,
    key: "stemOptEligible",
    answerType: "yesno"
  },
  // Visa sponsorship generic — "Will you require visa sponsorship?" (now or in general)
  {
    pattern: /visa\s+sponsor|require\s+sponsor|need\s+(a\s+)?sponsor|immigration\s+sponsor/i,
    key: "visaSponsorship",
    answerType: "yesno"
  },
  // Age verification — "Are you 18 or older?"
  {
    pattern: /18\s*(or\s*(older|over)|years\s*of\s*age|and\s*above)|over\s*18|at\s*least\s*18/i,
    key: "standard.over18",
    answerType: "yesno"
  },
  // Remote work / work mode preference
  {
    pattern: /remote\s+work|work\s+remote|work\s+from\s+home|wfh|hybrid\s+work|in.?person/i,
    key: "remotePreference",
    answerType: "choice"
  },
  // Willing to relocate
  {
    pattern: /willing\s+to\s+relocate|open\s+to\s+relocat|willing.*relocation/i,
    key: "willingToRelocate",
    answerType: "yesno"
  },
  // Employment type (full-time / part-time / contract)
  {
    pattern: /employment\s+type|full.?time|part.?time|contract\s+type|job\s+type/i,
    key: "standard.workMode",
    answerType: "choice"
  },
  // Veteran status
  {
    pattern: /veteran\s+status|military\s+service|protected\s+veteran/i,
    key: "eeo.veteran",
    answerType: "choice"
  },
  // Disability status
  {
    pattern: /disability|disabled|handicap|section\s+503/i,
    key: "eeo.disability",
    answerType: "choice"
  },
  // Gender identity
  {
    pattern: /gender\s*(identity|identification)?|identify\s+as.*gender|sex\s*\(/i,
    key: "eeo.gender",
    answerType: "choice"
  },
  // Race / ethnicity
  {
    pattern: /race|ethni|racial\s+background|hispanic|latino/i,
    key: "eeo.raceEthnicity",
    answerType: "choice"
  },
  // Willing to travel
  {
    pattern: /willing\s+to\s+travel|travel\s+required|travel\s+up\s+to/i,
    key: "standard.travel",
    answerType: "yesno"
  },
  // Prior employment / worked here before
  {
    pattern: /previously\s+(employed|worked)|worked\s+(here|for\s+us)\s+before|prior\s+employment/i,
    key: "standard.priorEmployment",
    answerType: "yesno"
  },
  // Criminal record / background check
  {
    pattern: /criminal\s+(record|conviction|background)|background\s+check|felony|misdemeanor/i,
    key: "standard.criminalRecord",
    answerType: "yesno"
  },
  // Salary expectations
  {
    pattern: /salary\s+expect|desired\s+salary|expected\s+(compensation|pay)|current\s+salary/i,
    key: "salaryExpectation",
    answerType: "choice"
  },
  // How did you hear about us
  {
    pattern: /how\s+did\s+you\s+(hear|learn|find)\s+(about|of)|referral\s+source|where\s+did\s+you\s+hear/i,
    key: "hearAboutUs",
    answerType: "choice"
  }
];

/**
 * Matches question text against all known patterns and returns the first match.
 *
 * @param {string} questionText - Label or question text extracted from the form group.
 * @returns {{ key: string, confidence: number, answerType: string } | null}
 */
export function matchQuestionPattern(questionText) {
  const text = String(questionText || "").trim();
  if (!text) return null;

  for (const { pattern, key, answerType } of QUESTION_PATTERNS) {
    if (pattern.test(text)) {
      return { key, confidence: 0.85, answerType };
    }
  }

  return null;
}
