/**
 * filler.js — Form field filling logic for FormPilot content script.
 *
 * Orchestrates scanning, key resolution, sensitive-field blocking, and
 * DOM value injection. When running on a known ATS domain, an adapter
 * from src/adapters/ may override scanFields and/or fillField.
 *
 * No chrome.* API calls live here — all storage access stays in messenger.js.
 */

import { scanAllFields, scanFields, scanGroups }  from "../shared/scanner.js";
import { resolveKeyWithConfidence, getValueForKey } from "../shared/resolver.js";
import { isSensitiveField }        from "../shared/sensitive.js";
import { getAdapter }              from "../adapters/index.js";
import { normalizeSelectValue, normalizePhoneValue } from "../shared/normalizer.js";
import { matchQuestionPattern }    from "../shared/questionPatterns.js";
import { BG_ACTIONS }              from "../shared/constants.js";
import { getEncouragement }        from "../shared/encouragement.js";
import { extractJobContext }       from "../shared/coverLetter.js";
import { resolveWithAI, clearAICache } from "../shared/aiFieldResolver.js";

const MIN_CONFIDENCE = 0.5;
const COVER_LETTER_LABEL_RE = /cover.?letter|why.+role|why.+company|tell us about|introduce yourself/i;

// ── Confidence highlight ──────────────────────────────────────────────────────
// Adds a transient CSS outline to a filled element so the user can see what
// FormPilot touched. Removed on first click.

const HIGHLIGHT_COLORS = {
  high:   "#22c55e", // ≥ 0.9
  medium: "#f59e0b", // 0.7 – 0.9
  low:    "#f97316"  // 0.5 – 0.7
};

function highlightField(el, confidence) {
  if (typeof el?.style === "undefined") return;
  const color =
    confidence >= 0.9
      ? HIGHLIGHT_COLORS.high
      : confidence >= 0.7
        ? HIGHLIGHT_COLORS.medium
        : HIGHLIGHT_COLORS.low;

  el.style.outline = `2px solid ${color}`;
  el.style.outlineOffset = "1px";
  el.setAttribute("data-formpilot-confidence", String(confidence.toFixed(2)));

  const remove = () => {
    el.style.outline = "";
    el.style.outlineOffset = "";
    el.removeEventListener("click", remove);
  };
  el.addEventListener("click", remove, { once: true });
}

// ── Field signature (DJB2) ────────────────────────────────────────────────────
// Mirrors learningStore.fieldSignature exactly — must stay in sync.
// Kept inline so filler.js never imports learningStore.js (background-only).
function fieldSig(field) {
  const str = [field.labelText, field.name, field.id]
    .filter(Boolean)
    .join("|")
    .toLowerCase()
    .trim();
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) | 0;
  }
  return String(Math.abs(hash));
}

function checkRules(rules, fieldKey) {
  if (!Array.isArray(rules) || rules.length === 0 || !fieldKey) return null;
  const match = rules.find((r) => r?.field === fieldKey || r?.field === "*");
  return match ? match.type : null;
}

export function normalizeField(field, index = 0) {
  if (!field || typeof field !== "object") return null;
  const el = field.el || field.element || null;
  if (!el) return null;

  const tag = String(field.tag || el.tagName || "").toLowerCase();
  const rawType = String(field.type || el.getAttribute?.("type") || "").toLowerCase();
  const type = rawType || (tag === "textarea" ? "textarea" : tag || "input");
  const name = String(field.name || el.getAttribute?.("name") || "");
  const id = String(field.id || el.getAttribute?.("id") || "");
  const placeholder = String(field.placeholder || el.getAttribute?.("placeholder") || "");
  const ariaLabel = String(field.ariaLabel || el.getAttribute?.("aria-label") || "");
  const labelText = String(field.labelText || field.effectiveLabel || field.label || ariaLabel || "");
  const key = String(field.key || field.resolvedKey || field.inferredKey || "");
  const fieldId = String(
    field.fieldId ||
    `${tag || "field"}:${type}:${name || id || labelText || index}`
  );
  const signatureText = String(
    field.signatureText ||
    [labelText, name, id, placeholder, ariaLabel, key].filter(Boolean).join(" | ")
  );

  const { element: _legacyElement, ...rest } = field;
  return {
    ...rest,
    el,
    tag,
    type,
    name,
    id,
    placeholder,
    ariaLabel,
    labelText,
    fieldId,
    signatureText
  };
}

// ── Correction observer ───────────────────────────────────────────────────────
// Watches a filled element for 30 s. If the user edits the value, the
// correction is forwarded to the background to be stored as a learned override.
const CORRECTION_WINDOW_MS = 30_000;

function watchForCorrection(el, hostname, sig, profileKey) {
  const originalValue = el.value;

  const timer = setTimeout(() => {
    el.removeEventListener("change", onChange);
  }, CORRECTION_WINDOW_MS);

  function onChange() {
    clearTimeout(timer);
    el.removeEventListener("change", onChange);
    const correctedValue = el.value;
    if (correctedValue !== originalValue) {
      chrome.runtime.sendMessage({
        type: "FP_BG",
        action: "SAVE_OVERRIDE",
        payload: { hostname, fieldSignature: sig, profileKey, value: correctedValue }
      }).catch(() => {});
      console.log(`[FormPilot] learned correction for ${profileKey}`);
    }
  }

  el.addEventListener("change", onChange);
}

// ── AI fill helpers ───────────────────────────────────────────────────────────

const AI_SKIP_TERMS = ["password", "ssn", "social", "captcha", "recaptcha"];
const AI_SKIP_QUESTION_TERMS = ["rating", "rate", "stars"];

async function getAIConfig() {
  try {
    const res = await chrome.runtime.sendMessage({
      type: "FP_BG",
      action: BG_ACTIONS.GET_AI_CONFIG
    });
    return res?.ok ? (res.config || null) : null;
  } catch {
    return null;
  }
}

function normalizeOptionText(value) {
  return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
}

const COUNTRY_ALIASES = {
  usa: "United States of America",
  us: "United States of America",
  "united states": "United States of America",
  "u.s.": "United States of America",
  "u.s.a.": "United States of America",
  "u.s.a": "United States of America",
  america: "United States of America",
  uk: "United Kingdom",
  "great britain": "United Kingdom",
  uae: "United Arab Emirates",
  emirates: "United Arab Emirates",
  india: "India"
};

const STATE_ALIASES = {
  ca: "California",
  california: "California",
  ny: "New York",
  "new york": "New York",
  tx: "Texas",
  texas: "Texas",
  wa: "Washington",
  fl: "Florida",
  il: "Illinois",
  pa: "Pennsylvania",
  oh: "Ohio",
  ga: "Georgia",
  nc: "North Carolina",
  mi: "Michigan",
  nj: "New Jersey",
  va: "Virginia",
  az: "Arizona",
  ma: "Massachusetts",
  co: "Colorado",
  tn: "Tennessee"
};

const PHONE_TYPE_ALIASES = {
  mobile: "Mobile",
  cell: "Mobile",
  cellular: "Mobile",
  "cell phone": "Mobile",
  iphone: "Mobile",
  android: "Mobile",
  smartphone: "Mobile",
  work: "Work",
  office: "Work",
  business: "Work",
  home: "Personal",
  personal: "Personal",
  landline: "Personal"
};

function resolveAlias(value, options) {
  if (!value || !options?.length) return null;

  const lower = String(value).toLowerCase().trim();

  const resolved = COUNTRY_ALIASES[lower] || STATE_ALIASES[lower] || PHONE_TYPE_ALIASES[lower] || null;

  if (!resolved) return null;

  const exact = options.find((o) =>
    String(o).toLowerCase().trim() === resolved.toLowerCase().trim()
  );
  if (exact) return exact;

  const startsWith = options.find((o) =>
    String(o).toLowerCase().trim().startsWith(resolved.toLowerCase().trim())
  );
  if (startsWith) return startsWith;

  const contains = options.find((o) =>
    String(o).toLowerCase().includes(resolved.toLowerCase())
  );
  if (contains) return contains;

  return null;
}

