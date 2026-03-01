import { describe, it, expect } from "vitest";
import { calculateMinutesSaved as fromTimeUtils } from "../../src/shared/timeUtils.js";
import { calculateMinutesSaved as fromJobStore } from "../../src/shared/jobStore.js";

describe("calculateMinutesSaved (timeUtils)", () => {
  it("returns 0 for zero fields", () => {
    expect(fromTimeUtils(0)).toBe(0);
  });

  it("returns 0 for four fields", () => {
    expect(fromTimeUtils(4)).toBe(0);
  });

  it("returns 5 for eight fields", () => {
    expect(fromTimeUtils(8)).toBe(5);
  });

  it("returns 5 for twenty fields", () => {
    expect(fromTimeUtils(20)).toBe(5);
  });

  it("returns 10 for forty fields", () => {
    expect(fromTimeUtils(40)).toBe(10);
  });
});

describe("jobStore backward compatibility export", () => {
  it("re-exports calculateMinutesSaved from jobStore", () => {
    expect(typeof fromJobStore).toBe("function");
    expect(fromJobStore(40)).toBe(10);
  });
});
