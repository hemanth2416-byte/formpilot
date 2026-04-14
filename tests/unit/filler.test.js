/**
 * filler.test.js
 *
 * Tests for src/content-src/filler.js.
 *
 * jsdom provides the DOM environment. getBoundingClientRect returns
 * { width: 0, height: 0 } by default in jsdom, which would make
 * scanner.js's isVisible() return false for every element (nothing scanned).
 * We therefore mock getBoundingClientRect on each test element to return
 * a non-zero rect, making the element "visible" to the scanner.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { runFill, fillField, clearFills, normalizeField } from "../../src/content-src/filler.js";

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Creates a visible input element and appends it to document.body.
 * Mocks getBoundingClientRect so scanner.js considers it visible.
 */
function makeInput(attrs = {}) {
  const el = document.createElement("input");
  el.type = attrs.type || "text";
  if (attrs.name) el.name = attrs.name;
  if (attrs.id) el.id = attrs.id;
  if (attrs.placeholder) el.placeholder = attrs.placeholder;
  if (attrs.autocomplete) el.setAttribute("autocomplete", attrs.autocomplete);
  el.getBoundingClientRect = () => ({
    width: 200, height: 32, top: 100, left: 0, right: 200, bottom: 132
  });
  document.body.appendChild(el);
  if (attrs.id) {
    // add a visible label so the scanner can resolve it
    const label = document.createElement("label");
    label.setAttribute("for", attrs.id);
    label.textContent = attrs.labelText || attrs.id;
    document.body.appendChild(label);
  }
  return el;
}

/**
 * Creates a visible select element and appends it to document.body.
 */
function makeSelect(id, options = []) {
  const el = document.createElement("select");
  el.id = id;
  for (const { value, text } of options) {
    const opt = document.createElement("option");
    opt.value = value;
    opt.text = text;
    el.appendChild(opt);
  }
  el.getBoundingClientRect = () => ({
    width: 200, height: 32, top: 200, left: 0, right: 200, bottom: 232
  });
  document.body.appendChild(el);
  const label = document.createElement("label");
  label.setAttribute("for", id);
  label.textContent = id;
  document.body.appendChild(label);
  return el;
}

const PROFILE = {
  fields: {
    firstName: "Jane",
    lastName: "Smith",
    email: "jane@example.org",
    phone: "5550001111"
  }
};

const SETTINGS = { autoFillEEO: false, consentEnabled: false };

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(() => {
  document.body.innerHTML = "";
});

// ── fillField — unit tests ────────────────────────────────────────────────────

describe("fillField — element type handling", () => {
  it("fills a text input and returns true", () => {
    const el = document.createElement("input");
    el.type = "text";
    const ok = fillField(el, "Jane");
    expect(ok).toBe(true);
    expect(el.value).toBe("Jane");
  });

  it("dispatches input and change events after filling", () => {
    const el = document.createElement("input");
    el.type = "text";
    const inputFired = [];
    const changeFired = [];
    el.addEventListener("input", () => inputFired.push(1));
    el.addEventListener("change", () => changeFired.push(1));
    fillField(el, "hello");
    expect(inputFired).toHaveLength(1);
    expect(changeFired).toHaveLength(1);
  });

  it("fills a textarea", () => {
    const el = document.createElement("textarea");
    const ok = fillField(el, "cover letter text");
    expect(ok).toBe(true);
    expect(el.value).toBe("cover letter text");
  });

  it("normalizes phone numbers for tel inputs", () => {
    const el = document.createElement("input");
    el.type = "tel";
    const ok = fillField(el, "(415) 555-1234");
    expect(ok).toBe(true);
    expect(el.value).toBe("4155551234");
  });

  it("fills a select by option value", () => {
    const el = document.createElement("select");
    ["opt1", "opt2", "opt3"].forEach((v) => {
      const o = document.createElement("option");
      o.value = v;
      o.text = v.toUpperCase();
      el.appendChild(o);
    });
    const ok = fillField(el, "opt2");
    expect(ok).toBe(true);
    expect(el.value).toBe("opt2");
  });

  it("fills a select by case-insensitive label text", () => {
    const el = document.createElement("select");
    const o = document.createElement("option");
    o.value = "us";
    o.text = "United States";
    el.appendChild(o);
    const ok = fillField(el, "United States");
    expect(ok).toBe(true);
    expect(el.value).toBe("us");
  });

  it("returns false for select when no option matches", () => {
    const el = document.createElement("select");
    const o = document.createElement("option");
    o.value = "a";
    o.text = "Alpha";
    el.appendChild(o);
    expect(fillField(el, "Nonexistent")).toBe(false);
  });

  it("fills a checkbox (sets checked)", () => {
    const el = document.createElement("input");
    el.type = "checkbox";
    fillField(el, true);
    expect(el.checked).toBe(true);
  });

  it("does NOT fill input[type=file]", () => {
    const el = document.createElement("input");
    el.type = "file";
    const ok = fillField(el, "anything");
    expect(ok).toBe(false);
  });

  it("does NOT fill input[type=hidden]", () => {
    const el = document.createElement("input");
    el.type = "hidden";
    el.value = "original";
    const ok = fillField(el, "new");
    expect(ok).toBe(false);
    expect(el.value).toBe("original");
  });
});

