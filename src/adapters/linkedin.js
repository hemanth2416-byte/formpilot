/**
 * linkedin.js — FormPilot ATS adapter for LinkedIn Easy Apply.
 *
 * LinkedIn Easy Apply renders inside a modal dialog (.jobs-easy-apply-modal).
 * All field scanning is scoped to that modal so we do not accidentally fill
 * fields in the background page.
 *
 * React-controlled inputs require the native prototype value setter.
 *
 * afterFill scrolls the modal to the top so the user can review before clicking
 * Next manually. This adapter NEVER clicks Next or Submit.
 */

import { scanFields as genericScanFields } from "../shared/scanner.js";

const MODAL_SELECTOR = ".jobs-easy-apply-modal";

/**
 * label text (lower-cased) → profile key mappings.
 * Fields with "__skip__" are intentionally omitted (already on LinkedIn).
 */
const LABEL_MAP = {
  "first name":           "firstName",
  "last name":            "lastName",
  "email address":        "email",
  "phone country code":   "country",   // select dropdown for country code
  "mobile phone number":  "phone",
  "linkedin profile":     "__skip__",  // user is already on LinkedIn
  "website":              "website",
  "how many years":       "yearsExperience",
};

/**
 * Scans the Easy Apply modal (falls back to document if the modal is absent),
 * then enriches fields with pre-resolved keys from label text.
 *
 * @param {Document} root
 * @returns {Array<object>}
 */
function linkedinScanFields(root) {
  const modal = root.querySelector(MODAL_SELECTOR) ?? root;
  const fields = genericScanFields(modal);
  return fields.map((field) => {
    // Check phone country-code select by name/id pattern first.
    const nameAttr = (field.el.getAttribute("name") || "").toLowerCase();
    const idAttr   = (field.el.getAttribute("id")   || "").toLowerCase();
    if (
      (nameAttr.includes("countrycode") || idAttr.includes("country-code")) &&
      field.el.tagName.toLowerCase() === "select"
    ) {
      return { ...field, resolvedKey: "country" };
    }

    const labelText = (field.labelText || "").toLowerCase().trim();
    // Partial-match: "how many years of experience" should match "how many years"
    for (const [pattern, key] of Object.entries(LABEL_MAP)) {
      if (labelText.startsWith(pattern) || labelText === pattern) {
        return { ...field, resolvedKey: key };
      }
    }
    return field;
  });
}

/**
 * React native setter fill — same technique as Workday/Indeed.
 *
 * @param {HTMLElement} el
 * @param {*} value
 * @returns {boolean}
 */
function linkedinFillField(el, value) {
  const tag  = (el.tagName || "").toLowerCase();
  const type = (el.getAttribute("type") || "").toLowerCase();

  if (type === "file" || type === "hidden") return false;

  if (tag === "select") {
    const str  = String(value).toLowerCase();
    const opts = Array.from(el.options);
    const match =
      opts.find((o) => o.value === String(value)) ||
      opts.find((o) => (o.text || o.label || "").toLowerCase() === str) ||
      opts.find((o) => (o.text || o.label || "").toLowerCase().startsWith(str.slice(0, 3)));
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

/**
 * Scrolls the Easy Apply modal to the top so the user can review what was
 * filled before clicking Next manually.
 */
function linkedinAfterFill() {
  document.querySelector(MODAL_SELECTOR)?.scrollTo(0, 0);
}

export const linkedinAdapter = {
  name:       "LinkedIn",
  matches:    (hostname) => hostname.includes("linkedin.com"),
  scanFields: linkedinScanFields,
  fillField:  linkedinFillField,
  afterFill:  linkedinAfterFill,
};
