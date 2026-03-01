/**
 * adp.js — Adapter for ADP Workforce Now / TotalSource job applications.
 *
 * ADP React forms are identified by `aria-label` attributes on inputs.
 * React-managed inputs require the native value setter to fire change
 * events that React's synthetic event system will detect.
 *
 * Matches: *.adp.com, workforcenow.adp.com, jobs.adp.com, recruiting.adp.com
 */

/**
 * Maps `aria-label` text (lowercased) → profile field keys.
 */
const ARIA_LABEL_MAP = {
  // Personal identity
  "first name":                  "firstName",
  "given name":                  "firstName",
  "last name":                   "lastName",
  "family name":                 "lastName",
  "surname":                     "lastName",
  "middle name":                 "middleName",
  "email":                       "email",
  "email address":               "email",
  "work email":                  "email",
  "phone":                       "phone",
  "phone number":                "phone",
  "mobile phone":                "phone",
  "cell phone":                  "phone",

  // Address
  "address":                     "address1",
  "street address":              "address1",
  "address line 1":              "address1",
  "address line 2":              "address2",
  "city":                        "city",
  "state":                       "state",
  "state / province":            "state",
  "province":                    "state",
  "zip code":                    "postalCode",
  "postal code":                 "postalCode",
  "zip":                         "postalCode",
  "country":                     "country",

  // Career
  "current job title":           "currentTitle",
  "job title":                   "currentTitle",
  "current title":               "currentTitle",
  "current employer":            "currentCompany",
  "current company":             "currentCompany",
  "company":                     "currentCompany",
  "years of experience":         "yearsExperience",
  "years experience":            "yearsExperience",

  // Online
  "linkedin profile url":        "linkedin",
  "linkedin":                    "linkedin",
  "website":                     "website",
  "portfolio":                   "portfolio",

  // Preferences / auth
  "desired salary":              "desiredSalary",
  "expected salary":             "desiredSalary",
  "work authorization":          "workAuth",
  "are you authorized to work":  "workAuth",
};

// React's internal fiber key (varies by version)
const REACT_FIBER_KEY = Object.keys(document?.createElement("div") ?? {})
  .find((k) => k.startsWith("__reactFiber") || k.startsWith("__reactInternalInstance")) || null;

/**
 * Sets a value on a React-controlled input using the native value setter,
 * then fires both 'input' and 'change' synthetic events.
 *
 * @param {HTMLInputElement|HTMLSelectElement} el
 * @param {string} value
 */
function adpSetValue(el, value) {
  try {
    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(el),
      "value"
    )?.set;
    if (nativeInputValueSetter) {
      nativeInputValueSetter.call(el, value);
    } else {
      el.value = value;
    }
  } catch {
    el.value = value;
  }
  el.dispatchEvent(new Event("input",  { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

/**
 * Scans ADP application page for fillable fields using aria-label mapping.
 *
 * @param {Document} root
 * @returns {Array<object>}
 */
function adpScanFields(root) {
  const fields = [];
  const inputs = root.querySelectorAll(
    "input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=file]), select, textarea"
  );

  for (const el of inputs) {
    const rawAriaLabel = (el.getAttribute("aria-label") || "").trim().toLowerCase();
    if (!rawAriaLabel) continue;

    const resolvedKey = ARIA_LABEL_MAP[rawAriaLabel] || null;
    if (!resolvedKey) continue;

    fields.push({
      element:     el,
      labelText:   el.getAttribute("aria-label") || rawAriaLabel,
      resolvedKey,
      selector:    el.id ? `#${CSS.escape(el.id)}` : `[aria-label="${CSS.escape(el.getAttribute("aria-label") || "")}"]`,
      id:          el.id || null,
      tag:         el.tagName.toLowerCase(),
      type:        el.type || null,
      name:        el.name || null,
      required:    el.required || false,
    });
  }

  return fields;
}

/**
 * Fills a single ADP field using the React-safe native setter.
 *
 * @param {HTMLElement} el
 * @param {string}      value
 * @returns {boolean}   true if filled
 */
function adpFillField(el, value) {
  if (el.tagName === "SELECT") {
    const opts = [...el.options];
    const target = String(value).toLowerCase().trim();
    const match = opts.find((o) =>
      o.value.toLowerCase() === target ||
      o.text.toLowerCase().includes(target) ||
      target.includes(o.text.toLowerCase())
    );
    if (match) {
      adpSetValue(el, match.value);
      return true;
    }
    return false;
  }

  adpSetValue(el, String(value));
  return true;
}

export const adpAdapter = {
  name:       "ADP",
  matches:    (hostname) =>
    hostname.includes("adp.com"),
  scanFields: adpScanFields,
  fillField:  adpFillField,
  afterFill:  null,
};
