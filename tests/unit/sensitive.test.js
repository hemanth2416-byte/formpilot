import { describe, it, expect } from "vitest";
import { isSensitiveField } from "../../src/shared/sensitive.js";

function field(signatureText, type = "text") {
  return { type, signatureText };
}

// ── SHOULD BLOCK ─────────────────────────────────────────────────────────────

describe("isSensitiveField — should block", () => {
  it("blocks password input type", () => {
    expect(isSensitiveField(field("enter your password", "password")).blocked).toBe(true);
  });

  it("blocks file input type", () => {
    expect(isSensitiveField(field("upload resume", "file")).blocked).toBe(true);
  });

  it("blocks CVV field", () => {
    expect(isSensitiveField(field("cvv")).blocked).toBe(true);
  });

  it("blocks card number field", () => {
    expect(isSensitiveField(field("card number")).blocked).toBe(true);
  });

  it("blocks credit card field", () => {
    expect(isSensitiveField(field("credit card number")).blocked).toBe(true);
  });

  it("blocks driver's license field", () => {
    expect(isSensitiveField(field("driver's license number")).blocked).toBe(true);
  });

  it("blocks drivers license variant", () => {
    expect(isSensitiveField(field("drivers license")).blocked).toBe(true);
  });

  it("blocks driver license variant", () => {
    expect(isSensitiveField(field("driver license")).blocked).toBe(true);
  });

  it("blocks SSN (whole word)", () => {
    expect(isSensitiveField(field("ssn")).blocked).toBe(true);
  });

  it("blocks bank account number", () => {
    expect(isSensitiveField(field("bank account number")).blocked).toBe(true);
  });

  it("blocks routing number", () => {
    expect(isSensitiveField(field("routing number")).blocked).toBe(true);
  });

  it("blocks social security number", () => {
    expect(isSensitiveField(field("social security number")).blocked).toBe(true);
  });

  it("blocks pin field (whole word)", () => {
    expect(isSensitiveField(field("enter your pin")).blocked).toBe(true);
  });

  it("blocks security code", () => {
    expect(isSensitiveField(field("security code")).blocked).toBe(true);
  });

  it("blocks captcha-like field", () => {
    expect(isSensitiveField(field("captcha verify")).blocked).toBe(true);
  });

  it("blocks recaptcha", () => {
    expect(isSensitiveField(field("recaptcha challenge")).blocked).toBe(true);
  });
});

// ── SHOULD NOT BLOCK (false positive regression tests) ───────────────────────

describe("isSensitiveField — should NOT block (false positive regressions)", () => {
  it("does not block 'licensed professional'", () => {
    expect(isSensitiveField(field("are you a licensed professional?")).blocked).toBe(false);
  });

  it("does not block 'licensed to work'", () => {
    expect(isSensitiveField(field("are you licensed to work in the US?")).blocked).toBe(false);
  });

  it("does not block 'driver of innovation' (standalone driver keyword)", () => {
    expect(isSensitiveField(field("are you a driver of innovation?")).blocked).toBe(false);
  });

  it("does not block 'bank holiday' — whole-word bank should only block banking contexts", () => {
    // 'bank' as a whole word inside 'bank holiday' is NOT a financial data field.
    // The word 'bank' should require context (account, details, transfer) to block.
    expect(isSensitiveField(field("bank holiday availability")).blocked).toBe(false);
  });

  it("does not block 'question bank'", () => {
    expect(isSensitiveField(field("question bank selection")).blocked).toBe(false);
  });

  it("does not block 'bankruptcy'", () => {
    expect(isSensitiveField(field("have you declared bankruptcy?")).blocked).toBe(false);
  });

  it("does not block 'Citibank' (substring bank in brand name)", () => {
    expect(isSensitiveField(field("Citibank customer reference")).blocked).toBe(false);
  });

  it("does not block plain 'first name' field", () => {
    expect(isSensitiveField(field("first name")).blocked).toBe(false);
  });

  it("does not block plain 'email address' field", () => {
    expect(isSensitiveField(field("email address")).blocked).toBe(false);
  });
});