// ── clearFills ────────────────────────────────────────────────────────────────

describe("clearFills", () => {
  it("clears all data-formpilot-filled elements and returns count", () => {
    const el1 = document.createElement("input");
    el1.value = "Jane";
    el1.setAttribute("data-formpilot-filled", "firstName");
    document.body.appendChild(el1);

    const el2 = document.createElement("input");
    el2.value = "Smith";
    el2.setAttribute("data-formpilot-filled", "lastName");
    document.body.appendChild(el2);

    const count = clearFills(document);
    expect(count).toBe(2);
    expect(el1.value).toBe("");
    expect(el2.value).toBe("");
    expect(el1.hasAttribute("data-formpilot-filled")).toBe(false);
    expect(el2.hasAttribute("data-formpilot-filled")).toBe(false);
  });

  it("returns 0 when no filled elements exist", () => {
    expect(clearFills(document)).toBe(0);
  });
});

// ── runFill — integration tests ───────────────────────────────────────────────



describe("normalizeField", () => {
  it("handles legacy field.element descriptor", () => {
    const mockEl = {
      tagName: "INPUT",
      type: "text",
      value: "",
      dispatchEvent: vi.fn()
    };

    const legacyField = {
      element: mockEl,
      key: "firstName",
      label: "First Name",
      type: "text"
    };

    const normalized = normalizeField(legacyField);
    expect(normalized).toBeTruthy();
    expect(normalized.el).toBe(mockEl);
    expect(normalized.element).toBeUndefined();
  });
});
describe("runFill — integration with scanFields", () => {
  it("fills an email field via autocomplete attribute", async () => {
    const el = makeInput({ type: "email", autocomplete: "email", id: "email-field", labelText: "Email" });
    const result = await runFill(PROFILE, SETTINGS);
    expect(result.filled.length).toBeGreaterThanOrEqual(1);
    expect(el.value).toBe("jane@example.org");
  });

  it("sets data-formpilot-filled attribute on filled elements", async () => {
    makeInput({ type: "email", autocomplete: "email", id: "email-addr", labelText: "Email" });
    await runFill(PROFILE, SETTINGS);
    const filled = document.querySelectorAll("[data-formpilot-filled]");
    expect(filled.length).toBeGreaterThanOrEqual(1);
  });

  it("blocks sensitive fields — password input", async () => {
    makeInput({ type: "password", id: "pwd", labelText: "Password" });
    const result = await runFill(PROFILE, SETTINGS);
    const passwordBlock = result.blocked.find((b) => b.reason === "password field");
    expect(passwordBlock).toBeDefined();
    // password element must NOT be filled
    const pwdEl = document.querySelector("#pwd");
    expect(pwdEl.value).toBe("");
    expect(pwdEl.hasAttribute("data-formpilot-filled")).toBe(false);
  });

  it("blocks sensitive fields — file upload", async () => {
    makeInput({ type: "file", id: "upload", labelText: "Upload resume" });
    // file inputs are blocked by isSensitiveField (type=file)
    const result = await runFill(PROFILE, SETTINGS);
    const fileBlock = result.blocked.find((b) => b.reason === "file upload");
    expect(fileBlock).toBeDefined();
  });

  it("does not fill input[type=file] even if not blocked by sensitivity check", () => {
    const el = document.createElement("input");
    el.type = "file";
    expect(fillField(el, "resume.pdf")).toBe(false);
    expect(el.value).toBe("");
  });

  it("skips fields with no profile value", async () => {
    // Use a field the resolver recognises ("city") but that PROFILE doesn't supply,
    // so the skip reason is "no profile value" rather than "no key match".
    makeInput({
      name: "city",
      id: "city-field",
      labelText: "City",
      placeholder: "city"
    });
    // PROFILE has no city → resolver matches key="city" but profile has no value
    const result = await runFill(PROFILE, SETTINGS);
    const skipped = result.skipped.some((s) => s.reason === "no profile value");
    expect(skipped).toBe(true);
  });

  it("fills city and state fields from locationCity/locationState aliases", async () => {
    makeInput({
      name: "city",
      id: "city-field-alias",
      labelText: "City",
      placeholder: "city"
    });
    makeInput({
      name: "state",
      id: "state-field-alias",
      labelText: "State",
      placeholder: "state"
    });

    const aliasProfile = {
      fields: {
        locationCity: "San Jose",
        locationState: "CA"
      }
    };

    const result = await runFill(aliasProfile, SETTINGS);

    expect(document.querySelector("#city-field-alias").value).toBe("San Jose");
    expect(document.querySelector("#state-field-alias").value).toBe("CA");
    expect(result.skipped.some((s) => s.key === "city")).toBe(false);
    expect(result.skipped.some((s) => s.key === "state")).toBe(false);
  });

  it("returns { filled, skipped, blocked } structure", async () => {
    const result = await runFill(PROFILE, SETTINGS);
    expect(result).toHaveProperty("filled");
    expect(result).toHaveProperty("skipped");
    expect(result).toHaveProperty("blocked");
    expect(result).toHaveProperty("encouragement");
    expect(Array.isArray(result.filled)).toBe(true);
    expect(Array.isArray(result.skipped)).toBe(true);
    expect(Array.isArray(result.blocked)).toBe(true);
  });

  it("handles profile with nested fields object", async () => {
    // The blob and new filler both unwrap profile.fields automatically
    const nestedProfile = { id: "x", name: "Jane", fields: { email: "jane@example.org" } };
    makeInput({ type: "email", autocomplete: "email", id: "em", labelText: "Email" });
    const result = await runFill(nestedProfile, SETTINGS);
    expect(result.filled.length).toBeGreaterThanOrEqual(1);
    const el = document.querySelector("#em");
    expect(el.value).toBe("jane@example.org");
  });

  it("handles flat profile object (no .fields wrapper)", async () => {
    const flatProfile = { email: "flat@example.org" };
    makeInput({ type: "email", autocomplete: "email", id: "em2", labelText: "Email" });
    const result = await runFill(flatProfile, SETTINGS);
    expect(result.filled.length).toBeGreaterThanOrEqual(1);
    const el = document.querySelector("#em2");
    expect(el.value).toBe("flat@example.org");
  });
});

