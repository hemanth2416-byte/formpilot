/**
 * adapters.test.js
 *
 * Tests for the ATS adapter registry (src/adapters/index.js) and the
 * three built-in adapters: Workday, Greenhouse, and Lever.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getAdapter } from "../../src/adapters/index.js";

// ── Registry ──────────────────────────────────────────────────────────────────

describe("Adapter registry — getAdapter()", () => {
  it("returns Greenhouse adapter for app.greenhouse.io", () => {
    const adapter = getAdapter("app.greenhouse.io");
    expect(adapter).not.toBeNull();
    expect(adapter.name).toBe("Greenhouse");
  });

  it("returns Greenhouse adapter for boards.greenhouse.io", () => {
    const adapter = getAdapter("boards.greenhouse.io");
    expect(adapter).not.toBeNull();
    expect(adapter.name).toBe("Greenhouse");
  });

  it("returns Workday adapter for myworkday.com", () => {
    const adapter = getAdapter("myworkday.com");
    expect(adapter).not.toBeNull();
    expect(adapter.name).toBe("Workday");
  });

  it("returns Workday adapter for subdomain.myworkday.com", () => {
    const adapter = getAdapter("apple.wd5.myworkday.com");
    expect(adapter).not.toBeNull();
    expect(adapter.name).toBe("Workday");
  });

  it("returns Lever adapter for jobs.lever.co", () => {
    const adapter = getAdapter("jobs.lever.co");
    expect(adapter).not.toBeNull();
    expect(adapter.name).toBe("Lever");
  });

  it("returns null for an unknown ATS hostname", () => {
    expect(getAdapter("unknown-ats.com")).toBeNull();
    // Note: apply.icims.com now matches the iCIMS adapter added in Sprint 16.
    expect(getAdapter("localhost")).toBeNull();
  });
});

// ── Adapter shape ─────────────────────────────────────────────────────────────

describe("Adapter shape — required fields", () => {
  const TEST_CASES = [
    ["myworkday.com",        "Workday"],
    ["app.greenhouse.io",    "Greenhouse"],
    ["jobs.lever.co",        "Lever"]
  ];

  for (const [hostname, expectedName] of TEST_CASES) {
    it(`${expectedName} adapter has all required fields`, () => {
      const adapter = getAdapter(hostname);
      expect(adapter).not.toBeNull();
      expect(typeof adapter.name).toBe("string");
      expect(typeof adapter.matches).toBe("function");

      // All three override slots must be present (null or a function).
      expect("scanFields" in adapter).toBe(true);
      expect("fillField"  in adapter).toBe(true);
      expect("afterFill"  in adapter).toBe(true);

      // At least one override must be non-null.
      const hasOverride = [adapter.scanFields, adapter.fillField, adapter.afterFill]
        .some((fn) => fn !== null && fn !== undefined);
      expect(hasOverride).toBe(true);
    });
  }
});

// ── Workday adapter ───────────────────────────────────────────────────────────

describe("Workday adapter — fillField", () => {
  let el;

  beforeEach(() => {
    el = document.createElement("input");
    el.type = "text";
    document.body.appendChild(el);
  });

  afterEach(() => {
    document.body.removeChild(el);
  });

  it("uses Object.getOwnPropertyDescriptor to get the native value setter", () => {
    const adapter = getAdapter("myworkday.com");
    const spy = vi.spyOn(Object, "getOwnPropertyDescriptor");

    adapter.fillField(el, "Jane");

    // Should have been called to retrieve the 'value' descriptor on the
    // input's prototype chain.
    const relevantCall = spy.mock.calls.find(
      ([proto, prop]) =>
        prop === "value" &&
        (proto === HTMLInputElement.prototype ||
          proto === HTMLTextAreaElement.prototype)
    );
    expect(relevantCall).toBeDefined();
    expect(el.value).toBe("Jane");

    spy.mockRestore();
  });

  it("dispatches input and change events after filling", () => {
    const adapter = getAdapter("myworkday.com");
    const inputFired  = [];
    const changeFired = [];
    el.addEventListener("input",  () => inputFired.push(1));
    el.addEventListener("change", () => changeFired.push(1));

    adapter.fillField(el, "hello");
    expect(inputFired).toHaveLength(1);
    expect(changeFired).toHaveLength(1);
  });

  it("returns false for file input", () => {
    const adapter = getAdapter("myworkday.com");
    const file = document.createElement("input");
    file.type = "file";
    expect(adapter.fillField(file, "anything")).toBe(false);
  });

  it("returns false for hidden input", () => {
    const adapter = getAdapter("myworkday.com");
    const hidden = document.createElement("input");
    hidden.type = "hidden";
    expect(adapter.fillField(hidden, "secret")).toBe(false);
  });
});

// ── Lever adapter ─────────────────────────────────────────────────────────────

describe("Lever adapter — afterFill", () => {
  let btn;

  beforeEach(() => {
    btn = document.createElement("button");
    btn.className = "application-btn";
    btn.click = vi.fn();
    document.body.appendChild(btn);
  });

  afterEach(() => {
    if (btn.parentNode) document.body.removeChild(btn);
  });

  it("does NOT click submit when autoAdvance is false", () => {
    const adapter = getAdapter("jobs.lever.co");
    adapter.afterFill({ autoAdvance: false });
    expect(btn.click).not.toHaveBeenCalled();
  });

  it("does NOT click submit when settings is undefined", () => {
    const adapter = getAdapter("jobs.lever.co");
    adapter.afterFill(undefined);
    expect(btn.click).not.toHaveBeenCalled();
  });

  it("clicks .application-btn when autoAdvance is true", () => {
    const adapter = getAdapter("jobs.lever.co");
    adapter.afterFill({ autoAdvance: true });
    expect(btn.click).toHaveBeenCalledOnce();
  });

  it("clicks [data-qa=btn-submit] when autoAdvance is true", () => {
    document.body.removeChild(btn); // remove .application-btn
    const submitBtn = document.createElement("button");
    submitBtn.setAttribute("data-qa", "btn-submit");
    submitBtn.click = vi.fn();
    document.body.appendChild(submitBtn);

    const adapter = getAdapter("jobs.lever.co");
    adapter.afterFill({ autoAdvance: true });
    expect(submitBtn.click).toHaveBeenCalledOnce();

    document.body.removeChild(submitBtn);
  });
});

// ── Greenhouse adapter ────────────────────────────────────────────────────────

describe("Greenhouse adapter", () => {
  it("has null fillField (uses generic)", () => {
    const adapter = getAdapter("app.greenhouse.io");
    expect(adapter.fillField).toBeNull();
  });

  it("has null afterFill", () => {
    const adapter = getAdapter("app.greenhouse.io");
    expect(adapter.afterFill).toBeNull();
  });

  it("has a scanFields function", () => {
    const adapter = getAdapter("app.greenhouse.io");
    expect(typeof adapter.scanFields).toBe("function");
  });
});
