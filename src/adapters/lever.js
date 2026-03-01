/**
 * lever.js — FormPilot ATS adapter for Lever.
 *
 * Lever uses standard name attributes, so the generic scanner mostly works.
 * Specific name → key mappings cover the common fields including the composite
 * "name" field (full name) and the LinkedIn URL field with its array notation.
 *
 * afterFill: when settings.autoAdvance is true, clicks the next visible submit
 * button to advance multi-step Lever applications. Only fires when explicitly
 * enabled — the default is false (no auto-click).
 */

import { scanFields as genericScanFields } from "../shared/scanner.js";

/**
 * Lever name attribute value → profile key mappings.
 * "urls[LinkedIn]" is Lever's array-notation name for the LinkedIn field.
 */
const NAME_MAP = {
  name:             "fullName",
  email:            "email",
  phone:            "phone",
  org:              "currentCompany",
  "urls[LinkedIn]": "linkedin"
};

/**
 * Enriches generic scan results with pre-resolved keys from Lever name attrs.
 *
 * @param {Document} root
 * @returns {Array<object>} Field descriptors.
 */
function leverScanFields(root) {
  const fields = genericScanFields(root);
  return fields.map((field) => {
    const resolvedKey = NAME_MAP[field.el.getAttribute("name")];
    return resolvedKey ? { ...field, resolvedKey } : field;
  });
}

/**
 * Post-fill hook: advances the application to the next step when
 * settings.autoAdvance is enabled. Clicks the first visible submit button.
 * Never clicks if autoAdvance is absent or false.
 *
 * @param {object} [settings]
 */
function leverAfterFill(settings) {
  if (!settings?.autoAdvance) return;
  const btn = document.querySelector('.application-btn, [data-qa="btn-submit"]');
  if (btn && typeof btn.click === "function") btn.click();
}

export const leverAdapter = {
  name:       "Lever",
  matches:    (hostname) => hostname.includes("jobs.lever.co"),
  scanFields: leverScanFields,
  fillField:  null,
  afterFill:  leverAfterFill
};