// ── Learning engine integration ───────────────────────────────────────────────


describe("runFill — learned overrides checked before matcher", () => {
  it("uses a learned override instead of the resolver when one exists", async () => {
    // Simulate GET_OVERRIDES returning a learned mapping for an email field.
    // The field has autocomplete="email" so the resolver would map it to
    // "email". The learned override maps it to a custom key "workEmail" with
    // a custom value to verify the override path is taken.
    const emailEl = makeInput({
      type: "email",
      autocomplete: "email",
      id: "we",
      labelText: "Work Email"
    });

    // Compute the same signature that filler.js will compute for this field.
    // fieldSig uses labelText|name|id joined by "|" (lower-cased).
    const sigStr = [emailEl.labels?.[0]?.textContent || "Work Email", "", "we"]
      .filter(Boolean)
      .join("|")
      .toLowerCase()
      .trim();
    let hash = 5381;
    for (let i = 0; i < sigStr.length; i++) {
      hash = ((hash << 5) + hash + sigStr.charCodeAt(i)) | 0;
    }
    const sig = String(Math.abs(hash));

    // Mock GET_OVERRIDES to return this learned override
    chrome.runtime.sendMessage.mockImplementation(async (msg) => {
      if (msg?.action === "GET_OVERRIDES") {
        return {
          ok: true,
          overrides: [{
            hostname: "localhost",
            fieldSignature: sig,
            profileKey: "workEmail",
            confirmedValue: "override@company.com",
            useCount: 3,
            promoted: true
          }]
        };
      }
      return { ok: false };
    });

    const result = await runFill(PROFILE, SETTINGS);

    const learnedEntry = result.filled.find((f) => f.tier === "learned");
    expect(learnedEntry).toBeDefined();
    expect(emailEl.value).toBe("override@company.com");
  });
});


