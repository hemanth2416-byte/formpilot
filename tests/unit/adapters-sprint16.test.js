/**
 * adapters-sprint16.test.js
 *
 * Tests for Sprint 16 adapters: Taleo, iCIMS, ADP.
 */

import { describe, it, expect } from "vitest";
import { getAdapter, getAdapterName } from "../../src/adapters/index.js";

// ── Registry matches ───────────────────────────────────────────────────────────

describe("Adapter registry — Sprint 16 adapters", () => {
  it("getAdapter('company.taleo.net') returns Taleo adapter", () => {
    const adapter = getAdapter("company.taleo.net");
    expect(adapter).not.toBeNull();
    expect(adapter.name).toBe("Taleo");
  });

  it("getAdapter('tbe.taleo.net') returns Taleo adapter", () => {
    const adapter = getAdapter("tbe.taleo.net");
    expect(adapter).not.toBeNull();
    expect(adapter.name).toBe("Taleo");
  });

  it("getAdapter('jobs.icims.com') returns iCIMS adapter", () => {
    const adapter = getAdapter("jobs.icims.com");
    expect(adapter).not.toBeNull();
    expect(adapter.name).toBe("iCIMS");
  });

  it("getAdapter('careers-company.icims.com') returns iCIMS adapter", () => {
    const adapter = getAdapter("careers-company.icims.com");
    expect(adapter).not.toBeNull();
    expect(adapter.name).toBe("iCIMS");
  });

  it("getAdapter('workforcenow.adp.com') returns ADP adapter", () => {
    const adapter = getAdapter("workforcenow.adp.com");
    expect(adapter).not.toBeNull();
    expect(adapter.name).toBe("ADP");
  });

  it("getAdapter('recruiting.adp.com') returns ADP adapter", () => {
    const adapter = getAdapter("recruiting.adp.com");
    expect(adapter).not.toBeNull();
    expect(adapter.name).toBe("ADP");
  });

  it("getAdapterName('tbe.taleo.net') returns 'Taleo'", () => {
    expect(getAdapterName("tbe.taleo.net")).toBe("Taleo");
  });

  it("getAdapterName('jobs.icims.com') returns 'iCIMS'", () => {
    expect(getAdapterName("jobs.icims.com")).toBe("iCIMS");
  });

  it("getAdapterName('workforcenow.adp.com') returns 'ADP'", () => {
    expect(getAdapterName("workforcenow.adp.com")).toBe("ADP");
  });
});

// ── iCIMS scanFields ───────────────────────────────────────────────────────────

describe("iCIMS adapter — scanFields()", () => {
  it("has null fillField (uses standard fill events)", () => {
    const adapter = getAdapter("jobs.icims.com");
    expect(adapter).not.toBeNull();
    expect(adapter.fillField).toBeNull();
    expect(adapter.afterFill).toBeNull();
  });

  it("has a scanFields function", () => {
    const adapter = getAdapter("jobs.icims.com");
    expect(typeof adapter.scanFields).toBe("function");
  });
});

// ── ADP adapter ────────────────────────────────────────────────────────────────

describe("ADP adapter", () => {
  it("has fillField (React native setter)", () => {
    const adapter = getAdapter("workforcenow.adp.com");
    expect(adapter).not.toBeNull();
    expect(typeof adapter.fillField).toBe("function");
  });

  it("fillField sets input value and dispatches events", () => {
    const adapter = getAdapter("workforcenow.adp.com");
    const events = [];
    const input = {
      tagName: "INPUT",
      value: "",
      dispatchEvent: (e) => events.push(e.type)
    };
    // adpFillField should call set + fire input + change
    const result = adapter.fillField(input, "Jane");
    expect(result).toBe(true);
    expect(events).toContain("input");
    expect(events).toContain("change");
  });
});

// ── Taleo adapter ──────────────────────────────────────────────────────────────

describe("Taleo adapter", () => {
  it("has null fillField (standard events work)", () => {
    const adapter = getAdapter("tbe.taleo.net");
    expect(adapter.fillField).toBeNull();
    expect(adapter.afterFill).toBeNull();
  });
});