function isPlaceholderOption(option) {
  const text = String(option?.text || option?.textContent || "").trim().toLowerCase();
  const value = String(option?.value || "").trim().toLowerCase();
  if (!text && !value) return true;
  if (["--", "select...", "please select"].includes(text)) return true;
  if (text.startsWith("select ") && !value) return true;
  return false;
}

function applyOption(el, option) {
  if (!el || !option) return false;
  const nextValue = String(option.value ?? "");
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement?.prototype || {}, "value")?.set;
  if (setter) setter.call(el, nextValue);
  else el.value = nextValue;

  el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  return true;
}

function selectOptionByText(el, text) {
  if (!el || !text) return false;
  const normalizedText = normalizeOptionText(text);
  const options = Array.from(el.options || []);
  if (options.length === 0) return false;

  let matched = options.find((option) =>
    normalizeOptionText(option?.text || option?.textContent || "") === normalizedText
  );
  if (!matched) {
    matched = options.find((option) =>
      normalizeOptionText(option?.text || option?.textContent || "").startsWith(normalizedText)
    );
  }
  if (!matched) {
    matched = options.find((option) =>
      normalizeOptionText(option?.text || option?.textContent || "").includes(normalizedText)
    );
  }

  if (!matched) return false;
  return applyOption(el, matched);
}

function selectPhoneCode(profileValue, options) {
  if (!options?.length) return null;

  const valueText = String(profileValue || "").trim();
  const isUS = !valueText ||
    /^\+?1/.test(valueText) ||
    /^(\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4})$/.test(valueText);

  if (isUS) {
    const usOption = options.find((o) => {
      const lower = String(o).toLowerCase();
      return (
        lower.includes("united states") &&
        lower.includes("+1") &&
        !lower.includes("samoa") &&
        !lower.includes("minor") &&
        !lower.includes("outlying")
      );
    });
    if (usOption) return usOption;
  }

  const match = options.find((o) => String(o).includes(String(profileValue || "")));
  if (match) return match;

  return null;
}

function looksLikePhoneNumber(value) {
  return /^[\+\d\s\-\(\)]{7,}$/.test(String(value || "").trim());
}

function isUnitedStatesHint(value) {
  const text = normalizeOptionText(value);
  if (!text) return false;
  if (["usa", "us", "u.s.", "u.s.a", "u.s.a.", "united states", "america"].includes(text)) {
    return true;
  }
  return /\+1/.test(text) || /united states/.test(text);
}

function findCountryPhoneCodeOption(options, value) {
  if (!isUnitedStatesHint(value)) return null;
  return options.find((opt) => {
    const text = normalizeOptionText(opt?.text || opt?.textContent || "");
    if (!text) return false;
    if (text.includes("american samoa")) return false;
    if (text.includes("(+1)") && text.includes("united states")) return true;
    if (text.includes("united states") && text.includes("+1")) return true;
    return false;
  }) || null;
}

function findMatchingOption(options, value, fieldLabel = "") {
  const normalizedValue = normalizeOptionText(value);
  if (!normalizedValue) return null;
  const label = normalizeOptionText(fieldLabel);

  if (/country phone code|country code/.test(label)) {
    const usCodeMatch = findCountryPhoneCodeOption(options, value);
    if (usCodeMatch) return usCodeMatch;
  }

  let match = options.find((o) =>
    normalizeOptionText(o.value) === normalizedValue ||
    normalizeOptionText(o.text) === normalizedValue
  );
  if (match) return match;

  const aliasMatch = resolveAlias(
    value,
    options
      .map((o) => String(o?.text || o?.textContent || "").trim())
      .filter(Boolean)
  );
  if (aliasMatch) {
    match = options.find((o) => normalizeOptionText(o?.text || o?.textContent || "") === normalizeOptionText(aliasMatch));
    if (match) return match;
  }

  match = options.find((o) => normalizeOptionText(o.text).startsWith(normalizedValue));
  if (match) return match;

  const words = normalizedValue.split(/\s+/).filter((w) => w.length > 2);
  if (words.length >= 2) {
    match = options.find((o) => {
      const text = normalizeOptionText(o.text);
      return words.every((w) => text.includes(w));
    });
    if (match) return match;
  }

  return null;
}

function buildDropdownPrompt(fieldLabel, options, suggestedValue, profile) {
  const f = profile?.fields && typeof profile.fields === "object"
    ? profile.fields
    : (profile || {});

  const profileSnippet = [
    f.firstName && `Name: ${f.firstName}`,
    f.locationCity && f.locationState
      ? `Location: ${f.locationCity}, ${f.locationState}`
      : (f.city && f.state ? `Location: ${f.city}, ${f.state}` : ""),
    f.workAuthUS && `Work auth: ${f.workAuthUS}`,
    f.currentTitle && `Title: ${f.currentTitle}`,
    f.education?.[0]?.major && `Major: ${f.education[0].major}`,
    f.hearAboutUs && `Heard about jobs via: ${f.hearAboutUs}`,
    f.country && `Country: ${f.country}`
  ].filter(Boolean).join("\n");

  return `You are filling a job application form dropdown.

CANDIDATE:
${profileSnippet || "No profile context provided."}

DROPDOWN FIELD: "${String(fieldLabel || "Unknown field").trim()}"

AVAILABLE OPTIONS (pick exactly one):
${options.map((o, i) => `${i + 1}. ${o}`).join("\n")}

${suggestedValue
    ? `HINT: The value to fill is roughly "${String(suggestedValue).trim()}"`
    : ""}

RULES:
- Reply with ONLY the exact option text
- Copy it exactly as shown above
- Pick the most appropriate option for this candidate
- For country fields: pick United States or USA variant unless profile says otherwise
- For "how did you hear": pick LinkedIn or Social Media variant
- For phone country code: pick +1 or United States
- For yes/no: use profile context
- If truly unclear: reply __SKIP__

ANSWER:`;
}