describe("runFill — user correction triggers SAVE_OVERRIDE", () => {
  it("sends SAVE_OVERRIDE to background when user changes a filled value", async () => {
    // No overrides — normal fill path
    chrome.runtime.sendMessage.mockImplementation(async (msg) => {
      if (msg?.action === "GET_OVERRIDES") return { ok: true, overrides: [] };
      if (msg?.action === "SAVE_OVERRIDE") return { ok: true };
      return { ok: false };
    });

    const el = makeInput({
      type: "email",
      autocomplete: "email",
      id: "corr-email",
      labelText: "Email"
    });

    await runFill(PROFILE, SETTINGS);

    // Simulate user correcting the filled value
    el.value = "corrected@example.org";
    el.dispatchEvent(new Event("change", { bubbles: true }));

    // Allow microtasks to flush
    await new Promise((r) => setTimeout(r, 0));

    const saveCall = chrome.runtime.sendMessage.mock.calls.find(
      (args) => args[0]?.action === "SAVE_OVERRIDE"
    );
    expect(saveCall).toBeDefined();
    expect(saveCall[0].payload.value).toBe("corrected@example.org");
    expect(saveCall[0].payload.profileKey).toBe("email");
  });

  it("does NOT send SAVE_OVERRIDE when the value is unchanged", async () => {
    chrome.runtime.sendMessage.mockImplementation(async (msg) => {
      if (msg?.action === "GET_OVERRIDES") return { ok: true, overrides: [] };
      return { ok: false };
    });

    const el = makeInput({
      type: "email",
      autocomplete: "email",
      id: "corr-email2",
      labelText: "Email"
    });

    await runFill(PROFILE, SETTINGS);

    // Fire change event but keep the value the same
    el.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));

    const saveCall = chrome.runtime.sendMessage.mock.calls.find(
      (args) => args[0]?.action === "SAVE_OVERRIDE"
    );
    expect(saveCall).toBeUndefined();
  });
});

// ── Sprint 8: confidence highlights ──────────────────────────────────────────


