import { describe, it, expect } from "vitest";
import { MSG, BG_ACTIONS } from "../../src/shared/constants.js";

describe("constants — MSG", () => {
  it("exports MSG.APPLY as the canonical apply constant", () => {
    expect(MSG.APPLY).toBe("FORMPILOT_APPLY");
  });

  it("exports MSG.SCAN_FIELDS as the canonical scan constant", () => {
    expect(MSG.SCAN_FIELDS).toBe("FORMPILOT_SCAN_FIELDS");
  });

  it("exports deprecated SCAN constant (backward compat)", () => {
    expect(MSG.SCAN).toBeDefined();
    expect(MSG.SCAN).toBe("FORMPILOT_SCAN");
  });

  it("exports deprecated APPLY_FILL constant (backward compat)", () => {
    expect(MSG.APPLY_FILL).toBeDefined();
    expect(MSG.APPLY_FILL).toBe("FORMPILOT_APPLY_FILL");
  });

  it("exports deprecated APPLY_FILLS constant (backward compat)", () => {
    expect(MSG.APPLY_FILLS).toBeDefined();
    expect(MSG.APPLY_FILLS).toBe("FORMPILOT_APPLY_FILLS");
  });

  it("has no duplicate string values across non-deprecated entries", () => {
    const canonical = [MSG.PING, MSG.PONG, MSG.SCAN_FIELDS, MSG.SCAN_RESULT,
      MSG.PREVIEW_FILL, MSG.PREVIEW_RESULT, MSG.APPLY, MSG.APPLY_RESULT,
      MSG.CLEAR_FILLS, MSG.CLEAR_RESULT, MSG.DOC_GET, MSG.FILE_ATTACH];
    const unique = new Set(canonical);
    expect(unique.size).toBe(canonical.length);
  });
});

describe("constants — BG_ACTIONS", () => {
  it("exports GET_PROFILE_FOR_DISPLAY", () => {
    expect(BG_ACTIONS.GET_PROFILE_FOR_DISPLAY).toBe("GET_PROFILE_FOR_DISPLAY");
  });

  it("exports GET_PROFILE_FOR_FILL", () => {
    expect(BG_ACTIONS.GET_PROFILE_FOR_FILL).toBe("GET_PROFILE_FOR_FILL");
  });

  it("exports GET_RESUME_FILE", () => {
    expect(BG_ACTIONS.GET_RESUME_FILE).toBe("GET_RESUME_FILE");
  });

  it("exports GET_AI_CONFIG", () => {
    expect(BG_ACTIONS.GET_AI_CONFIG).toBe("GET_AI_CONFIG");
  });

  it("exports FILL_ACTIVE_PROFILE", () => {
    expect(BG_ACTIONS.FILL_ACTIVE_PROFILE).toBe("FILL_ACTIVE_PROFILE");
  });

  it("exports deprecated GET_ACTIVE_PROFILE (backward compat)", () => {
    expect(BG_ACTIONS.GET_ACTIVE_PROFILE).toBe("GET_ACTIVE_PROFILE");
  });

  it("exports rule and corrections actions", () => {
    expect(BG_ACTIONS.SAVE_RULE).toBe("SAVE_RULE");
    expect(BG_ACTIONS.DELETE_RULE).toBe("DELETE_RULE");
    expect(BG_ACTIONS.GET_RULES).toBe("GET_RULES");
    expect(BG_ACTIONS.GET_CORRECTIONS).toBe("GET_CORRECTIONS");
  });

  it("has no duplicate string values", () => {
    const values = Object.values(BG_ACTIONS);
    const unique = new Set(values);
    expect(unique.size).toBe(values.length);
  });
});
