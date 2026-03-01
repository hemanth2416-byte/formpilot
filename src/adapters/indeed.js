/**
 * indeed.js — FormPilot ATS adapter for Indeed.
 *
 * Indeed (and SmartApply) use React-controlled inputs. Fields are identified
 * primarily by aria-label attributes. A native prototype-level value setter
 * is required to trigger React's synthetic event system.
 *
 * Multi-step wizard: this adapter does NOT auto-advance. The user clicks Next.
 * Screening questions use radio groups handled by Sprint 8 scanGroups().
 */

import { scanFields as genericScanFields } from "../shared/scanner.js";

/**
 * aria-label text → profile key mappings.
 * Keys are lower-cased for case-insensitive comparison at scan time.
 */
const ARIA_LABEL_MAP = {
  "first name":                    "firstName",
  "last name":                     "lastName",
  "email address":                 "email",
  "phone number":                  "phone",
  "city, state":                   "cityState",   // special: concatenated value
  "cover letter":                  "coverLetter",
  "how many years of experience":  "yearsExperience",
  "company":                       "currentCompany",
  "job title":                     "currentTitle",
};

/** Fields to skip entirely (file uploads, etc.) */
const SKIP_LABELS = new Set(["resume"]);

/**
 * Scans fields using the generic scanner, then enriches them with pre-resolved
 * profile keys derived from aria-label attributes.
 *
 * @param {Document} root
 * @returns {Array<object>}
 */
function indeedScanFields(root) {
  const fields = genericScanFields(root);
  return fields.map((field) => {
    const ariaLabel = (field.el.getAttribute("aria-label") || "").toLowerCase().trim();
    if (SKIP_LABELS.has(ariaLabel)) {
      return { ...field, resolvedKey: "__skip__" };
    }
    const resolvedKey = ARIA_LABEL_MAP[ariaLabel];
    return resolvedKey ? { ...field, resolvedKey } : field;
  });
}

/**
 * Fills a form element using the native prototype value setter so React detects
 * the change through its synthetic event system.
 *
 * For the "cityState" virtual key the caller in filler.js supplies a
 * pre-concatenated string (see getValueForKey in resolver.js).
 *
 * @param {HTMLElement} el
 * @param {*} value
 * @returns {boolean}
 */
function indeedFillField(el, value) {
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

export const indeedAdapter = {
  name:       "Indeed",
  matches:    (hostname) =>
    hostname.includes("indeed.com") || hostname.includes("smartapply.indeed.com"),
  scanFields: indeedScanFields,
  fillField:  indeedFillField,
  afterFill:  null,
};
