/**
 * icims.js — Adapter for iCIMS Talent Cloud ATS.
 *
 * iCIMS uses `name` attributes on inputs that follow the pattern
 * "applicant.fieldName". This adapter maps those name attributes
 * directly to profile keys, bypassing the generic label heuristic.
 *
 * Matches: *.icims.com, jobs.icims.com
 */

/**
 * Maps iCIMS `name` attribute values → profile field keys.
 * Keys are lowercased for normalisation.
 */
const NAME_MAP = {
  // Personal identity
  "applicant.firstname":         "firstName",
  "applicant.lastname":          "lastName",
  "applicant.middlename":        "middleName",
  "applicant.email":             "email",
  "applicant.emailaddress":      "email",
  "applicant.phone":             "phone",
  "applicant.phonenumber":       "phone",
  "applicant.cellphone":         "phone",

  // Address
  "applicant.address":           "address1",
  "applicant.address1":          "address1",
  "applicant.address2":          "address2",
  "applicant.city":              "city",
  "applicant.state":             "state",
  "applicant.zip":               "postalCode",
  "applicant.postalcode":        "postalCode",
  "applicant.country":           "country",

  // Career
  "applicant.currenttitle":      "currentTitle",
  "applicant.jobtitle":          "currentTitle",
  "applicant.currentcompany":    "currentCompany",
  "applicant.employer":          "currentCompany",
  "applicant.yearsexperience":   "yearsExperience",

  // Online presence
  "applicant.linkedin":          "linkedin",
  "applicant.linkedinurl":       "linkedin",
  "applicant.website":           "website",
  "applicant.portfoliourl":      "portfolio",

  // Preferences
  "applicant.desiredsalary":     "desiredSalary",
  "applicant.workauth":          "workAuth",
  "applicant.workauthorization": "workAuth",

  // Cover letter
  "applicant.coverletter":       "coverLetter",
};

/**
 * Scans iCIMS application page for fillable fields using `name` attribute mapping.
 *
 * @param {Document} root
 * @returns {Array<object>}
 */
function icimsCanFields(root) {
  const fields = [];
  const inputs = root.querySelectorAll(
    "input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=file]), select, textarea"
  );

  for (const el of inputs) {
    const rawName = (el.getAttribute("name") || "").toLowerCase().trim();
    if (!rawName) continue;

    const resolvedKey = NAME_MAP[rawName] || null;
    if (!resolvedKey) continue;

    // Derive label from associated <label>, placeholder, or aria-label
    const labelEl = el.id ? root.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
    const labelText = (
      labelEl?.textContent?.trim() ||
      el.getAttribute("placeholder") ||
      el.getAttribute("aria-label") ||
      rawName
    );

    fields.push({
      element:     el,
      labelText,
      resolvedKey,
      selector:    el.id ? `#${CSS.escape(el.id)}` : `[name="${CSS.escape(el.name)}"]`,
      id:          el.id || null,
      tag:         el.tagName.toLowerCase(),
      type:        el.type || null,
      name:        el.name || null,
      required:    el.required || false,
    });
  }

  return fields;
}

export const icimsAdapter = {
  name:       "iCIMS",
  matches:    (hostname) =>
    hostname.includes("icims.com"),
  scanFields: icimsCanFields,
  fillField:  null,   // standard DOM events work
  afterFill:  null,
};
