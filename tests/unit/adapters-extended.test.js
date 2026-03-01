/**
 * adapters-extended.test.js
 *
 * Tests for Sprint 10 adapters: Indeed, LinkedIn, Ashby,
 * and the getAdapterName() helper added to the registry.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { getAdapter, getAdapterName } from "../../src/adapters/index.js";

// ── Registry — new adapters ────────────────────────────────────────────────────

describe("Adapter registry — Sprint 10 adapters", () => {
  it("getAdapter('indeed.com') returns Indeed adapter", () => {
    const adapter = getAdapter("indeed.com");
    expect(adapter).not.toBeNull();
    expect(adapter.name).toBe("Indeed");
  });

  it("getAdapter('smartapply.indeed.com') returns Indeed adapter", () => {
    const adapter = getAdapter("smartapply.indeed.com");
    expect(adapter).not.toBeNull();
    expect(adapter.name).toBe("Indeed");
  });

  it("getAdapter('linkedin.com') returns LinkedIn adapter", () => {
    const adapter = getAdapter("linkedin.com");
    expect(adapter).not.toBeNull();
    expect(adapter.name).toBe("LinkedIn");
  });

  it("getAdapter('www.linkedin.com') returns LinkedIn adapter", () => {
    const adapter = getAdapter("www.linkedin.com");
    expect(adapter).not.toBeNull();
    expect(adapter.name).toBe("LinkedIn");
  });

  it("getAdapter('jobs.ashbyhq.com') returns Ashby adapter", () => {
    const adapter = getAdapter("jobs.ashbyhq.com");
    expect(adapter).not.toBeNull();
    expect(adapter.name).toBe("Ashby");
  });

  it("getAdapter('app.ashbyhq.com') returns Ashby adapter", () => {
    const adapter = getAdapter("app.ashbyhq.com");
    expect(adapter).not.toBeNull();
    expect(adapter.name).toBe("Ashby");
  });
});

// ── getAdapterName helper ──────────────────────────────────────────────────────

describe("getAdapterName()", () => {
  it("returns 'LinkedIn' for linkedin.com", () => {
    expect(getAdapterName("linkedin.com")).toBe("LinkedIn");
  });

  it("returns 'Indeed' for indeed.com", () => {
    expect(getAdapterName("indeed.com")).toBe("Indeed");
  });

  it("returns 'Ashby' for jobs.ashbyhq.com", () => {
    expect(getAdapterName("jobs.ashbyhq.com")).toBe("Ashby");
  });

  it("returns 'Workday' for myworkday.com", () => {
    expect(getAdapterName("myworkday.com")).toBe("Workday");
  });

  it("returns 'Generic' for unknown.com", () => {
    expect(getAdapterName("unknown.com")).toBe("Generic");
  });

  it("returns 'Generic' for localhost", () => {
    expect(getAdapterName("localhost")).toBe("Generic");
  });
});

// ── Adapter shape — all 6 adapters ────────────────────────────────────────────

describe("All 6 adapters have required shape", () => {
  const ALL_ADAPTERS = [
    ["myworkday.com",          "Workday"],
    ["app.greenhouse.io",      "Greenhouse"],
    ["jobs.lever.co",          "Lever"],
    ["indeed.com",             "Indeed"],
    ["linkedin.com",           "LinkedIn"],
    ["jobs.ashbyhq.com",       "Ashby"],
  ];

  for (const [hostname, expectedName] of ALL_ADAPTERS) {
    it(`${expectedName} adapter has name string and matches function`, () => {
      const adapter = getAdapter(hostname);
      expect(adapter).not.toBeNull();
      expect(typeof adapter.name).toBe("string");
      expect(adapter.name).toBe(expectedName);
      expect(typeof adapter.matches).toBe("function");
    });
  }
});

// ── Indeed adapter — fillField native setter ───────────────────────────────────

describe("Indeed adapter — fillField", () => {
  let el;

  beforeEach(() => {
    el = document.createElement("input");
    el.type = "text";
    document.body.appendChild(el);
  });

  afterEach(() => {
    document.body.removeChild(el);
  });

  it("uses Object.getOwnPropertyDescriptor (native setter) to fill text inputs", () => {
    const adapter = getAdapter("indeed.com");
    const spy = vi.spyOn(Object, "getOwnPropertyDescriptor");

    adapter.fillField(el, "Jane");

    const relevantCall = spy.mock.calls.find(
      ([proto, prop]) =>
        prop === "value" && proto === HTMLInputElement.prototype
    );
    expect(relevantCall).toBeDefined();
    expect(el.value).toBe("Jane");

    spy.mockRestore();
  });

  it("dispatches input and change events with composed:true", () => {
    const adapter = getAdapter("indeed.com");
    const inputEvents  = [];
    const changeEvents = [];
    el.addEventListener("input",  (e) => inputEvents.push(e));
    el.addEventListener("change", (e) => changeEvents.push(e));

    adapter.fillField(el, "test");
    expect(inputEvents).toHaveLength(1);
    expect(changeEvents).toHaveLength(1);
    expect(inputEvents[0].bubbles).toBe(true);
    expect(inputEvents[0].composed).toBe(true);
  });

  it("returns false for file input", () => {
    const adapter = getAdapter("indeed.com");
    const file = document.createElement("input");
    file.type = "file";
    expect(adapter.fillField(file, "anything")).toBe(false);
  });

  it("returns false for hidden input", () => {
    const adapter = getAdapter("indeed.com");
    const hidden = document.createElement("input");
    hidden.type = "hidden";
    expect(adapter.fillField(hidden, "secret")).toBe(false);
  });
});

// ── LinkedIn adapter — modal scoping ──────────────────────────────────────────

describe("LinkedIn adapter — scanFields modal scoping", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("scopes scanning to .jobs-easy-apply-modal when present", () => {
    // Create a modal with one labelled input inside it
    const modal = document.createElement("div");
    modal.className = "jobs-easy-apply-modal";

    const label = document.createElement("label");
    label.textContent = "First name";
    const input = document.createElement("input");
    input.type = "text";
    input.id = "fname-modal";
    label.setAttribute("for", "fname-modal");
    modal.appendChild(label);
    modal.appendChild(input);
    document.body.appendChild(modal);

    // Input outside modal — should NOT be included
    const outsideInput = document.createElement("input");
    outsideInput.type = "text";
    outsideInput.id = "outside-field";
    document.body.appendChild(outsideInput);

    const adapter = getAdapter("linkedin.com");
    const fields = adapter.scanFields(document);

    // All returned fields should be inside the modal (not the outside input)
    const hasOutside = fields.some(f => f.el?.id === "outside-field");
    expect(hasOutside).toBe(false);
  });

  it("falls back to document when modal is absent", () => {
    const input = document.createElement("input");
    input.type = "text";
    input.id = "no-modal-field";
    document.body.appendChild(input);

    const adapter = getAdapter("linkedin.com");
    // Should not throw — just scans full document
    expect(() => adapter.scanFields(document)).not.toThrow();
  });

  it("afterFill does not throw when modal is absent", () => {
    const adapter = getAdapter("linkedin.com");
    expect(() => adapter.afterFill()).not.toThrow();
  });
});
