/**
 * workday.js — FormPilot ATS adapter for Workday.
 *
 * Workday uses React-controlled inputs that require the native HTMLInputElement
 * value setter (the prototype descriptor trick) to trigger React's synthetic
 * event system. It also exposes data-automation-id attributes that provide
 * reliable field identification beyond the generic label-text resolver.
 */

import { scanFields as genericScanFields } from "../shared/scanner.js";

/**
 * data-automation-id → profile key mappings.
 * Keys are the literal automation-id attribute values used in the Workday DOM.
 * Values are FormPilot profile field keys.
 */
const AUTOMATION_ID_MAP = {
  legalNameSection_firstName: "firstName",
  legalNameSection_lastName:  "lastName",
  email:                      "email",
  "phone-number":             "phone",
  addressSection_city:        "city",
  addressSection_state:       "state",
  addressSection_postalCode:  "postalCode"
};

/**
 * Scans the document using the generic scanner and enriches fields that carry a
 * recognised data-automation-id with a pre-resolved profile key, bypassing the
 * label-text resolver for those fields.
 *
 * @param {Document} root
 * @returns {Array<object>} Field descriptors (same shape as scanFields output).
 */
function workdayScanFields(root) {
  const fields = genericScanFields(root);
  return fields.map((field) => {
    const automationId = field.el.getAttribute("data-automation-id");
    const resolvedKey  = automationId ? AUTOMATION_ID_MAP[automationId] : undefined;
    return resolvedKey ? { ...field, resolvedKey } : field;
  });
}

/**
 * Fills a form element using the native prototype value setter so React detects
 * the change through its synthetic event system and updates component state.
 *
 * @param {HTMLElement} el    - The form element to fill.
 * @param {*}           value - The value to inject.
 * @returns {boolean} true if filled, false for unsupported element types.
 */
function workdayFillField(el, value) {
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
    // React native setter — bypasses React's value tracking so the controlled
    // component re-renders with the new value.
    const proto      = tag === "textarea"
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
    if (descriptor?.set) {
      descriptor.set.call(el, String(value));
    } else {
      el.value = String(value);
    }
  }

  el.dispatchEvent(new Event("input",  { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

export const workdayAdapter = {
  name:       "Workday",
  matches:    (hostname) => hostname.includes("myworkday.com"),
  scanFields: workdayScanFields,
  fillField:  workdayFillField,
  afterFill:  null
};
