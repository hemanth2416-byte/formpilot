import { describe, it, expect } from "vitest";
import { matchQuestionPattern, QUESTION_PATTERNS } from "../../src/shared/questionPatterns.js";

describe("matchQuestionPattern", () => {
  it("returns null for empty or blank input", () => {
    expect(matchQuestionPattern("")).toBeNull();
    expect(matchQuestionPattern("   ")).toBeNull();
    expect(matchQuestionPattern(null)).toBeNull();
  });

  it("matches work authorization question", () => {
    const result = matchQuestionPattern("Are you legally authorized to work in the US?");
    expect(result).not.toBeNull();
    expect(result.key).toBe("workAuthUS");
    expect(result.answerType).toBe("yesno");
    expect(result.confidence).toBeGreaterThanOrEqual(0.5);
  });

  it("matches visa sponsorship question", () => {
    const result = matchQuestionPattern("Will you now or in the future require visa sponsorship?");
    expect(result).not.toBeNull();
    expect(result.key).toBe("visaSponsorship");
    expect(result.answerType).toBe("yesno");
  });

  it("matches gender identity question", () => {
    const result = matchQuestionPattern("What is your gender identity?");
    expect(result).not.toBeNull();
    expect(result.key).toBe("eeo.gender");
    expect(result.answerType).toBe("choice");
  });

  it("matches veteran status question", () => {
    const result = matchQuestionPattern("Please identify your veteran status");
    expect(result).not.toBeNull();
    expect(result.key).toBe("eeo.veteran");
  });

  it("returns null for unrecognised question text", () => {
    const result = matchQuestionPattern("What is your favourite colour?");
    expect(result).toBeNull();
  });
});

describe("QUESTION_PATTERNS completeness", () => {
  it("has at least 15 patterns", () => {
    expect(QUESTION_PATTERNS.length).toBeGreaterThanOrEqual(15);
  });

  it("every pattern has required fields", () => {
    for (const p of QUESTION_PATTERNS) {
      expect(p.pattern).toBeInstanceOf(RegExp);
      expect(typeof p.key).toBe("string");
      expect(["yesno", "choice"]).toContain(p.answerType);
    }
  });
});
