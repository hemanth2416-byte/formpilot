/**
 * greenhouse.js — FormPilot ATS adapter for Greenhouse.
 *
 * Greenhouse uses standard HTML forms so the generic fillField works without
 * modification. Custom file upload UI is already blocked by the sensitive field
 * checker (type=file). The only ATS-specific signal is the data-field attribute,
 * which maps reliably to FormPilot profile keys.
 */

import { scanFields as genericScanFields } from "../shared/scanner.js";

/**
 * data-field attribute value → profile key mappings.
 */
const DATA_FIELD_MAP = {
  first_name:       "firstName",
  last_name:        "lastName",
  email:            "email",
  phone:            "phone",
  location:         "city",
  linkedin_profile: "linkedin",
  website:          "website"
};

/**
 * Enriches generic scan results with pre-resolved keys from data-field attrs.
 *
 * @param {Document} root
 * @returns {Array<object>} Field descriptors.
 */
function greenhouseScanFields(root) {
  const fields = genericScanFields(root);
  return fields.map((field) => {
    const dataField   = field.el.getAttribute("data-field");
    const resolvedKey = dataField ? DATA_FIELD_MAP[dataField] : undefined;
    return resolvedKey ? { ...field, resolvedKey } : field;
  });
}

export const greenhouseAdapter = {
  name:       "Greenhouse",
  matches:    (hostname) => hostname.includes("greenhouse.io"),
  scanFields: greenhouseScanFields,
  fillField:  null,
  afterFill:  null
};