describe("runFill — confidence highlight", () => {
  it("adds data-formpilot-confidence attribute on filled elements", async () => {
    chrome.runtime.sendMessage.mockImplementation(async (msg) => {
      if (msg?.action === "GET_OVERRIDES") return { ok: true, overrides: [] };
      return { ok: false };
    });

    makeInput({ type: "email", autocomplete: "email", id: "conf-email", labelText: "Email" });
    await runFill(PROFILE, SETTINGS);

    const filled = document.querySelector("[data-formpilot-confidence]");
    expect(filled).not.toBeNull();
    const conf = parseFloat(filled.getAttribute("data-formpilot-confidence"));
    expect(conf).toBeGreaterThan(0);
    expect(conf).toBeLessThanOrEqual(1);
  });
});

// ── Sprint 8: radio group fill ────────────────────────────────────────────────


describe("runFill — radio group fill via questionPatterns", () => {
  function makeRadioGroup(name, options, legendText) {
    const fs = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = legendText;
    fs.appendChild(legend);
    const els = [];
    for (const v of options) {
      const label = document.createElement("label");
      const r = document.createElement("input");
      r.type = "radio";
      r.name = name;
      r.value = v;
      r.getBoundingClientRect = () => ({ width: 50, height: 20, top: 100, left: 0, right: 50, bottom: 120 });
      label.appendChild(r);
      label.append(v);
      fs.appendChild(label);
      els.push(r);
    }
    document.body.appendChild(fs);
    return els;
  }

  it("clicks the Yes radio for a workAuthUS yesno question", async () => {
    chrome.runtime.sendMessage.mockImplementation(async (msg) => {
      if (msg?.action === "GET_OVERRIDES") return { ok: true, overrides: [] };
      return { ok: false };
    });

    const profile = { fields: { workAuthUS: "yes" } };
    const [yesEl] = makeRadioGroup(
      "workAuth",
      ["Yes", "No"],
      "Are you legally authorized to work in the US?"
    );

    const result = await runFill(profile, SETTINGS);

    // Either the radio was clicked (checked) or the group was recorded in filled
    const groupFilled = result.filled.find((f) => f.tier === "group" && f.key === "workAuthUS");
    expect(groupFilled).toBeDefined();
    expect(yesEl.checked).toBe(true);
  });

  it("skips a radio group when no matching profile value exists", async () => {
    chrome.runtime.sendMessage.mockImplementation(async (msg) => {
      if (msg?.action === "GET_OVERRIDES") return { ok: true, overrides: [] };
      return { ok: false };
    });

    // Profile has no workAuthUS field
    makeRadioGroup("waSkip", ["Yes", "No"], "Are you legally authorized to work?");
    const result = await runFill({ fields: {} }, SETTINGS);

    const groupFilled = result.filled.find((f) => f.tier === "group");
    expect(groupFilled).toBeUndefined();
  });

  it("skips a radio group whose question matches no pattern", async () => {
    chrome.runtime.sendMessage.mockImplementation(async (msg) => {
      if (msg?.action === "GET_OVERRIDES") return { ok: true, overrides: [] };
      return { ok: false };
    });

    makeRadioGroup("misc", ["Red", "Blue"], "What is your favourite colour?");
    const result = await runFill(PROFILE, SETTINGS);

    const groupFilled = result.filled.find((f) => f.tier === "group");
    expect(groupFilled).toBeUndefined();
  });
});

// ── AI fill phase ─────────────────────────────────────────────────────────────