function stripChoiceNoise(text) {
  return String(text || "")
    .replace(/^[\d.)\s]+/, "")
    .replace(/^["'`]|["'`]$/g, "")
    .replace(/^answer\s*:\s*/i, "")
    .trim();
}

async function callAIForDropdown(prompt) {
  const config = await getAIConfig();
  if (!config?.key) return null;

  const result = await chrome.runtime.sendMessage({
    type: "FP_BG",
    action: BG_ACTIONS.AI_COMPLETE,
    payload: { prompt }
  });

  const answer = stripChoiceNoise(result?.result?.answer || "");
  if (!answer || answer === "__SKIP__") return null;
  return answer;
}

function resolveFieldValue(fieldLabel, profile, settings = {}) {
  const field = {
    labelText: String(fieldLabel || ""),
    placeholder: String(fieldLabel || ""),
    name: String(fieldLabel || "")
  };
  const { key } = resolveKeyWithConfidence(field);
  if (!key) return null;

  const profileData = profile?.fields && typeof profile.fields === "object"
    ? profile.fields
    : (profile || {});
  return getValueForKey(key, profileData, settings);
}

async function fillSelect(el, resolvedValue, profile, fieldLabel, aiEnabled) {
  if (!el?.options || el.options.length === 0) return false;

  const options = Array.from(el.options).filter((o) => !isPlaceholderOption(o));
  if (options.length === 0) return false;

  const optionTexts = options
    .map((o) => String(o.text || o.textContent || "").trim())
    .filter(Boolean);
  const label = String(fieldLabel || "");
  const isPhoneCodeField = /country.*phone.*code|phone.*country.*code|country.*code|dialing.*code|phone.*code/i.test(label);
  const isDeviceTypeField = /phone.*device.*type|device.*type|phone.*type|type.*phone/i.test(label);
  const profileData = profile?.fields && typeof profile.fields === "object"
    ? profile.fields
    : (profile || {});
  const profilePhone = profileData.phone || profileData.phoneNumber || "";

  if (isPhoneCodeField) {
    const selected = selectPhoneCode(profilePhone, optionTexts);
    if (selected) {
      return selectOptionByText(el, selected);
    }
  }

  if (isDeviceTypeField) {
    const mobileOption = optionTexts.find((o) => String(o).toLowerCase().includes("mobile"));
    if (mobileOption) {
      return selectOptionByText(el, mobileOption);
    }
  }

  if (looksLikePhoneNumber(resolvedValue) && !isPhoneCodeField) {
    const aliased = resolveAlias("mobile", optionTexts);
    if (aliased) {
      return selectOptionByText(el, aliased);
    }
    return false;
  }

  if (resolvedValue != null && String(resolvedValue).trim() !== "") {
    const aliasResolved = resolveAlias(resolvedValue, optionTexts);
    if (aliasResolved) {
      return selectOptionByText(el, aliasResolved);
    }

    let match = findMatchingOption(options, resolvedValue, fieldLabel);
    if (match) return applyOption(el, match);

    const normalized = normalizeSelectValue(el, resolvedValue);
    if (normalized !== null) {
      match = options.find((o) => String(o.value) === String(normalized));
      if (match) return applyOption(el, match);
    }
  }

  if (!aiEnabled) return false;

  const aiOptionTexts = optionTexts.slice(0, 50);
  if (aiOptionTexts.length === 0) return false;

  const prompt = buildDropdownPrompt(fieldLabel, aiOptionTexts, resolvedValue, profile);
  try {
    const aiChoice = await withTimeout(callAIForDropdown(prompt), 4000, null);
    if (!aiChoice) return false;

    const normalizedChoice = normalizeOptionText(aiChoice);
    let chosen = options.find((o) => normalizeOptionText(o.text) === normalizedChoice);
    if (!chosen) {
      chosen = options.find((o) => normalizeOptionText(o.text).startsWith(normalizedChoice));
    }
    if (!chosen) {
      chosen = findMatchingOption(options, aiChoice, fieldLabel);
    }
    if (!chosen) return false;

    const ok = applyOption(el, chosen);
    if (ok) {
      console.log("[FP] AI picked dropdown:", fieldLabel || el.name || el.id || "field", "->", chosen.text);
    }
    return ok;
  } catch (err) {
    console.warn("[FP] Dropdown AI err:", err?.message || err);
    return false;
  }
}

function isVisibleNode(el) {
  if (!(el instanceof Element)) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity || "1") === 0) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 || rect.height > 0;
}

function matchesOptionText(optionText, choiceText) {
  const optionNorm = normalizeOptionText(optionText);
  const choiceNorm = normalizeOptionText(choiceText);
  if (!optionNorm || !choiceNorm) return false;
  if (optionNorm === choiceNorm) return true;
  if (optionNorm.startsWith(choiceNorm)) return true;
  if (choiceNorm.startsWith(optionNorm)) return true;

  const words = choiceNorm.split(/\s+/).filter((w) => w.length > 2);
  if (words.length >= 2) {
    return words.every((w) => optionNorm.includes(w));
  }
  return false;
}

function clickCustomOption(el) {
  if (!(el instanceof HTMLElement)) return false;
  el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  el.click();
  el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
  return true;
}

function isCustomDropdownElement(el) {
  if (!(el instanceof Element)) return false;
  const tag = (el.tagName || "").toLowerCase();
  if (tag === "select") return false;
  if (el.getAttribute("role") === "combobox" || el.getAttribute("role") === "listbox") return true;
  if (el.getAttribute("aria-haspopup") === "listbox") return true;
  if (el.classList.contains("dropdown")) return true;
  if (el.hasAttribute("data-value")) return true;
  return false;
}

async function fillCustomDropdown(
  el,
  profile,
  fieldLabel,
  aiEnabled,
  suggestedValue = null,
  settings = {}
) {
  if (!isCustomDropdownElement(el)) return false;

  try {
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    if (typeof el.click === "function") el.click();
  } catch {
    // Continue and try reading options.
  }

  await new Promise((resolve) => setTimeout(resolve, 300));

  const selectors = [
    "[role='option']",
    "[role='listbox'] [aria-selected]",
    ".dropdown-menu li",
    ".select-options li",
    "[data-value]",
    "[aria-haspopup='listbox'] li"
  ];

  let optionEls = [];
  for (const selector of selectors) {
    optionEls = Array.from(document.querySelectorAll(selector))
      .filter((node) => node !== el)
      .filter(isVisibleNode)
      .filter((node) => String(node.textContent || "").trim().length > 0);
    if (optionEls.length > 0) break;
  }

  if (optionEls.length === 0) {
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    document.body.click();
    return false;
  }

  const optionTexts = optionEls
    .map((node) => String(node.textContent || "").trim())
    .filter(Boolean)
    .slice(0, 50);
  if (optionTexts.length === 0) {
    document.body.click();
    return false;
  }

  const pickAndClick = (choice) => {
    const target = optionEls.find((node) => matchesOptionText(node.textContent, choice));
    if (!target) return false;
    return clickCustomOption(target);
  };

  if (suggestedValue && pickAndClick(suggestedValue)) {
    console.log("[FP] Custom dropdown:", fieldLabel || "field", "->", String(suggestedValue).trim());
    return true;
  }

  if (!aiEnabled) {
    document.body.click();
    return false;
  }

  const resolvedValue = suggestedValue ?? resolveFieldValue(fieldLabel, profile, settings);
  const prompt = buildDropdownPrompt(fieldLabel, optionTexts, resolvedValue, profile);
  const aiChoice = await withTimeout(callAIForDropdown(prompt), 4000, null);
  if (!aiChoice) {
    document.body.click();
    return false;
  }

  const ok = pickAndClick(aiChoice);
  if (!ok) {
    document.body.click();
    return false;
  }

  console.log("[FP] Custom dropdown:", fieldLabel || "field", "->", aiChoice);
  return true;
}

function dispatchInputEvents(el, includeKeyboard = false) {
  const events = [
    new Event("input", { bubbles: true, composed: true }),
    new Event("change", { bubbles: true, composed: true })
  ];

  if (includeKeyboard) {
    events.push(
      new KeyboardEvent("keydown", { bubbles: true }),
      new KeyboardEvent("keyup", { bubbles: true })
    );
  }

  for (const evt of events) {
    el.dispatchEvent(evt);
  }
}

function simulateTyping(el, text) {
  const str = String(text ?? "");
  if (!str) return false;
  try {
    el.focus?.();
    if ("value" in el) {
      el.value = "";
      el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      for (const ch of str) {
        el.value += ch;
        el.dispatchEvent(new KeyboardEvent("keypress", { key: ch, bubbles: true }));
        el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      }
      el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    } else if (el.isContentEditable) {
      el.textContent = str;
      el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    }
    el.blur?.();
    return (el.value === str) || (String(el.textContent || "").trim() === str);
  } catch {
    return false;
  }
}

