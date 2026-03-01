/**
 * ashby.js — FormPilot ATS adapter for Ashby (ashbyhq.com).
 *
 * Ashby is a modern React-based ATS. Fields are identified by placeholder
 * text and label text. The native prototype value setter is required (same
 * approach as Workday / Indeed).
 */

import { scanFields as genericScanFields } from "../shared/scanner.js";

/**
 * placeholder text (lower-cased) → profile key mappings.
 */
const PLACEHOLDER_MAP = {
  "first name":               "firstName",
  "last name":                "lastName",
  "email":                    "email",
  "phone":                    "phone",
  "linkedin profile url":     "linkedin",
  "website / portfolio":      "website",
  "website/portfolio":        "website",
};

/**
 * label text (lower-cased) → profile key mappings.
 */
const LABEL_MAP = {
  "current company":  "currentCompany",
  "current title":    "currentTitle",
};

/**
 * Scans fields using the generic scanner then enriches them with pre-resolved
 * keys from placeholder and label text.
 *
 * @param {Document} root
 * @returns {Array<object>}
 */
function ashbyScanFields(root) {
  const fields = genericScanFields(root);
  return fields.map((field) => {
    const placeholder = (field.el.getAttribute("placeholder") || "").toLowerCase().trim();
    if (placeholder && PLACEHOLDER_MAP[placeholder]) {
      return { ...field, resolvedKey: PLACEHOLDER_MAP[placeholder] };
    }

    const labelText = (field.labelText || "").toLowerCase().trim();
    if (labelText && LABEL_MAP[labelText]) {
      return { ...field, resolvedKey: LABEL_MAP[labelText] };
    }

    return field;
  });
}

/**
 * React native setter fill — same technique as Workday/Indeed/LinkedIn.
 *
 * @param {HTMLElement} el
 * @param {*} value
 * @returns {boolean}
 */
function ashbyFillField(el, value) {
  const tag  = (el.tagName || "").toLowerCase();
  const type = (el.getAttribute("type") || "").toLowerCase();

  if (type === "file" || type === "hidden") return false;

  if (tag === "select") {
    const str  = String(value).toLowerCase();
    const opts = Array.from(el.options);
    const match =
      opts.find((o) => o.value === String(value)) ||
      opts.find((o) => (o.text || o.label || "").toLowerCase() === str);
    if (!match) return false;
    el.value = match.value;
  } else if (type === "checkbox" || type === "radio") {
    el.checked = Boolean(value);
  } else {
    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype, "value"
    ).set;
    nativeInputValueSetter.call(el, String(value));
  }

  el.dispatchEvent(new Event("input",  { bubbles: true, composed: true }));
  el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  return true;
}

export const ashbyAdapter = {
  name:       "Ashby",
  matches:    (hostname) =>
    hostname.includes("ashbyhq.com"),
  scanFields: ashbyScanFields,
  fillField:  ashbyFillField,
  afterFill:  null,
};
