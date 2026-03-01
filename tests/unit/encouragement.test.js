import { beforeEach, describe, expect, it } from "vitest";
import { getEncouragement } from "../../src/shared/encouragement.js";

describe("getEncouragement", () => {
  beforeEach(() => {
    delete getEncouragement._state;
  });

  it("returns a string for a valid trigger", () => {
    const msg = getEncouragement("first_fill");
    expect(typeof msg).toBe("string");
    expect(msg.length).toBeGreaterThan(0);
  });

  it("returns an empty string for unknown triggers", () => {
    expect(getEncouragement("not_a_real_trigger")).toBe("");
  });

  it("rotates messages for the same trigger", () => {
    const first = getEncouragement("fill_partial");
    const second = getEncouragement("fill_partial");
    expect(first).not.toBe(second);
  });

  it("substitutes {count} and {seconds} tokens", () => {
    let msg = "";
    for (let i = 0; i < 4; i++) {
      msg = getEncouragement("fill_success", { count: 12, seconds: 7 });
      if (msg.includes("{count}") || msg.includes("{seconds}")) continue;
      if (msg.includes("12") && msg.includes("7")) break;
    }
    expect(msg).toContain("12");
    expect(msg).toContain("7");
  });

  it("does not throw when context values are missing", () => {
    expect(() => getEncouragement("fill_success")).not.toThrow();
    expect(() => getEncouragement("fill_success", {})).not.toThrow();
  });
});

