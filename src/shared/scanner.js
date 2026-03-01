// src/shared/scanner.js

function norm(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

function lower(s) {
  return norm(s).toLowerCase();
}

function textOf(node) {
  return norm(node?.innerText || node?.textContent || "");
}

function resolveDoc(root = document) {
  if (!root) return document;
  if (root.nodeType === Node.DOCUMENT_NODE) return root;
  if (root.ownerDocument) return root.ownerDocument;
  return document;
}

function detectATS(root = document) {
  const doc = resolveDoc(root);
  const win = doc.defaultView || window;
  const href = String(doc.location?.href || win.location?.href || "");
  const hostname = String(doc.location?.hostname || win.location?.hostname || "").toLowerCase();

  const has = (sel) => {
    try {
      return !!doc.querySelector(sel);
    } catch {
      return false;
    }
  };

  if (hostname.includes("workday") || hostname.includes("myworkday") || has("[data-automation-id]")) {
    return "workday";
  }
  if (hostname.includes("greenhouse") || has("#application_form")) {
    return "greenhouse";
  }
  if (hostname.includes("lever") || has(".application-form")) {
    return "lever";
  }
  if (hostname.includes("linkedin")) {
    return "linkedin";
  }
  if (hostname.includes("icims")) {
    return "icims";
  }
  if (hostname.includes("taleo")) {
    return "taleo";
  }
  if (href.includes("/apply") && has("form")) {
    return "generic";
  }
  return "generic";
}

function isInsideFormPilotUI(el) {
  if (!el) return false;
  if (el.dataset?.fpUi === "true" || el.dataset?.fpIgnore === "true") return true;
  if (el.closest?.("[data-fp-ui='true'], [data-fp-ignore='true']")) return true;
  if (el.closest?.("#formpilot-ui-host, #fp-bot-root")) return true;
  const root = el.getRootNode?.();
  const hostId = root?.host?.id || "";
  if (hostId === "formpilot-ui-host" || hostId === "fp-bot-root") return true;
  return false;
}

function isFormPilotElement(el) {
  return isInsideFormPilotUI(el);
}

function isVisible(el) {
  if (!el) return false;
  const view = el?.ownerDocument?.defaultView || window;
  const style = view.getComputedStyle(el);
  if (style.display === "none") return false;
  if (style.visibility === "hidden") return false;
  const opacity = String(style.opacity || "").trim();
  if (opacity && Number(opacity) === 0) return false;

  // Lenient visibility: modern ATS UIs often render inputs at 0x0 until layout/focus.
  const rect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
  if (!rect) return true;
  if (rect.width > 0 || rect.height > 0) return true;
  if (typeof el.getClientRects === "function" && el.getClientRects().length > 0) return true;

  const tag = (el.tagName || "").toLowerCase();
  const role = lower(el.getAttribute("role"));
  if (["input", "textarea", "select"].includes(tag)) return true;
  if (["textbox", "combobox", "listbox"].includes(role)) return true;
  if (el.isContentEditable) return true;
  return false;
}

function isReachable(el) {
  if (!el) return false;

  const view = el?.ownerDocument?.defaultView || window;
  const style = view.getComputedStyle(el);
  if (style.display === "none") return false;
  if (style.visibility === "hidden") return false;

  const type = lower(el.getAttribute("type"));
  if (type === "hidden") return false;

  let parent = el.parentElement;
  let depth = 0;
  while (parent && depth < 5) {
    const pStyle = view.getComputedStyle(parent);
    if (pStyle.display === "none" || pStyle.visibility === "hidden") return false;
    parent = parent.parentElement;
    depth += 1;
  }

  return isVisible(el);
}

function isEligibleElement(el) {
  const tag = (el.tagName || "").toLowerCase();
  const type = lower(el.getAttribute("type"));
  const role = lower(el.getAttribute("role"));

  const isNative = tag === "input" || tag === "textarea" || tag === "select";
  const isSemantic = ["textbox", "combobox", "listbox"].includes(role);
  const isEditable = el.isContentEditable || lower(el.getAttribute("contenteditable")) === "true";
  if (!(isNative || isSemantic || isEditable)) return false;

  if (type && ["hidden", "submit", "button", "reset", "image"].includes(type)) return false;
  if (el.disabled) return false;
  if (tag === "input" && el.readOnly) return false;
  return true;
}

function humanizeName(raw) {
  return norm(
    String(raw || "")
      .replace(/[_-]/g, " ")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
  );
}

function getLabelForId(el, doc = document) {
  const id = el.getAttribute("id");
  if (!id) return "";
  const safeId = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(id) : id.replace(/"/g, '\\"');
  const lab = doc.querySelector(`label[for="${safeId}"]`);
  return lab ? textOf(lab) : "";
}

function getWrappedLabel(el) {
  const parentLabel = el.closest?.("label");
  if (!parentLabel) return "";

  let text = textOf(parentLabel);
  const value = norm(el.value);
  if (value && text.includes(value)) {
    text = norm(text.replace(value, ""));
  }
  return text;
}

function getAriaLabelledByText(el, doc = document) {
  const ids = norm(el.getAttribute("aria-labelledby"));
  if (!ids) return "";

  const texts = ids
    .split(/\s+/g)
    .filter(Boolean)
    .map((pid) => textOf(doc.getElementById(pid)))
    .filter(Boolean);

  return norm(texts.join(" "));
}

function cleanLabel(text) {
  return norm(String(text || "").replace(/[*:]+$/, ""));
}

function extractLabel(el, root = document) {
  const doc = resolveDoc(root);

  if (el.id) {
    const safeId = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(el.id) : String(el.id).replace(/"/g, '\\"');
    const byFor = doc.querySelector(`label[for="${safeId}"]`);
    const labelText = cleanLabel(byFor?.textContent || "");
    if (labelText) return labelText;
  }

  const ariaLabel = cleanLabel(el.getAttribute("aria-label") || "");
  if (ariaLabel) return ariaLabel;

  const labelledBy = norm(el.getAttribute("aria-labelledby"));
  if (labelledBy) {
    const texts = labelledBy
      .split(/\s+/g)
      .map((id) => cleanLabel(doc.getElementById(id)?.textContent || ""))
      .filter(Boolean);
    if (texts.length > 0) return cleanLabel(texts.join(" "));
  }

  const parentLabel = el.closest?.("label");
  if (parentLabel) {
    const clone = parentLabel.cloneNode(true);
    clone.querySelectorAll?.("input,select,textarea").forEach((node) => node.remove());
    const txt = cleanLabel(clone.textContent || "");
    if (txt) return txt;
  }

  const automationId = cleanLabel(el.getAttribute("data-automation-id") || "");
  if (automationId) {
    return cleanLabel(
      automationId
        .replace(/([A-Z])/g, " $1")
        .replace(/[-_]/g, " ")
    );
  }

  const container = el.closest?.(
    "[class*='field'],[class*='form'],[class*='input'],[class*='group'],fieldset,li,div"
  );
  if (container) {
    const walker = doc.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const texts = [];
    let node;
    while ((node = walker.nextNode())) {
      const t = cleanLabel(node.textContent || "");
      if (!t) continue;
      if (t.length <= 1 || t.length >= 80) continue;
      if (node.parentElement?.matches("input,select,textarea,button,script,style")) continue;
      texts.push(t);
      if (texts.length >= 3) break;
    }
    if (texts.length > 0) return texts[0];
  }

  const placeholder = cleanLabel(el.getAttribute("placeholder") || "");
  if (placeholder) return placeholder;

  const name = cleanLabel(
    String(el.getAttribute("name") || "")
      .replace(/[_\-.]/g, " ")
      .replace(/([A-Z])/g, " $1")
  );
  if (name) return name;

  return "";
}

function isCustomInput(el) {
  if (!(el instanceof Element)) return false;
  const tag = (el.tagName || "").toLowerCase();
  const role = lower(el.getAttribute("role"));
  if (tag === "input" || tag === "textarea" || tag === "select") return false;
  if (el.isContentEditable) return true;
  if (["textbox", "combobox", "listbox", "spinbutton"].includes(role)) return true;
  if (el.hasAttribute("data-automation-id")) return true;
  return false;
}

function getFieldType(el) {
  const tag = (el.tagName || "").toLowerCase();
  const type = lower(el.getAttribute("type"));
  const role = lower(el.getAttribute("role"));
  if (type) return type;
  if (role) return role;
  if (el.isContentEditable) return "contenteditable";
  if (el.getAttribute("aria-multiline") === "true") return "textarea";
  return tag || "input";
}

function getFieldLabelInfo(el, doc = document) {
  const byFor = getLabelForId(el, doc);
  if (byFor) return { text: byFor, source: "label[for]" };

  const wrapped = getWrappedLabel(el);
  if (wrapped) return { text: wrapped, source: "label-wrap" };

  const ariaLabel = textOf({ textContent: el.getAttribute("aria-label") || "" });
  if (ariaLabel) return { text: ariaLabel, source: "aria-label" };

  const ariaLabelledBy = getAriaLabelledByText(el, doc);
  if (ariaLabelledBy) return { text: ariaLabelledBy, source: "aria-labelledby" };

  const prev = el.previousElementSibling;
  if (prev && (prev.tagName || "").toLowerCase() !== "input") {
    const txt = textOf(prev);
    if (txt && txt.length < 100) return { text: txt, source: "prev-sibling" };
  }

  const parentPrev = el.parentElement?.previousElementSibling;
  if (parentPrev) {
    const txt = textOf(parentPrev);
    if (txt && txt.length < 100) return { text: txt, source: "parent-prev" };
  }

  const placeholder = textOf({ textContent: el.getAttribute("placeholder") || "" });
  if (placeholder) return { text: placeholder, source: "placeholder" };

  const name = humanizeName(el.getAttribute("name"));
  if (name) return { text: name, source: "name" };

  return { text: "", source: "" };
}

function getNearbyLabelLikeText(el) {
  let p = el.parentElement;
  for (let i = 0; i < 7 && p; i++) {
    const tag = (p.tagName || "").toLowerCase();
    if (["div", "li", "section", "fieldset", "td", "tr", "article"].includes(tag)) {
      let text = textOf(p);
      const val = norm(el.value);
      if (val && val.length > 2) {
        text = norm(text.replace(val, ""));
      }
      if (!text) return "";
      if (text.length > 240) text = text.slice(0, 240);

      const candidates = text
        .split(/\n|\||\t/g)
        .map(norm)
        .filter(Boolean)
        .slice(0, 8);

      const labelish =
        candidates.find((t) => /:\s*$/.test(t) || /\*$/.test(t) || /name|email|phone|address|city|zip|postal|country/i.test(t)) ||
        candidates[0] ||
        "";

      return labelish.length > 160 ? labelish.slice(0, 160) : labelish;
    }
    p = p.parentElement;
  }
  return "";
}

function getSelectOptions(el) {
  const tag = (el.tagName || "").toLowerCase();
  const role = lower(el.getAttribute("role"));

  if (tag === "select") {
    return Array.from(el.options || [])
      .slice(0, 20)
      .map((o) => norm(o.textContent || o.label || o.value))
      .filter(Boolean);
  }

  if (role === "listbox" || role === "combobox") {
    return Array.from(el.querySelectorAll("[role='option'], option"))
      .slice(0, 20)
      .map((o) => textOf(o))
      .filter(Boolean);
  }

  return [];
}

function inferFieldKey(el, label = "") {
  const combined = [
    label,
    el.getAttribute("name"),
    el.getAttribute("id"),
    el.getAttribute("placeholder"),
    el.getAttribute("data-field"),
    el.getAttribute("autocomplete")
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  const inputType = lower(el.getAttribute("type"));
  if (inputType === "file") {
    const filePatterns = [
      [/resume|cv|curriculum/, "resumeFile"],
      [/cover.?letter/, "coverLetterFile"],
      [/portfolio/, "portfolioFile"]
    ];
    for (const [pattern, key] of filePatterns) {
      if (pattern.test(combined)) return key;
    }
  }

  const patterns = [
    [/first.?name|given.?name/, "firstName"],
    [/last.?name|family.?name|surname/, "lastName"],
    [/full.?name|your.?name|^name$/, "fullName"],
    [/email/, "email"],
    [/phone|mobile|cell|tel/, "phone"],
    [/phone.?type|phone.?device|device.?type/, "phoneType"],
    [/linkedin/, "linkedin"],
    [/github/, "github"],
    [/website|portfolio|url/, "website"],
    [/address.?1|street.?address|address.?line.?1/, "address1"],
    [/address.?2|apt|suite|unit/, "address2"],
    [/city/, "city"],
    [/state|province/, "state"],
    [/zip|postal/, "postalCode"],
    [/country/, "country"],
    [/company|employer|organization/, "currentCompany"],
    [/title|position|role|job.?title/, "currentTitle"],
    [/years?.?exp|experience.?years/, "yearsExperience"],
    [/salary|compensation|pay|wage/, "desiredSalary"],
    [/work.?auth|authorized|eligib|legally/, "workAuthUS"],
    [/sponsor/, "requiresSponsorshipNow"],
    [/relocat/, "relocate"],
    [/remote|hybrid|onsite|on.?site/, "workModePreference"],
    [/start.?date|available|notice.?period/, "availableStartDate"],
    [/gender/, "eeo.gender"],
    [/race|ethnicity/, "eeo.raceEthnicity"],
    [/veteran/, "eeo.veteran"],
    [/disability|disabled/, "eeo.disability"],
    [/cover.?letter/, "coverLetter"],
    [/hear.?about|referral|source/, "hearAboutUs"],
    [/why.*(company|us|role|position)/, "whyThisCompany"],
    [/about.?your(self)?|tell.?us|summary|bio/, "professionalSummary"],
    [/skills?/, "skills"]
  ];

  for (const [pattern, key] of patterns) {
    if (pattern.test(combined)) return key;
  }

  return norm(label || el.getAttribute("name") || el.getAttribute("id"));
}

function getClosestForm(el) {
  let p = el;
  for (let i = 0; i < 12 && p; i++) {
    if ((p.tagName || "").toLowerCase() === "form") return p;
    p = p.parentElement;
  }
  return null;
}

const SAFE_RESOLVED_KEYS = new Set([
  "firstName",
  "lastName",
  "fullName",
  "email",
  "phone",
  "phoneType",
  "linkedin",
  "github",
  "website",
  "address1",
  "address2",
  "city",
  "state",
  "postalCode",
  "country",
  "currentCompany",
  "currentTitle",
  "yearsExperience",
  "desiredSalary",
  "workAuthUS",
  "requiresSponsorshipNow",
  "relocate",
  "workModePreference",
  "availableStartDate",
  "hearAboutUs"
]);

const WORKDAY_AUTOMATION_KEY_MAP = {
  legalNameSection_firstName: "firstName",
  legalNameSection_lastName: "lastName",
  email: "email",
  "phone-number": "phone",
  addressSection_city: "city",
  addressSection_state: "state",
  addressSection_postalCode: "postalCode"
};

function createFieldDescriptor(el, state, options = {}) {
  const tag = (el.tagName || "").toLowerCase();
  const type = getFieldType(el);

  const name = norm(el.getAttribute("name"));
  const id = norm(el.getAttribute("id"));
  const autocomplete = norm(el.getAttribute("autocomplete"));
  const placeholder = norm(el.getAttribute("placeholder"));
  const ariaLabel = norm(el.getAttribute("aria-label"));
  const ariaLabelledByText = getAriaLabelledByText(el, state.doc);

  const labelInfo = options.labelOverride
    ? { text: cleanLabel(options.labelOverride), source: "ats" }
    : getFieldLabelInfo(el, state.doc);
  const extractedLabel = extractLabel(el, state.doc);
  const labelText = cleanLabel(extractedLabel || labelInfo.text);
  const labelSource = extractedLabel ? "extract-label" : labelInfo.source;

  const nearbyText = norm(getNearbyLabelLikeText(el));

  const required =
    (typeof el.required === "boolean" && el.required) ||
    el.hasAttribute("required") ||
    el.getAttribute("aria-required") === "true";
  const pattern = norm(el.getAttribute("pattern"));

  const rawMinLength = Number(el.getAttribute("minlength"));
  const rawMaxLength = Number(el.getAttribute("maxlength"));
  const minLength = Number.isFinite(rawMinLength) && rawMinLength > -1 ? rawMinLength : null;
  const maxLength = Number.isFinite(rawMaxLength) && rawMaxLength > 0 ? rawMaxLength : null;

  const optionsList = getSelectOptions(el);
  const inferredKey = inferFieldKey(el, labelText);

  const signatureText = norm(
    [
      labelText,
      ariaLabelledByText,
      ariaLabel,
      placeholder,
      name,
      id,
      autocomplete,
      nearbyText,
      inferredKey,
      optionsList.join(" | ")
    ]
      .filter(Boolean)
      .join(" | ")
  );

  const fieldId = `${tag}:${type}:${name || id || placeholder || ariaLabel || labelText}`.slice(0, 220);

  const form = getClosestForm(el) || state.doc;
  const prev = state.formIndexMap.get(form) || 0;
  const formIndex = prev + 1;
  state.formIndexMap.set(form, formIndex);

  const field = {
    el,
    fieldId,
    tag,
    type,
    isFileUpload: type === "file",
    isSelect: tag === "select",
    isTextarea: tag === "textarea" || el.getAttribute("aria-multiline") === "true",
    isCheckbox: type === "checkbox" || lower(el.getAttribute("role")) === "checkbox",
    isRadio: type === "radio" || lower(el.getAttribute("role")) === "radio",
    isCustom: isCustomInput(el),
    name,
    id,
    autocomplete,
    placeholder,
    ariaLabel,
    ariaLabelledByText,
    labelText,
    labelSource,
    effectiveLabel: labelText,
    nearbyText,
    required,
    pattern,
    minLength,
    maxLength,
    options: optionsList,
    signatureText,
    formIndex,
    key: inferredKey,
    inferredKey
  };

  if (SAFE_RESOLVED_KEYS.has(inferredKey)) {
    field.resolvedKey = inferredKey;
  }

  if (options.automationId) {
    field.automationId = options.automationId;
    field.atsType = options.atsType || "workday";
    const mapped = WORKDAY_AUTOMATION_KEY_MAP[options.automationId];
    if (mapped) {
      field.resolvedKey = mapped;
      field.key = mapped;
      field.inferredKey = mapped;
    }
  }

  if (options.context) {
    field.context = options.context;
  }

  return field;
}

function collectSearchRoots(searchRoot, out = []) {
  out.push(searchRoot);
  const allElements = Array.from(searchRoot.querySelectorAll("*"));
  for (const el of allElements) {
    if (el.shadowRoot) {
      collectSearchRoots(el.shadowRoot, out);
    }
  }
  return out;
}

function getGenericCandidates(searchRoot) {
  const selectors = [
    "input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image])",
    "input[type='file']",
    "textarea",
    "select",
    "[contenteditable='true']",
    "[contenteditable='plaintext-only']",
    "[role='textbox']",
    "[role='combobox']",
    "[role='listbox']"
  ];

  const out = [];
  for (const sel of selectors) {
    out.push(...Array.from(searchRoot.querySelectorAll(sel)));
  }
  return out;
}

function getWorkdayCandidates(searchRoot) {
  return Array.from(
    searchRoot.querySelectorAll(
      "[data-automation-id] input, " +
      "[data-automation-id] textarea, " +
      "[data-automation-id] select, " +
      "[data-automation-id] [role='textbox'], " +
      "[data-automation-id] [role='combobox'], " +
      "[data-automation-id] [role='listbox'], " +
      "[data-automation-id] [aria-multiline='true'], " +
      "[data-automation-id] [role='spinbutton']"
    )
  );
}

function scanContext(root, state, options = {}) {
  if (!root || typeof root.querySelectorAll !== "function") return;
  const selectors = [
    "input:not([type=hidden])",
    "input:not([type=submit])",
    "input:not([type=button])",
    "input:not([type=reset])",
    "input:not([type=image])",
    "textarea",
    "select",
    "[contenteditable='true']",
    "[contenteditable='plaintext-only']",
    "[role='textbox']",
    "[role='combobox']",
    "[role='listbox']",
    "[role='spinbutton']",
    "[data-automation-id]",
    "[aria-multiline='true']"
  ];

  let candidates = [];
  try {
    candidates = Array.from(root.querySelectorAll(selectors.join(",")));
  } catch {
    candidates = [];
  }

  if (options.mode === "workday") {
    candidates.push(...getWorkdayCandidates(root));
  }
  candidates.push(...getGenericCandidates(root));

  scanCandidateList(candidates, state, { ...options, context: root });
}

function scanShadowRoots(root, state, options = {}) {
  if (!root || typeof root.querySelectorAll !== "function") return;
  const allEls = Array.from(root.querySelectorAll("*"));
  for (const el of allEls) {
    if (!el.shadowRoot) continue;
    scanContext(el.shadowRoot, state, options);
    scanShadowRoots(el.shadowRoot, state, options);
  }
}

function scanIframes(state, options = {}) {
  if (!state?.doc || typeof state.doc.querySelectorAll !== "function") return;
  const iframes = Array.from(state.doc.querySelectorAll("iframe"));
  for (const iframe of iframes) {
    try {
      const frameDoc = iframe.contentDocument || iframe.contentWindow?.document;
      if (!frameDoc) continue;
      scanContext(frameDoc, state, options);
      scanShadowRoots(frameDoc, state, options);
    } catch {
      // Cross-origin frame: inaccessible from current execution context.
      // A separate content-script instance in that frame handles local scanning.
    }
  }
}

function scanCandidateList(candidates, state, options = {}) {
  for (const el of candidates) {
    state.candidatesCount += 1;

    if (state.seen.has(el)) continue;
    state.seen.add(el);

    if (isFormPilotElement(el)) continue;
    if (!isEligibleElement(el)) continue;
    if (!isReachable(el)) continue;

    const container = options.mode === "workday" ? el.closest?.("[data-automation-id]") : null;
    const automationId = norm(
      container?.getAttribute("data-automation-id") ||
      el.getAttribute("data-automation-id")
    );

    let labelOverride = "";
    if (options.mode === "workday") {
      const labelEl = container?.querySelector?.(
        "label, [data-automation-id*='Label'], [data-automation-id*='label']"
      );
      labelOverride = textOf(labelEl) || humanizeName(automationId);
    }

    const field = createFieldDescriptor(el, state, {
      labelOverride,
      automationId,
      atsType: options.mode === "workday" ? "workday" : "generic",
      context: options.context || null
    });

    state.fields.push(field);
  }
}

// -- Group helpers ------------------------------------------------------------

/**
 * Returns the display label for a single radio or checkbox option element.
 * Priority: label[for=id] > wrapping <label> > aria-label > value attribute.
 *
 * @param {HTMLElement} el
 * @returns {string}
 */
function getOptionLabel(el) {
  const doc = resolveDoc(el);
  const forId = getLabelForId(el, doc);
  if (forId) return forId;

  const wrapped = getWrappedLabel(el);
  if (wrapped) return wrapped;

  const ariaLabel = norm(el.getAttribute("aria-label"));
  if (ariaLabel) return ariaLabel;

  return norm(el.value);
}

/**
 * Extracts the question/prompt text for a group of related inputs.
 *
 * @param {HTMLElement[]} elements - Input elements belonging to the group.
 * @returns {string}
 */
function getGroupQuestion(elements) {
  if (!elements.length) return "";
  const first = elements[0];
  const doc = resolveDoc(first);

  // fieldset ancestor
  let p = first.parentElement;
  for (let i = 0; i < 8 && p; i++) {
    if ((p.tagName || "").toLowerCase() === "fieldset") {
      const legend = p.querySelector("legend");
      if (legend) return textOf(legend);

      const ids = norm(p.getAttribute("aria-labelledby"));
      if (ids) {
        const texts = ids
          .split(/\s+/)
          .filter(Boolean)
          .map((id) => textOf(doc.getElementById(id)))
          .filter(Boolean);
        if (texts.length) return texts.join(" ");
      }
      break;
    }
    p = p.parentElement;
  }

  const ariaText = getAriaLabelledByText(first, doc);
  if (ariaText) return ariaText;

  const parentEl = first.parentElement;
  const sibling = parentEl?.previousElementSibling;
  if (sibling) {
    const sibTag = (sibling.tagName || "").toLowerCase();
    if (["label", "p", "div", "span", "h1", "h2", "h3", "h4", "h5", "h6", "legend"].includes(sibTag)) {
      const t = textOf(sibling);
      if (t && t.length < 200) return t;
    }
  }

  return getWrappedLabel(first);
}

/**
 * @typedef {object} FieldGroup
 * @property {"radio-group"|"checkbox-group"} type
 * @property {string} question
 * @property {string[]} options
 * @property {HTMLElement[]} elements
 * @property {string} name
 */

/**
 * @param {Document|ShadowRoot} root
 * @returns {FieldGroup[]}
 */
export function scanGroups(root = document) {
  const groups = [];

  const radioMap = new Map();
  const allRadios = Array.from(root.querySelectorAll("input[type=radio]"));
  for (const el of allRadios) {
    if (isInsideFormPilotUI(el)) continue;
    if (!isVisible(el)) continue;
    const name = norm(el.getAttribute("name")) || `__anon_${el}`;
    if (!radioMap.has(name)) radioMap.set(name, []);
    radioMap.get(name).push(el);
  }

  for (const [name, elements] of radioMap) {
    if (elements.length < 2) continue;
    groups.push({
      type: "radio-group",
      name,
      question: getGroupQuestion(elements),
      options: elements.map(getOptionLabel).filter(Boolean),
      elements
    });
  }

  const allCheckboxes = Array.from(root.querySelectorAll("input[type=checkbox]"));
  const visibleCheckboxes = allCheckboxes.filter((el) => !isInsideFormPilotUI(el)).filter(isVisible);

  const fieldsetMap = new Map();
  const ungrouped = [];

  for (const el of visibleCheckboxes) {
    let fieldset = null;
    let p = el.parentElement;
    for (let i = 0; i < 8 && p; i++) {
      if ((p.tagName || "").toLowerCase() === "fieldset") {
        fieldset = p;
        break;
      }
      p = p.parentElement;
    }

    if (fieldset) {
      if (!fieldsetMap.has(fieldset)) fieldsetMap.set(fieldset, []);
      fieldsetMap.get(fieldset).push(el);
    } else {
      ungrouped.push(el);
    }
  }

  for (const [, elements] of fieldsetMap) {
    if (elements.length < 2) continue;
    groups.push({
      type: "checkbox-group",
      name: norm(elements[0].getAttribute("name")),
      question: getGroupQuestion(elements),
      options: elements.map(getOptionLabel).filter(Boolean),
      elements
    });
  }

  const parentMap = new Map();
  for (const el of ungrouped) {
    const parent = el.parentElement;
    if (!parent) continue;
    if (!parentMap.has(parent)) parentMap.set(parent, []);
    parentMap.get(parent).push(el);
  }

  for (const [, elements] of parentMap) {
    if (elements.length < 2) continue;
    groups.push({
      type: "checkbox-group",
      name: norm(elements[0].getAttribute("name")),
      question: getGroupQuestion(elements),
      options: elements.map(getOptionLabel).filter(Boolean),
      elements
    });
  }

  return groups;
}

/**
 * @param {Document|ShadowRoot} root
 * @returns {Array<object>}
 */
export function scanAllFields(root = document) {
  const doc = resolveDoc(root);
  const ats = detectATS(doc);
  const mode = ats === "workday" ? "workday" : "generic";

  const state = {
    doc,
    fields: [],
    seen: new WeakSet(),
    candidatesCount: 0,
    formIndexMap: new WeakMap()
  };

  scanContext(root, state, { mode });
  scanShadowRoots(root, state, { mode });

  if (root === doc || root?.nodeType === Node.DOCUMENT_NODE) {
    scanIframes(state, { mode });
  }

  console.log("[FP Scan] ATS detected:", ats);
  console.log("[FP Scan] candidates found:", state.candidatesCount);
  console.log("[FP Scan] after filtering:", state.fields.length);
  console.log("[FP Scan] field labels:", state.fields.map((f) => f.labelText || f.key));
  console.log("[FP Scan] Total found:", state.fields.length);

  return state.fields;
}

export function scanFields(root = document) {
  return scanAllFields(root);
}