function fillTextField(el, value) {
  const str = String(value ?? "");
  if (!str) return false;

  try {
    el.focus?.();
  } catch {
    // ignore
  }

  if (el.isContentEditable) {
    el.textContent = str;
    el.innerHTML = str;
    dispatchInputEvents(el, true);
    el.dispatchEvent(new Event("blur", { bubbles: true, composed: true }));
    return String(el.textContent || "").trim() === str;
  }

  try {
    if ("value" in el) {
      el.value = str;
    }

    const proto = Object.getPrototypeOf(el);
    const nativeSetter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (nativeSetter) {
      nativeSetter.call(el, str);
    }

    dispatchInputEvents(el, true);
    el.dispatchEvent(new Event("blur", { bubbles: true, composed: true }));

    const took = ("value" in el && el.value === str) || String(el.textContent || "").trim() === str;
    if (took) return true;
    return simulateTyping(el, str);
  } catch {
    return false;
  }
}

function fillCheckbox(el, value) {
  const lower = String(value ?? "").toLowerCase().trim();
  const shouldCheck = lower === "true" || lower === "yes" || lower === "1" || value === true || value === 1;
  el.checked = shouldCheck;
  dispatchInputEvents(el);
  return true;
}

function fillRadioGroup(el, value, field = {}) {
  const doc = el?.ownerDocument || document;
  const name = String(el?.name || field?.name || "").trim();
  const radios = name
    ? Array.from(doc.querySelectorAll(`input[type='radio'][name="${name.replace(/"/g, '\\"')}"]`))
    : [el].filter(Boolean);
  if (radios.length === 0) return false;

  const wanted = String(value ?? "").toLowerCase().trim();
  const labels = radios.map((radio) => {
    const label = radio.id ? doc.querySelector(`label[for="${radio.id}"]`) : null;
    return String(label?.textContent || radio.value || "").toLowerCase().trim();
  });

  const idx = labels.findIndex((txt, i) => {
    const val = String(radios[i].value || "").toLowerCase().trim();
    return txt.includes(wanted) || val.includes(wanted) || wanted.includes(txt) || wanted.includes(val);
  });
  const target = idx >= 0 ? radios[idx] : null;
  if (!target) return false;

  target.checked = true;
  try { target.click(); } catch { /* ignore */ }
  dispatchInputEvents(target);
  return true;
}

function fillDateField(el, value) {
  if (value == null || value === "") return false;
  const raw = String(value).trim();
  if (!raw) return false;

  let date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    return fillTextField(el, raw);
  }

  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const formats = [
    `${y}-${m}-${d}`,
    `${m}/${d}/${y}`,
    `${m}-${d}-${y}`,
    `${d}/${m}/${y}`
  ];

  for (const fmt of formats) {
    try {
      el.value = fmt;
      dispatchInputEvents(el);
      if (String(el.value || "").trim()) return true;
    } catch {
      // try next format
    }
  }
  return fillTextField(el, raw);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getFieldError(el) {
  if (!(el instanceof Element)) return "";
  if (el.getAttribute("aria-invalid") === "true") {
    const ariaMsg = String(
      el.getAttribute("aria-errormessage") ||
      el.getAttribute("data-error") ||
      ""
    ).trim();
    if (ariaMsg) return ariaMsg;
  }

  const wrappers = [
    el.closest("label"),
    el.closest("[role='group']"),
    el.closest("fieldset"),
    el.parentElement,
    el.parentElement?.parentElement
  ].filter(Boolean);
  for (const root of wrappers) {
    const msgEl = root?.querySelector?.(
      "[class*='error'],[class*='invalid'],[class*='help-text'],[class*='field-message'],[role='alert']"
    );
    const text = String(msgEl?.textContent || "").trim();
    if (text) return text;
  }
  return "";
}

function findNearestLabel(el) {
  if (!(el instanceof Element)) return "";
  const aria = String(el.getAttribute("aria-label") || "").trim();
  if (aria) return aria;
  const id = String(el.getAttribute("id") || "").trim();
  if (id) {
    const label = document.querySelector(`label[for="${CSS.escape(id)}"]`);
    const txt = String(label?.textContent || "").trim();
    if (txt) return txt;
  }
  const wrapping = el.closest("label");
  if (wrapping) {
    const txt = String(wrapping.textContent || "").trim();
    if (txt) return txt;
  }
  const fallback = String(el.getAttribute("name") || el.getAttribute("placeholder") || "").trim();
  return fallback;
}

async function fillDetectedField(field, value, context = {}) {
  const el = field?.el;
  if (!el || value == null || value === "") return false;

  const profile = context.profile || {};
  const aiEnabled = Boolean(context.aiEnabled);
  const label = String(field?.labelText || field?.label || field?.placeholder || field?.name || "").trim();
  const role = String(el.getAttribute?.("role") || "").toLowerCase();
  const type = String(field?.type || el.getAttribute?.("type") || "").toLowerCase();
  const tag = String(field?.tag || el.tagName || "").toLowerCase();
  const isDateLike = type === "date" || type === "month" || /date/.test(label.toLowerCase());

  if (field?.isFileUpload || type === "file") {
    return fillFileInput(el);
  }
  if (field?.isCheckbox || type === "checkbox" || role === "checkbox") {
    return fillCheckbox(el, value);
  }
  if (field?.isRadio || type === "radio" || role === "radio") {
    return fillRadioGroup(el, value, field);
  }
  if (field?.isSelect || tag === "select") {
    return fillSelect(el, value, profile, label, aiEnabled);
  }
  if (field?.isCustom || role === "combobox" || role === "listbox") {
    const customFilled = await fillCustomDropdown(el, profile, label, aiEnabled, value, context.settings || {});
    if (customFilled) return true;
  }
  if (isDateLike) {
    return fillDateField(el, value);
  }
  return fillTextField(el, value);
}

async function fillFieldWithStrategies(field, value, context = {}) {
  if (!field?.el) return false;

  const fillFn = typeof context.fillFn === "function" ? context.fillFn : fillField;
  const profile = context.profile || {};
  const aiEnabled = Boolean(context.aiEnabled);
  const settings = context.settings || {};
  const label = String(
    field.labelText ||
    field.placeholder ||
    field.name ||
    field.id ||
    field.fieldId ||
    "Unknown field"
  ).trim();
  const tag = (field.el.tagName || "").toLowerCase();

  if (tag === "select") {
    const selectFilled = await fillSelect(field.el, value, profile, label, aiEnabled);
    if (selectFilled) return true;
  }

  const universalFilled = await fillDetectedField(field, value, context);
  if (universalFilled) return true;

  let filled = false;
  try {
    filled = await Promise.resolve(fillFn(field.el, value, field));
  } catch {
    filled = false;
  }
  if (filled) return true;

  return fillCustomDropdown(field.el, profile, label, aiEnabled, value, settings);
}

export async function fillAndVerify(field, value, context = {}) {
  if (!field?.el) {
    return { success: false, actual: "", error: "Field not found" };
  }
  const ok = await fillFieldWithStrategies(field, value, context);
  await sleep(150);

  const el = field.el;
  const actual = String(
    el.value ??
    el.textContent ??
    el.getAttribute?.("value") ??
    ""
  ).trim();
  const expected = String(value ?? "").trim();
  const expectedPrefix = expected.toLowerCase().slice(0, 10);

  let success = Boolean(ok);
  if (expectedPrefix) {
    const actualLower = actual.toLowerCase();
    success = success && (
      actualLower.includes(expectedPrefix) ||
      String(el.getAttribute("aria-checked") || "").toLowerCase() === "true" ||
      Boolean(el.checked)
    );
  }

  const fieldType = String(field.type || "").toLowerCase();
  if (!success && fieldType === "text") {
    const typed = simulateTyping(el, expected);
    await sleep(150);
    if (typed) {
      success = true;
    }
  }

  const error = getFieldError(el);
  if (error) {
    success = false;
  }

  return {
    success,
    actual: String(el.value ?? el.textContent ?? "").trim(),
    error: error || null
  };
}