describe("runFill — AI phase", () => {
  const AI_SETTINGS = { aiProvider: "claude", apiKey: "sk-test" };

  beforeEach(() => { document.body.innerHTML = ""; });

  it("fills a skipped field when AI returns high-confidence answer", async () => {
    chrome.runtime.sendMessage.mockImplementation(async (msg) => {
      if (msg?.action === "GET_OVERRIDES") return { ok: true, overrides: [] };
      if (msg?.action === "AI_COMPLETE")   return { ok: true, result: { answer: "5", confidence: 0.8, reasoning: "test" } };
      return { ok: false };
    });

    const el = makeInput({ id: "yearsExpAI", labelText: "Years of experience" });
    const result = await runFill({ fields: {} }, AI_SETTINGS);

    const aiFilled = result.filled.find((f) => f.tier === "ai");
    expect(aiFilled).toBeDefined();
    expect(el.value).toBe("5");
  });

  it("auto-fills a textarea with blue highlight and review note (Phase 5)", async () => {
    chrome.runtime.sendMessage.mockImplementation(async (msg) => {
      if (msg?.action === "GET_OVERRIDES") return { ok: true, overrides: [] };
      if (msg?.action === "AI_COMPLETE")   return { ok: true, result: { answer: "I am passionate about this role.", confidence: 0.85, reasoning: "test" } };
      return { ok: false };
    });

    const ta = document.createElement("textarea");
    ta.id = "coverLetterTA";
    ta.getBoundingClientRect = () => ({ width: 300, height: 100, top: 50, left: 0, right: 300, bottom: 150 });
    const lbl = document.createElement("label");
    lbl.setAttribute("for", "coverLetterTA");
    lbl.textContent = "Cover letter";
    document.body.appendChild(lbl);
    document.body.appendChild(ta);

    const result = await runFill({ fields: {} }, AI_SETTINGS);

    // Textarea IS now auto-filled (Phase 5 behavior)
    expect(ta.value).toBe("I am passionate about this role.");
    // Should appear in filled results with tier "ai-text"
    const aiTextFilled = result.filled.find((f) => f.tier === "ai-text");
    expect(aiTextFilled).toBeDefined();
    // Blue outline applied
    expect(ta.style.outline).toContain("#3b82f6");
  });

  it("skips AI fill when confidence is below 0.5", async () => {
    chrome.runtime.sendMessage.mockImplementation(async (msg) => {
      if (msg?.action === "GET_OVERRIDES") return { ok: true, overrides: [] };
      if (msg?.action === "AI_COMPLETE")   return { ok: true, result: { answer: "maybe", confidence: 0.3, reasoning: "unclear" } };
      return { ok: false };
    });

    const el = makeInput({ id: "uncertainField", labelText: "Certifications" });
    await runFill({ fields: {} }, AI_SETTINGS);

    expect(el.value).toBe("");
  });

  it("does nothing when aiProvider is 'none'", async () => {
    const sendSpy = chrome.runtime.sendMessage.mockImplementation(async (msg) => {
      if (msg?.action === "GET_OVERRIDES") return { ok: true, overrides: [] };
      return { ok: false };
    });

    makeInput({ id: "noAIField", labelText: "Some unusual question" });
    await runFill({ fields: {} }, { aiProvider: "none" });

    const aiCalls = sendSpy.mock.calls.filter((c) => c[0]?.action === "AI_COMPLETE");
    expect(aiCalls).toHaveLength(0);
  });
});



describe("runFill - resume upload", () => {
  beforeEach(() => { document.body.innerHTML = ""; });

  it("uploads resume into input[type=file] when background has resume payload", async () => {
    makeInput({ type: "file", id: "resume-file", labelText: "Upload resume" });

    chrome.runtime.sendMessage.mockImplementation(async (msg) => {
      if (msg?.action === "GET_OVERRIDES") return { ok: true, overrides: [] };
      if (msg?.action === "GET_RESUME_FILE") {
        return {
          ok: true,
          resumeFileName: "resume.txt",
          resumeFileType: "text/plain",
          resumeFileData: "data:text/plain;base64,SGVsbG8="
        };
      }
      return { ok: false };
    });

    const result = await runFill(
      { fields: { resumeFileName: "resume.txt", resumeUploadedAt: "2026-03-01T00:00:00.000Z" } },
      SETTINGS
    );
    expect(result.fileUploadedCount).toBeGreaterThanOrEqual(1);

    const fileEl = document.querySelector("#resume-file");
    expect(fileEl.hasAttribute("data-formpilot-filled")).toBe(true);
    expect(fileEl.files).toBeDefined();
    expect(fileEl.files.length).toBeGreaterThan(0);
  });
});
