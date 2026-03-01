/**
 * taleo.js — Adapter for Oracle Taleo ATS.
 *
 * Taleo renders forms as HTML tables: each <tr> row has a <td> label
 * and a sibling <td> containing the input/select. Labels are matched
 * to profile keys via LABEL_MAP.
 *
 * Matches: *.taleo.net, *.oracle.com paths containing /taleo/
 */

const LABEL_MAP = {
  "first name":               "firstName",
  "last name":                "lastName",
  "middle name":              "middleName",
  "email":                    "email",
  "email address":            "email",
  "phone":                    "phone",
  "phone number":             "phone",
  "mobile":                   "phone",
  "address":                  "address1",
  "address line 1":           "address1",
  "address line 2":           "address2",
  "city":                     "city",
  "state":                    "state",
  "province":                 "state",
  "zip":                      "postalCode",
  "zip code":                 "postalCode",
  "postal code":              "postalCode",
  "country":                  "country",
  "linkedin":                 "linkedin",
  "linkedin profile":         "linkedin",
  "website":                  "website",
  "current title":            "currentTitle",
  "job title":                "currentTitle",
  "current company":          "currentCompany",
  "employer":                 "currentCompany",
  "years of experience":      "yearsExperience",
  "years experience":         "yearsExperience",
  "salary":                   "desiredSalary",
  "desired salary":           "desiredSalary",
  "cover letter":             "coverLetter",
};

/**
 * Extracts label text from a Taleo row's first cell.
 * Taleo uses <td class="reqLabel"> or just plain <td> for labels.
 *
 * @param {HTMLTableRowElement} tr
 * @returns {string}
 */
function getTaleoLabel(tr) {
  const labelCell = tr.querySelector("td.reqLabel, td.label, td:first-child");
  if (!labelCell) return "";
  // Strip asterisk from required-field markers
  return labelCell.textContent.replace(/\*/g, "").trim().toLowerCase();
}

/**
 * Scans a Taleo form table for fillable fields.
 *
 * @param {Document} root
 * @returns {Array<object>}
 */
function taleoScanFields(root) {
  const fields = [];
  const rows = root.querySelectorAll("tr");

  for (const tr of rows) {
    const labelText = getTaleoLabel(tr);
    if (!labelText) continue;

    const resolvedKey = LABEL_MAP[labelText] || null;
    if (!resolvedKey) continue;

    // Find the input/select in the second cell
    const cells = tr.querySelectorAll("td");
    let el = null;
    for (let i = 1; i < cells.length; i++) {
      el = cells[i].querySelector("input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea");
      if (el) break;
    }
    if (!el) continue;

    fields.push({
      element:     el,
      labelText,
      resolvedKey,
      selector:    el.id ? `#${CSS.escape(el.id)}` : null,
      id:          el.id || null,
      tag:         el.tagName.toLowerCase(),
      type:        el.type || null,
      name:        el.name || null,
      required:    el.required || false,
    });
  }

  return fields;
}

export const taleoAdapter = {
  name:       "Taleo",
  matches:    (hostname) =>
    hostname.includes("taleo.net") ||
    (hostname.includes("oracle.com") && location.pathname.includes("taleo")),
  scanFields: taleoScanFields,
  fillField:  null,   // standard events work fine
  afterFill:  null,
};