export function scanPageErrors() {
  const errorSelectors = [
    "[aria-invalid='true']",
    ".error-message",
    ".field-error",
    "[class*='--error']",
    "[class*='invalid']",
    ".help-block.error",
    "[role='alert']"
  ];

  const errors = [];
  for (const selector of errorSelectors) {
    document.querySelectorAll(selector).forEach((el) => {
      const msg = String(el.textContent || "").trim();
      if (!msg || msg.length <= 2) return;
      errors.push({
        message: msg,
        field: findNearestLabel(el)
      });
    });
  }

  return [...new Set(errors.map((item) => item.message))].slice(0, 5);
}

function shouldTryAIForField(field, resolvedKey = "") {
  const key = String(
    resolvedKey ||
    field?.key ||
    field?.fieldKey ||
    field?.name ||
    field?.id ||
    ""
  ).toLowerCase();
  const label = String(
    field?.labelText ||
    field?.placeholder ||
    field?.ariaLabel ||
    field?.fieldId ||
    ""
  ).toLowerCase();
  const type = String(field?.type || "").toLowerCase();

  if (type === "file" || type === "hidden") return false;
  if (AI_SKIP_TERMS.some((term) => key.includes(term) || label.includes(term))) return false;
  if (AI_SKIP_QUESTION_TERMS.some((term) => key.includes(term) || label.includes(term))) return false;
  return true;
}

function withTimeout(promise, ms, fallback = null) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(fallback), ms))
  ]);
}

async function getResumeFile() {
  try {
    const res = await chrome.runtime.sendMessage({
      type: "FP_BG",
      action: BG_ACTIONS.GET_RESUME_FILE
    });
    return res?.ok ? res : null;
  } catch {
    return null;
  }
}

