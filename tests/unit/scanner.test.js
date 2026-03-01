/**
 * scanner.test.js — Tests for shadow DOM traversal in src/shared/scanner.js.
 *
 * jsdom 28+ supports attachShadow. Elements inside shadow roots have
 * getBoundingClientRect returning all-zero by default, so we mock it
 * to make isVisible() accept the element.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { scanFields, scanGroups } from "../../src/shared/scanner.js";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeVisible(el) {
  el.getBoundingClientRect = () => ({
    width: 200, height: 32, top: 100, left: 0, right: 200, bottom: 132
  });
  return el;
}

function makeInput(attrs = {}) {
  const el = document.createElement("input");
  el.type = attrs.type || "text";
  if (attrs.name)  el.name  = attrs.name;
  if (attrs.id)    el.id    = attrs.id;
  return makeVisible(el);
}

// ── Shadow DOM traversal ──────────────────────────────────────────────────────

describe("scanFields — shadow DOM traversal", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("finds fields inside a shadow root", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);

    const shadow = host.attachShadow({ mode: "open" });
    const input = makeInput({ name: "shadowFirstName", type: "text" });
    shadow.appendChild(input);

    const fields = scanFields(document);
    expect(fields.some((f) => f.name === "shadowFirstName")).toBe(true);
  });

  it("finds fields in nested shadow roots (shadow inside shadow)", () => {
    const host1 = document.createElement("div");
    document.body.appendChild(host1);

    const shadow1 = host1.attachShadow({ mode: "open" });

    const host2 = document.createElement("div");
    shadow1.appendChild(host2);

    const shadow2 = host2.attachShadow({ mode: "open" });
    const input = makeInput({ name: "deepNestedEmail", type: "email" });
    shadow2.appendChild(input);

    const fields = scanFields(document);
    expect(fields.some((f) => f.name === "deepNestedEmail")).toBe(true);
  });

  it("still finds regular DOM fields after shadow DOM changes", () => {
    // Regular (non-shadow) field
    const regular = makeInput({ name: "regularPhone" });
    document.body.appendChild(regular);

    // Shadow DOM field
    const host = document.createElement("div");
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: "open" });
    const shadowInput = makeInput({ name: "shadowCity" });
    shadow.appendChild(shadowInput);

    const fields = scanFields(document);
    const names = fields.map((f) => f.name);

    expect(names).toContain("regularPhone");
    expect(names).toContain("shadowCity");
  });

  it("does not find fields inside closed shadow roots", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);

    // mode: "closed" — host.shadowRoot is null, inaccessible to traversal
    const shadow = host.attachShadow({ mode: "closed" });
    const input = makeInput({ name: "closedShadowField" });
    shadow.appendChild(input);

    const fields = scanFields(document);
    // The field is in a closed shadow root — we cannot traverse it.
    expect(fields.some((f) => f.name === "closedShadowField")).toBe(false);
  });

  it("finds multiple fields inside the same shadow root", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);

    const shadow = host.attachShadow({ mode: "open" });
    shadow.appendChild(makeInput({ name: "wdFirstName" }));
    shadow.appendChild(makeInput({ name: "wdLastName" }));
    shadow.appendChild(makeInput({ name: "wdEmail", type: "email" }));

    const fields = scanFields(document);
    const names = fields.map((f) => f.name);

    expect(names).toContain("wdFirstName");
    expect(names).toContain("wdLastName");
    expect(names).toContain("wdEmail");
  });

  it("field descriptors from shadow DOM have correct tag and type properties", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);

    const shadow = host.attachShadow({ mode: "open" });
    const input = makeInput({ name: "sdEmail", type: "email" });
    shadow.appendChild(input);

    const fields = scanFields(document);
    const found = fields.find((f) => f.name === "sdEmail");

    expect(found).toBeDefined();
    expect(found.tag).toBe("input");
    expect(found.type).toBe("email");
  });
});

// ── Regular DOM fields unchanged ──────────────────────────────────────────────

describe("scanFields — regular DOM still works after shadow DOM refactor", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("finds a plain input in document.body", () => {
    document.body.appendChild(makeInput({ name: "plainName" }));
    const fields = scanFields(document);
    expect(fields.some((f) => f.name === "plainName")).toBe(true);
  });

  it("finds a select element", () => {
    const sel = document.createElement("select");
    sel.name = "country";
    makeVisible(sel);
    const opt = document.createElement("option");
    opt.value = "US";
    opt.textContent = "United States";
    sel.appendChild(opt);
    document.body.appendChild(sel);

    const fields = scanFields(document);
    expect(fields.some((f) => f.name === "country" && f.tag === "select")).toBe(true);
  });

  it("skips disabled inputs", () => {
    const el = makeInput({ name: "disabledField" });
    el.disabled = true;
    document.body.appendChild(el);
    const fields = scanFields(document);
    expect(fields.some((f) => f.name === "disabledField")).toBe(false);
  });

  it("finds semantic textbox and contenteditable candidates", () => {
    const roleTextbox = document.createElement("div");
    roleTextbox.setAttribute("role", "textbox");
    roleTextbox.setAttribute("aria-label", "Professional Summary");
    makeVisible(roleTextbox);

    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    editable.setAttribute("aria-label", "Cover Letter");
    makeVisible(editable);

    document.body.appendChild(roleTextbox);
    document.body.appendChild(editable);

    const fields = scanFields(document);
    expect(fields.some((f) => f.ariaLabel === "Professional Summary")).toBe(true);
    expect(fields.some((f) => f.ariaLabel === "Cover Letter")).toBe(true);
  });

  it("includes zero-rect native inputs when not hidden", () => {
    const el = document.createElement("input");
    el.type = "text";
    el.name = "zeroRectAllowed";
    document.body.appendChild(el);

    const fields = scanFields(document);
    expect(fields.some((f) => f.name === "zeroRectAllowed")).toBe(true);
  });

  it("includes file input fields for blocked/manual handling", () => {
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.name = "resumeUpload";
    makeVisible(fileInput);
    document.body.appendChild(fileInput);

    const fields = scanFields(document);
    expect(fields.some((f) => f.name === "resumeUpload")).toBe(true);
  });
});

// ── scanGroups ─────────────────────────────────────────────────────────────────

describe("scanGroups — radio groups", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("detects a radio group by shared name attribute", () => {
    const fs = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = "Are you authorized to work?";
    fs.appendChild(legend);

    for (const v of ["Yes", "No"]) {
      const r = document.createElement("input");
      r.type = "radio";
      r.name = "workAuth";
      r.value = v;
      makeVisible(r);
      const label = document.createElement("label");
      label.textContent = v;
      label.appendChild(r);
      fs.appendChild(label);
    }
    document.body.appendChild(fs);

    const groups = scanGroups(document);
    expect(groups.length).toBeGreaterThanOrEqual(1);
    const rg = groups.find((g) => g.type === "radio-group" && g.name === "workAuth");
    expect(rg).toBeDefined();
    expect(rg.elements.length).toBe(2);
    expect(rg.question).toMatch(/authorized/i);
  });

  it("extracts option labels from wrapping labels", () => {
    for (const v of ["Yes", "No", "Maybe"]) {
      const label = document.createElement("label");
      const r = document.createElement("input");
      r.type = "radio";
      r.name = "travel";
      r.value = v;
      makeVisible(r);
      label.appendChild(r);
      label.append(v);
      document.body.appendChild(label);
    }

    const groups = scanGroups(document);
    const rg = groups.find((g) => g.name === "travel");
    expect(rg).toBeDefined();
    expect(rg.options).toContain("Yes");
    expect(rg.options).toContain("No");
    expect(rg.options).toContain("Maybe");
  });
});

describe("scanGroups — checkbox groups", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("detects a checkbox group inside a fieldset", () => {
    const fs = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = "Select your skills";
    fs.appendChild(legend);

    for (const v of ["JavaScript", "Python", "Go"]) {
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.name = "skills";
      cb.value = v;
      makeVisible(cb);
      fs.appendChild(cb);
    }
    document.body.appendChild(fs);

    const groups = scanGroups(document);
    const cg = groups.find((g) => g.type === "checkbox-group");
    expect(cg).toBeDefined();
    expect(cg.elements.length).toBe(3);
    expect(cg.question).toMatch(/skills/i);
  });

  it("groups checkboxes sharing a direct parent when no fieldset", () => {
    const div = document.createElement("div");
    for (const v of ["Option A", "Option B"]) {
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.value = v;
      makeVisible(cb);
      div.appendChild(cb);
    }
    document.body.appendChild(div);

    const groups = scanGroups(document);
    const cg = groups.find((g) => g.type === "checkbox-group");
    expect(cg).toBeDefined();
    expect(cg.elements.length).toBe(2);
  });
});

describe("scanFields - file upload inference", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("marks file inputs and infers resumeFile key", () => {
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.id = "resumeUpload";
    makeVisible(fileInput);

    const label = document.createElement("label");
    label.setAttribute("for", "resumeUpload");
    label.textContent = "Upload Resume";

    document.body.appendChild(label);
    document.body.appendChild(fileInput);

    const fields = scanFields(document);
    const found = fields.find((f) => f.id === "resumeUpload");
    expect(found).toBeDefined();
    expect(found.isFileUpload).toBe(true);
    expect(found.key).toBe("resumeFile");
  });
});