function dataUrlToBlob(dataUrl) {
  const raw = String(dataUrl || "");
  const match = raw.match(/^data:([^;,]+)?(?:;charset=[^;,]+)?;base64,(.+)$/i);
  if (!match) return null;
  const mime = match[1] || "application/octet-stream";
  const b64 = match[2] || "";
  try {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

function isResumeUploadField(field) {
  const fieldKey = String(field?.key || field?.resolvedKey || "").toLowerCase();
  if (fieldKey.includes("resumefile")) return true;

  const label = String(
    field?.labelText ||
    field?.placeholder ||
    field?.ariaLabel ||
    ""
  ).toLowerCase();
  const name = String(field?.el?.name || field?.name || "").toLowerCase();
  const id = String(field?.el?.id || field?.id || "").toLowerCase();
  const accept = String(field?.el?.accept || "").toLowerCase();
  return (
    /resume|cv|curriculum/i.test(label) ||
    /resume|cv/i.test(name) ||
    /resume|cv/i.test(id) ||
    /resume|cv/i.test(accept)
  );
}

async function fillFileInput(el) {
  const resume = await getResumeFile();
  if (!resume?.resumeFileData) {
    console.warn("[FP] No resume file stored in profile");
    return false;
  }

  const base64 = resume.resumeFileData;
  const fileName = resume.resumeFileName || "resume.pdf";
  const fileType = resume.resumeFileType || "application/pdf";

  try {
    let blob = null;
    try {
      const response = await fetch(base64);
      blob = await response.blob();
    } catch {
      blob = dataUrlToBlob(base64);
    }
    if (!blob) return false;

    const file = new File(
      [blob],
      fileName,
      { type: fileType, lastModified: Date.now() }
    );

    let filesValue = null;
    if (typeof DataTransfer !== "undefined") {
      const dt = new DataTransfer();
      dt.items.add(file);
      filesValue = dt.files;
      try {
        el.files = dt.files;
      } catch {
        Object.defineProperty(el, "files", {
          configurable: true,
          value: dt.files
        });
      }
    } else {
      filesValue = [file];
      Object.defineProperty(el, "files", {
        configurable: true,
        value: filesValue
      });
    }

    el.setAttribute("data-formpilot-filled", "resumeFile");
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new CustomEvent("filechange", {
      bubbles: true,
      detail: { files: filesValue }
    }));

    console.log("[FP] Resume uploaded:", fileName, "size:", blob.size);
    return true;
  } catch (err) {
    console.error("[FP] File upload failed:", err?.message || err);
    return false;
  }
}

async function findAndFillHiddenResume(profile) {
  const profileData =
    profile && typeof profile.fields === "object" ? profile.fields : profile || {};
  if (!profileData?.resumeFileName && !profileData?.resumeUploadedAt && !profileData?.resumeFileSize) {
    return false;
  }

  const allFileInputs = Array.from(document.querySelectorAll("input[type='file']"));
  console.log("[FP] File inputs found:", allFileInputs.length);

  for (const input of allFileInputs) {
    if (!input || input.disabled) continue;
    if (input.hasAttribute("data-formpilot-filled")) continue;

    const context = [
      input.name,
      input.id,
      input.accept,
      input.closest("div,section,label")?.textContent?.substring(0, 100)
    ].join(" ").toLowerCase();

    const isResume = /resume|cv|curriculum|upload/i.test(context);
    if (!isResume && allFileInputs.length !== 1) continue;

    const ok = await fillFileInput(input);
    if (ok) return true;
  }
  return false;
}

function _sanitizeAIAnswer(answer, label = "") {
  const raw = String(answer ?? "").trim();
  if (!raw) return "";

  // Reject obvious structured payloads that should never be placed into fields.
  if (
    raw.startsWith("{") ||
    raw.startsWith("[") ||
    /"answer"\s*:|"confidence"\s*:|"reasoning"\s*:/i.test(raw)
  ) {
    return "";
  }

  // Reject no-data style model explanations.
  if (
    /does not contain|don't have|do not have|not available|unknown|n\/a/i.test(raw)
  ) {
    return "";
  }

  // Guard against long explanatory text in compact fields like Address Line 2.
  const compactField = /\baddress line 2\b|\bapt\b|\bsuite\b|\bunit\b/i.test(label);
  if (compactField && raw.length > 40) return "";

  return raw;
}


// ── Group fill helpers ────────────────────────────────────────────────────────

const YES_VARIANTS = new Set(["yes", "true", "1", "y", "on", "agree", "accept", "i do", "correct"]);
const NO_VARIANTS  = new Set(["no", "false", "0", "n", "off", "disagree", "decline", "i do not"]);

/**
 * Picks the best radio option for a given profile value.
 * For yesno fields: maps boolean/truthy to "Yes" variants, falsy to "No".
 * For choice fields: fuzzy-matches option labels against the value string.
 *
 * @param {import("../shared/scanner.js").FieldGroup} group
 * @param {*} value  - Profile value (boolean, string, number).
 * @param {"yesno"|"choice"} answerType
 * @returns {HTMLElement|null}
 */
function pickRadioOption(group, value, answerType) {
  const strVal = String(value).toLowerCase().trim();

  if (answerType === "yesno") {
    const wantYes = YES_VARIANTS.has(strVal) || strVal === "true" || value === true || value === 1;
    for (let i = 0; i < group.elements.length; i++) {
      const label = (group.options[i] || "").toLowerCase().trim();
      if (wantYes && YES_VARIANTS.has(label)) return group.elements[i];
      if (!wantYes && NO_VARIANTS.has(label))  return group.elements[i];
    }
    // Fallback: first option for yes, last for no
    return wantYes ? group.elements[0] : group.elements[group.elements.length - 1];
  }

  // choice: fuzzy match value against option labels
  for (let i = 0; i < group.elements.length; i++) {
    const label = (group.options[i] || "").toLowerCase().trim();
    if (label === strVal || label.includes(strVal) || strVal.includes(label)) {
      return group.elements[i];
    }
  }
  return null;
}

/**
 * Picks checkbox elements to check for a given profile value.
 * If value is boolean true → check all. If false → none.
 * If value is a string or array → check options whose label matches.
 *
 * @param {import("../shared/scanner.js").FieldGroup} group
 * @param {*} value
 * @param {"yesno"|"choice"} answerType
 * @returns {HTMLElement[]}
 */
function pickCheckboxOptions(group, value, answerType) {
  if (answerType === "yesno") {
    const strVal = String(value).toLowerCase().trim();
    const wantCheck = YES_VARIANTS.has(strVal) || value === true || value === 1;
    return wantCheck ? [...group.elements] : [];
  }

  // choice: value may be a comma-separated string or an array
  const wanted = Array.isArray(value)
    ? value.map((v) => String(v).toLowerCase().trim())
    : String(value).toLowerCase().split(/[,;]/).map((v) => v.trim()).filter(Boolean);

  const result = [];
  for (let i = 0; i < group.elements.length; i++) {
    const label = (group.options[i] || "").toLowerCase().trim();
    if (wanted.some((w) => label === w || label.includes(w) || w.includes(label))) {
      result.push(group.elements[i]);
    }
  }
  return result;
}

/**
 * @typedef {object} FillResult
 * @property {Array<{fieldId:string, key:string}>}                    filled
 * @property {Array<{fieldId:string, reason:string, key?:string}>}    skipped
 * @property {Array<{fieldId:string, reason:string}>}                 blocked
 */

/**
 * Scans the page, resolves profile keys for each field, and fills them.
 *
 * ATS-specific behaviour is provided by adapters (src/adapters/). When an
 * adapter matches the current hostname it may supply:
 *   - scanFields: custom field discovery (e.g. data-automation-id on Workday)
 *   - fillField:  custom value injection (e.g. native setter on React inputs)
 *   - afterFill:  post-fill hook (e.g. advance multi-step form on Lever)
 *
 * The profile argument is either the full profile object
 * (`{ id, name, fields: {...} }`) or a pre-flattened fields object.
 * The function unwraps `.fields` automatically when present.
 *
 * @param {object} profile  - Active profile (or its fields object).
 * @param {object} settings - Extension settings ({ autoFillEEO, consentEnabled, ... }).
 * @returns {Promise<FillResult>}
 */
export async function runFill(profile, settings = {}, rules = []) {
  const startedAt = Date.now();
  document.dispatchEvent(new CustomEvent("formpilot:state", { detail: "scanning" }));

  try {
    clearAICache();
  } catch {
    // Cache is best-effort only.
  }

  let aiEnabled = false;
  let aiConfig = null;
  try {
    aiConfig = await withTimeout(getAIConfig(), 3000, null);
    aiEnabled = Boolean(
      aiConfig?.key ||
      (settings?.aiProvider && settings.aiProvider !== "none")
    );
  } catch (e) {
    console.warn("[FP] AI config error:", e?.message || e);
    aiEnabled = Boolean(settings?.aiProvider && settings.aiProvider !== "none");
  }

  const profileData =
    profile && typeof profile.fields === "object" ? profile.fields : profile || {};
  const jobContext = extractJobContext();
  let hiddenResumeUploaded = false;
  const hasResumeDataHint = Boolean(
    profileData?.resumeFileName ||
    profileData?.resumeUploadedAt ||
    profileData?.resumeFileSize
  );
  if (hasResumeDataHint) {
    try {
      hiddenResumeUploaded = await findAndFillHiddenResume(profile);
      if (hiddenResumeUploaded) {
        console.log("[FP] Resume auto-uploaded");
      }
    } catch (err) {
      console.warn("[FP] Hidden resume upload attempt failed:", err?.message || err);
      hiddenResumeUploaded = false;
    }
  }

  const hostname = typeof window !== "undefined" ? window.location.hostname : "";
  const adapter = getAdapter(hostname);
  const universalFields = scanAllFields(document);
  const adapterFields = adapter?.scanFields ? adapter.scanFields(document) : [];
  const rawFields = [
    ...(Array.isArray(universalFields) ? universalFields : []),
    ...(Array.isArray(adapterFields) ? adapterFields : [])
  ];
  const seenElements = new WeakSet();
  const fields = (Array.isArray(rawFields) ? rawFields : [])
    .map((field, index) => normalizeField(field, index))
    .filter(Boolean)
    .filter((field) => {
      if (!field?.el || seenElements.has(field.el)) return false;
      seenElements.add(field.el);
      return true;
    });
  const fillFn = adapter?.fillField ?? fillField;
  console.log("[FP Fill] starting, fields:", fields.length, "aiEnabled:", aiEnabled);

  /** @type {Map<string, {profileKey:string, confirmedValue:string}>} */
  const overridesMap = new Map();
  try {
    const res = await chrome.runtime.sendMessage({
      type: "FP_BG",
      action: "GET_OVERRIDES",
      payload: { hostname }
    });
    if (res?.ok && Array.isArray(res.overrides)) {
      for (const o of res.overrides) overridesMap.set(o.fieldSignature, o);
    }
  } catch {
    // Overrides unavailable, continue without them.
  }

  /** @type {FillResult & { adapterUsed: string, aiFilledCount: number, profileFilledCount: number, aiPreviews: Array<{ fieldId: string, label: string, preview: string }> }} */
  const results = {
    filled: [],
    skipped: [],
    blocked: [],
    adapterUsed: adapter?.name ?? "Generic",
    aiFilledCount: 0,
    profileFilledCount: 0,
    fileUploadedCount: 0,
    aiPreviews: []
  };

  const filledIds = new Set();
  const pendingAIFill = [];
  const groups = scanGroups(document);
  let ruleResolvedCount = 0;

  const fieldLabel = (field = {}) => String(
    field.labelText ||
    field.label ||
    field.placeholder ||
    field.ariaLabel ||
    field.name ||
    field.id ||
    field.fieldId ||
    "Field"
  ).trim();

  const reportValue = (value) => {
    if (Array.isArray(value)) {
      return value.map((item) => String(item)).filter(Boolean).join(", ");
    }
    if (value === null || value === undefined) return "";
    return String(value);
  };

  const pushSkipped = (field, reason, key = null) => {
    const item = {
      fieldId: field.fieldId,
      reason,
      label: fieldLabel(field),
      type: String(field?.type || field?.tag || "").toLowerCase()
    };
    if (key) item.key = key;
    if (Array.isArray(field?.options) && field.options.length > 0) {
      item.options = field.options
        .slice(0, 10)
        .map((opt) => String(opt).trim())
        .filter(Boolean);
    }
    results.skipped.push(item);
  };

  const queueAI = (field, reason, key = null) => {
    pendingAIFill.push({ field, reason, key });
  };

  if (hiddenResumeUploaded) {
    results.fileUploadedCount += 1;
    results.filled.push({
      fieldId: "file:resume:hidden",
      key: "resumeFile",
      tier: "file",
      label: "Resume",
      value: "Uploaded"
    });
  }

  for (const field of fields) {
    if (filledIds.has(field.fieldId)) continue;
    if (field?.el?.hasAttribute("data-formpilot-filled")) {
      filledIds.add(field.fieldId);
      continue;
    }

    if (field.isFileUpload || field.type === "file" || field.el?.type === "file") {
      const isResume = isResumeUploadField(field);
      if (isResume) {
        const uploaded = await fillFileInput(field.el);
        if (uploaded) {
          field.el.setAttribute("data-formpilot-filled", "resumeFile");
          filledIds.add(field.fieldId);
          results.filled.push({
            fieldId: field.fieldId,
            key: "resumeFile",
            tier: "file",
            label: fieldLabel(field),
            value: "Uploaded"
          });
          results.fileUploadedCount += 1;
          continue;
        }
        results.blocked.push({ fieldId: field.fieldId, reason: "file upload" });
        pushSkipped(field, "resume_upload_manual", "resumeFile");
        continue;
      }
      results.blocked.push({ fieldId: field.fieldId, reason: "file upload" });
      pushSkipped(field, "file_upload_manual", field.key || null);
      continue;
    }

    const sensitivity = isSensitiveField(field);
    if (sensitivity.blocked) {
      results.blocked.push({ fieldId: field.fieldId, reason: sensitivity.reason });
      continue;
    }

    const sig = fieldSig(field);
    const learned = overridesMap.get(sig);
    if (learned) {
      const learnedValue = _sanitizeAIAnswer(learned.confirmedValue, field.labelText || field.name || "");
      if (!learnedValue) {
        pushSkipped(field, "invalid learned value", learned.profileKey);
        continue;
      }

      const learnedRuleType = checkRules(rules, learned.profileKey);
      if (learnedRuleType === "never_fill" || learnedRuleType === "always_skip") {
        pushSkipped(field, "privacy_rule", learned.profileKey);
        continue;
      }
      if (learnedRuleType === "always_ask") {
        pushSkipped(field, "rule_requires_confirmation", learned.profileKey);
        continue;
      }

      const learnedFilled = await fillFieldWithStrategies(field, learnedValue, {
        fillFn,
        profile,
        aiEnabled,
        settings
      });
      if (!learnedFilled) {
        pushSkipped(field, "unsupported element", learned.profileKey);
        continue;
      }

      field.el.setAttribute("data-formpilot-filled", learned.profileKey);
      filledIds.add(field.fieldId);
      results.filled.push({
        fieldId: field.fieldId,
        key: learned.profileKey,
        tier: "learned",
        label: fieldLabel(field),
        value: reportValue(learned.confirmedValue)
      });
      results.profileFilledCount += 1;
      ruleResolvedCount += 1;
      highlightField(field.el, 1.0);
      chrome.runtime.sendMessage({
        type: "FP_BG",
        action: BG_ACTIONS.MARK_OVERRIDE_APPLIED,
        payload: { hostname, fieldSignature: sig }
      }).catch(() => {});
      watchForCorrection(field.el, hostname, sig, learned.profileKey);
      continue;
    }

    const { key, confidence } = field.resolvedKey
      ? { key: field.resolvedKey, confidence: 1.0 }
      : resolveKeyWithConfidence(field);

    if (!key || confidence < MIN_CONFIDENCE) {
      const reason = key ? `low confidence (${confidence.toFixed(2)})` : "no key match";
      if (aiEnabled && shouldTryAIForField(field, key)) queueAI(field, reason, key || null);
      else pushSkipped(field, reason, key || null);
      continue;
    }

    const ruleType = checkRules(rules, key);
    if (ruleType === "never_fill" || ruleType === "always_skip") {
      pushSkipped(field, "privacy_rule", key);
      continue;
    }
    if (ruleType === "always_ask") {
      pushSkipped(field, "rule_requires_confirmation", key);
      continue;
    }

    const value = getValueForKey(key, profileData, settings);
    if (value == null || value === "") {
      if (aiEnabled && shouldTryAIForField(field, key)) queueAI(field, "no profile value", key);
      else pushSkipped(field, "no profile value", key);
      continue;
    }

    const filled = await fillFieldWithStrategies(field, value, {
      fillFn,
      profile,
      aiEnabled,
      settings
    });
    if (!filled) {
      if (aiEnabled && shouldTryAIForField(field, key)) queueAI(field, "unsupported element", key);
      else pushSkipped(field, "unsupported element", key);
      continue;
    }

    field.el.setAttribute("data-formpilot-filled", key);
    filledIds.add(field.fieldId);
    results.filled.push({
      fieldId: field.fieldId,
      key,
      confidence,
      tier: "profile",
      label: fieldLabel(field),
      value: reportValue(value)
    });
    results.profileFilledCount += 1;
    ruleResolvedCount += 1;
    highlightField(field.el, confidence);
    watchForCorrection(field.el, hostname, sig, key);
  }

  console.log("[FP Fill] rule resolved:", ruleResolvedCount, "/", fields.length);

  for (const group of groups) {
    const match = matchQuestionPattern(group.question);
    if (!match) continue;

    const value = getValueForKey(match.key, profileData, settings);
    if (value == null || value === "") continue;

    if (group.type === "radio-group") {
      const chosen = pickRadioOption(group, value, match.answerType);
      if (!chosen) {
        results.skipped.push({
          fieldId: `radio:${group.name}`,
          key: match.key,
          reason: "no matching option",
          label: String(group.question || match.key || "Radio group").trim(),
          type: "radio-group",
          options: Array.isArray(group.options) ? group.options.slice(0, 10) : []
        });
        continue;
      }

      chosen.click();
      chosen.setAttribute("data-formpilot-filled", match.key);
      highlightField(chosen, match.confidence);
      results.filled.push({
        fieldId: `radio:${group.name}`,
        key: match.key,
        confidence: match.confidence,
        tier: "group",
        label: String(group.question || match.key || "Radio group").trim(),
        value: reportValue(value)
      });
      results.profileFilledCount += 1;
      continue;
    }

    const checked = pickCheckboxOptions(group, value, match.answerType);
    for (const el of checked) {
      el.click();
      el.setAttribute("data-formpilot-filled", match.key);
      highlightField(el, match.confidence);
    }
    if (checked.length > 0) {
      results.filled.push({
        fieldId: `checkbox:${group.name}`,
        key: match.key,
        confidence: match.confidence,
        tier: "group",
        label: String(group.question || match.key || "Checkbox group").trim(),
        value: reportValue(value)
      });
      results.profileFilledCount += 1;
    } else {
      results.skipped.push({
        fieldId: `checkbox:${group.name}`,
        key: match.key,
        reason: "no matching option",
        label: String(group.question || match.key || "Checkbox group").trim(),
        type: "checkbox-group",
        options: Array.isArray(group.options) ? group.options.slice(0, 10) : []
      });
    }
  }

  let aiResolvedCount = 0;
  if (aiEnabled) {
    try {
      for (const candidate of pendingAIFill) {
        const field = candidate.field;
        if (filledIds.has(field.fieldId)) continue;
        if (!shouldTryAIForField(field, candidate.key || "")) {
          pushSkipped(field, candidate.reason, candidate.key);
          continue;
        }

        const label = String(field.labelText || field.placeholder || field.name || field.fieldId || "").trim();
        let aiValue = null;
        try {
          aiValue = await withTimeout(resolveWithAI(field, profile, jobContext), 5000, null);
        } catch (aiErr) {
          console.warn("[FP] AI resolver error:", aiErr?.message || aiErr);
          aiValue = null;
        }
        const safeAIValue = _sanitizeAIAnswer(aiValue, label);
        if (!safeAIValue) {
          pushSkipped(field, candidate.reason, candidate.key);
          continue;
        }

        const aiFilled = await fillFieldWithStrategies(field, safeAIValue, {
          fillFn,
          profile,
          aiEnabled,
          settings
        });
        if (!aiFilled) {
          pushSkipped(field, "unsupported element", candidate.key);
          continue;
        }

        const slug = (label || "field").slice(0, 20);
        const isTextarea = (field.el.tagName || "").toLowerCase() === "textarea";
        const tier = isTextarea ? "ai-text" : "ai";

        field.el.setAttribute("data-formpilot-filled", `ai:${slug}`);
        filledIds.add(field.fieldId);
        results.filled.push({
          fieldId: field.fieldId,
          key: `ai:${slug}`,
          confidence: 0.75,
          tier,
          label: fieldLabel(field),
          value: reportValue(safeAIValue)
        });
        results.aiFilledCount += 1;
        aiResolvedCount += 1;

        if (isTextarea) {
          field.el.style.outline = "2px solid #3b82f6";
          field.el.style.outlineOffset = "1px";
          const note = document.createElement("div");
          note.textContent = "AI wrote this - please review before you submit";
          note.style.cssText = "font-size:10px;color:#3b82f6;margin-top:2px;font-family:system-ui,sans-serif;";
          field.el.insertAdjacentElement("afterend", note);
          field.el.addEventListener("input", () => {
            field.el.style.outline = "";
            note.remove();
          }, { once: true });

          if (safeAIValue.length > 50) {
            const preview = safeAIValue.length > 120 ? `${safeAIValue.slice(0, 120)}...` : safeAIValue;
            results.aiPreviews.push({ fieldId: field.fieldId, label: label || "textarea", preview });
          }
        } else {
          field.el.style.outline = "2px solid #a78bfa";
          field.el.style.outlineOffset = "1px";
          field.el.addEventListener("click", () => {
            field.el.style.outline = "";
            field.el.style.outlineOffset = "";
          }, { once: true });
        }
      }

      // Optional AI pass for radio groups not recognized by questionPatterns.
      for (const group of groups) {
        if (matchQuestionPattern(group.question)) continue;
        const options = group.options || [];
        if (options.length === 0 || group.type !== "radio-group") continue;

        const field = {
          labelText: group.question,
          type: "radio-group",
          options
        };

        let aiAnswer = null;
        try {
          aiAnswer = await withTimeout(resolveWithAI(field, profile, jobContext), 5000, null);
        } catch (groupErr) {
          console.warn("[FP] AI resolver error:", groupErr?.message || groupErr);
          aiAnswer = null;
        }

        const safeAnswer = _sanitizeAIAnswer(aiAnswer, group.question);
        if (!safeAnswer) continue;

        const normalized = safeAnswer.toLowerCase().trim();
        let target = null;

        const numMatch = normalized.match(/^\d+$/);
        if (numMatch) {
          target = group.elements[parseInt(normalized, 10) - 1] ?? null;
        }
        if (!target) {
          for (let i = 0; i < group.elements.length; i++) {
            const optLabel = String(options[i] || "").toLowerCase().trim();
            if (optLabel === normalized || optLabel.includes(normalized) || normalized.includes(optLabel)) {
              target = group.elements[i];
              break;
            }
          }
        }
        if (!target) continue;

        target.click();
        target.setAttribute("data-formpilot-filled", `ai:${group.question.slice(0, 20)}`);
        highlightField(target, 0.75);
        results.filled.push({
          fieldId: `radio-ai:${group.name}`,
          key: `ai:${group.question.slice(0, 20)}`,
          confidence: 0.75,
          tier: "ai",
          label: String(group.question || "Radio group").trim(),
          value: reportValue(safeAnswer)
        });
        results.aiFilledCount += 1;
        aiResolvedCount += 1;
      }
    } catch (aiSectionErr) {
      console.warn("[FP] AI section failed:", aiSectionErr?.message || aiSectionErr);
      for (const candidate of pendingAIFill) {
        if (!filledIds.has(candidate.field.fieldId)) {
          pushSkipped(candidate.field, candidate.reason, candidate.key);
        }
      }
    }
  } else {
    for (const candidate of pendingAIFill) {
      pushSkipped(candidate.field, candidate.reason, candidate.key);
    }
  }

  console.log("[FP Fill] AI resolved:", aiResolvedCount, "additional fields");

  adapter?.afterFill?.(settings);

  const state = results.filled.length > 0 ? "filled" : "idle";
  document.dispatchEvent(new CustomEvent("formpilot:state", { detail: state }));

  results.timeTaken = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
  const skippedIds = new Set((results.skipped || []).map((s) => s.fieldId));
  let coverLetterField = null;
  for (const field of fields) {
    if (!skippedIds.has(field.fieldId)) continue;
    if ((field?.el?.tagName || "").toLowerCase() !== "textarea") continue;
    const label = String(
      field.labelText ||
      field.placeholder ||
      field.ariaLabel ||
      field.name ||
      field.id ||
      ""
    ).trim();
    if (!COVER_LETTER_LABEL_RE.test(label)) continue;
    const sig = fieldSig(field);
    field.el.setAttribute("data-formpilot-cover-sig", sig);
    coverLetterField = { found: true, element: sig, fieldId: field.fieldId, label };
    break;
  }
  if (!coverLetterField) coverLetterField = { found: false, element: "" };
  results.coverLetterField = coverLetterField;

  if (results.filled.length > 0 && results.skipped.length === 0) {
    results.encouragement = getEncouragement("fill_success", {
      count: results.filled.length,
      seconds: results.timeTaken || "?"
    });
  } else if (results.filled.length > 0 && results.skipped.length > 0) {
    results.encouragement = getEncouragement("fill_partial");
  } else {
    results.encouragement = "";
  }
  console.log("[FP Fill] total filled:", results.filled.length, "skipped:", results.skipped.length);
  return results;
}

/**
 * Clears all elements previously marked by runFill.
 *
 * Resets value to "" and removes the `data-formpilot-filled` attribute.
 *
 * @param {Document} [doc=document]
 * @returns {number} Number of elements cleared.
 */
export function clearFills(doc = document) {
  const marked = Array.from(doc.querySelectorAll("[data-formpilot-filled]"));
  for (const el of marked) {
    const tag  = (el.tagName || "").toLowerCase();
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (tag === "select") {
      el.selectedIndex = -1;
    } else if (type === "checkbox" || type === "radio") {
      el.checked = false;
    } else {
      el.value = "";
    }
    el.dispatchEvent(new Event("input",  { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.removeAttribute("data-formpilot-filled");
  }
  return marked.length;
}

/**
 * Injects a value into a single DOM element, handling all supported element
 * types. Returns false for unsupported types (file, hidden) or when a select
 * has no matching option.
 *
 * Dispatches `input` and `change` events after setting the value so
 * React/Vue controlled inputs react to the programmatic change.
 *
 * @param {HTMLElement} el    - The form element to fill.
 * @param {*}           value - The value to set.
 * @returns {boolean} True if the element was filled, false if skipped.
 */
export function fillField(el, value) {
  if (!el || value == null) return false;
  const tag  = (el.tagName || "").toLowerCase();
  const type = (el.getAttribute("type") || "").toLowerCase();
  const role = String(el.getAttribute("role") || "").toLowerCase();

  // Never touch file or hidden inputs.
  if (type === "file" || type === "hidden") return false;

  if (tag === "select") {
    // normalizeSelectValue handles exact match, code expansion, yes/no, degrees.
    const normalized = normalizeSelectValue(el, value);
    if (normalized === null) return false;
    const chosen = Array.from(el.options || []).find((opt) => String(opt.value) === String(normalized));
    if (chosen) {
      return applyOption(el, chosen);
    }
    el.value = normalized;
  } else if (type === "checkbox" || role === "checkbox") {
    return fillCheckbox(el, value);
  } else if (type === "radio" || role === "radio") {
    return fillRadioGroup(el, value, { el });
  } else if (type === "date" || type === "month") {
    return fillDateField(el, value);
  } else {
    let resolvedValue = value;
    const phoneHint = `${el.name || ""} ${el.id || ""} ${el.getAttribute("aria-label") || ""}`.toLowerCase();
    if (type === "tel" || phoneHint.includes("phone") || phoneHint.includes("mobile")) {
      resolvedValue = normalizePhoneValue(value, el) || value;
    }
    return fillTextField(el, resolvedValue);
  }

  dispatchInputEvents(el);
  return true;
}


