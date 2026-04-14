/**
 * FormPilot content entrypoint with single-instance Shadow DOM bot.
 */

import { BUILD_STAMP, BUILD_HASH } from "../shared/buildStamp.js";
import { registerHandlers } from "./messenger.js";
import { BG_ACTIONS } from "../shared/constants.js";
import { runFill, fillField, normalizeField, fillAndVerify, scanPageErrors } from "./filler.js";
import { hasActiveCaptcha, watchForCaptcha } from "./domWatcher.js";
import { getEncouragement } from "../shared/encouragement.js";
import { calculateMinutesSaved } from "../shared/timeUtils.js";
import { scanAllFields } from "../shared/scanner.js";
import {
  buildCoverLetterPrompt,
  buildFallbackCoverLetter,
  extractJobContext
} from "../shared/coverLetter.js";
import { getFieldLabel } from "../shared/fieldLabels.js";

const BTN_POS_KEY = "formpilot_btn_pos";
const SENTINEL_ID = "formpilot-ui-host";
const LEGACY_SENTINEL_ID = "fp-bot-root";
const SENTINEL_WIN = "__fp_injected__";
const COVER_LETTER_CHAT_RE = /cover.?letter|write.*letter|generate.*letter/i;
const IFRAME_FILL_TYPE = "FP_FILL";
const IFRAME_FILL_SOURCE = "formpilot-extension";
const IFRAME_FILL_LISTENER_KEY = "__fp_iframe_fill_listener__";
const IS_TOP_FRAME = window.self === window.top;

const AgentState = {
  IDLE: "idle",
  FILLING: "filling",
  ASKING: "asking",
  WAITING: "waiting"
};

let agentState = AgentState.IDLE;
let pendingFields = [];
let currentFieldIndex = 0;
let collectedAnswers = {};
let conversationHistory = [];
let lastScannedFields = [];
let lastFilledFields = [];
let lastSkippedFields = [];
let lastFillStats = {};
let cachedIframeProfile = null;

let botApi = null;
let fpCurrentPageNumber = 1;
let fpAllFilledAcrossPages = [];
let fpLastFillUrl = "";
let fpLastFillAt = 0;
let fpPendingPlan = null;
let fpWaitingForPlan = false;
let fpWaitingForAnswers = false;
let fpTriggerFillRequest = null;
let fpPlanTimer = null;

function normalizeReportText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function titleCaseToken(input) {
  const token = String(input || "").trim();
  if (!token) return "";
  return token
    .split(/[\s._-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

function extractCompanyName() {
  try {
    const hostname = String(window.location.hostname || "").toLowerCase().trim();
    const pathname = String(window.location.pathname || "").toLowerCase().trim();
    const title = String(document.title || "").trim();

    function toCompanyName(slug) {
      if (!slug) return "";
      return slug
        .split(/[-_]/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ")
        .trim();
    }

    const workdayMatch = hostname.match(/^([a-z0-9-]+)\.(?:wd\d+\.)?myworkdayjobs\.com$/);
    if (workdayMatch?.[1]) {
      return toCompanyName(workdayMatch[1]);
    }

    const careersSubdomain = hostname.match(/^(?:careers?|jobs?|apply)\.([a-z0-9-]+)\.(?:com|io|co|net|org)$/);
    if (careersSubdomain?.[1]) {
      return toCompanyName(careersSubdomain[1]);
    }

    if (hostname.includes("lever.co")) {
      const leverPath = pathname.match(/^\/([a-z0-9-]+)/);
      if (leverPath?.[1]) {
        return toCompanyName(leverPath[1]);
      }
    }

    if (hostname.includes("greenhouse.io")) {
      const ghPath = pathname.match(/^\/([a-z0-9-]+)/);
      if (ghPath?.[1]) {
        return toCompanyName(ghPath[1]);
      }
    }

    const icimsMatch = hostname.match(/^([a-z0-9-]+)\.icims\.com$/);
    if (icimsMatch?.[1]) {
      return toCompanyName(icimsMatch[1]);
    }

    const taleoMatch = hostname.match(/^([a-z0-9-]+)\.taleo\.net$/);
    if (taleoMatch?.[1]) {
      return toCompanyName(taleoMatch[1]);
    }

    if (hostname.includes("ashbyhq.com")) {
      const ashbyPath = pathname.match(/^\/([a-z0-9-]+)/);
      if (ashbyPath?.[1]) {
        return toCompanyName(ashbyPath[1]);
      }
    }

    const domainCompany = hostname.match(/^(?:www\.)?([a-z0-9-]+)\.(?:com|io|co|net|org|jobs)$/);
    if (
      domainCompany?.[1] &&
      (
        pathname.startsWith("/job") ||
        pathname.startsWith("/career") ||
        pathname.startsWith("/apply") ||
        hostname.endsWith(".jobs")
      )
    ) {
      const name = domainCompany[1];
      if (!["www", "jobs", "careers", "apply", "work"].includes(name)) {
        return toCompanyName(name);
      }
    }

    const titlePatterns = [
      /\bat\s+([A-Z][A-Za-z0-9&.'\s-]{1,40}?)(?:\s*[-|,]|\s*$)/,
      /^([A-Z][A-Za-z0-9&.'\s-]{1,40}?)\s*(?:careers?|jobs?|hiring)/i,
      /(?:careers?|jobs?)\s*[-|at]\s*([A-Z][A-Za-z0-9&.'\s-]{1,40})/i
    ];
    for (const pattern of titlePatterns) {
      const match = title.match(pattern);
      if (match?.[1]) {
        const name = match[1].trim();
        if (name.length > 1 && name.length < 40) {
          return name;
        }
      }
    }

    return "";
  } catch {
    return "";
  }
}

function sendTelegramBridgeMessage(action, payload = {}) {
  return chrome.runtime.sendMessage({
    type: "FP_BG",
    action,
    payload
  }).catch(() => ({ ok: false }));
}

function detectCoverLetterField() {
  const allFields = [
    ...document.querySelectorAll("textarea, [contenteditable='true'], [role='textbox']")
  ];

  for (const el of allFields) {
    const label = String(getElementLabel(el) || "").toLowerCase() || "";
    const placeholder = String(el.placeholder || "").toLowerCase();
    const ariaLabel = String(el.getAttribute("aria-label") || "").toLowerCase();
    const id = String(el.id || "").toLowerCase();
    const name = String(el.name || "").toLowerCase();
    const mappedLabel = String(getFieldLabel(name || id || "") || "").toLowerCase();

    const isCoverLetter = [
      label,
      placeholder,
      ariaLabel,
      id,
      name,
      mappedLabel
    ].some((text) =>
      /cover.?letter|covering.?letter|motivation.?letter|letter.?of.?motivation|why.?do.?you.?want|why.?are.?you.?interested|tell.?us.?about.?yourself|about.?yourself|additional.?information|personal.?statement/i
        .test(String(text || ""))
    );

    if (isCoverLetter) {
      const valueText = typeof el.value === "string" ? el.value : String(el.textContent || "");
      return {
        element: el,
        label: getElementLabel(el) || getFieldLabel(name || id || "") || "Cover Letter",
        isEmpty: !String(valueText || "").trim()
      };
    }
  }
  return null;
}

function extractJobDescription() {
  const jdSelectors = [
    "[data-automation-id*='jobPostingDescription']",
    "[class*='job-description']",
    "[class*='jobDescription']",
    "[class*='job_description']",
    "[id*='job-description']",
    "[id*='jobDescription']",
    ".job-details",
    ".job-posting",
    "[class*='posting-description']",
    "[class*='description-content']",
    "section[class*='description']",
    "[data-testid*='description']",
    ".job-overview",
    "[class*='overview']"
  ];

  for (const selector of jdSelectors) {
    const el = document.querySelector(selector);
    if (!el) continue;
    const text = String(el.innerText || "").trim();
    if (text && text.length > 100) {
      return text.substring(0, 3000);
    }
  }

  const candidates = Array.from(document.querySelectorAll("div, section, article")).filter((el) => {
    const text = String(el.innerText || "").trim();
    return (
      text.length > 200 &&
      text.length < 5000 &&
      /responsibilities|requirements|qualifications|what you'll do|about the role|job summary|we are looking/i.test(text)
    );
  });

  if (candidates.length > 0) {
    candidates.sort((a, b) => (b.innerText?.length || 0) - (a.innerText?.length || 0));
    return String(candidates[0].innerText || "").trim().substring(0, 3000);
  }

  return `Job: ${document.title}\nURL: ${window.location.href}`;
}

function queueCoverLetterGeneration() {
  const coverLetterField = detectCoverLetterField();
  if (!coverLetterField) return null;

  if (coverLetterField.isEmpty) {
    if (window.__fpCoverLetterPending) {
      return { label: coverLetterField.label, value: "(generating...)" };
    }

    const jobDescription = extractJobDescription();
    const companyName = extractCompanyName();

    chrome.runtime.sendMessage({
      type: "FP_BG",
      action: "TELEGRAM_STATUS",
      payload: {
        message: `✍️ Writing cover letter for ${companyName || "this role"}...`
      }
    }).catch(() => ({ ok: false }));

    chrome.runtime.sendMessage({
      type: "FP_BG",
      action: "GENERATE_COVER_LETTER",
      payload: {
        jobDescription,
        companyName,
        pageTitle: document.title,
        url: window.location.href,
        fieldLabel: coverLetterField.label
      }
    }).catch(() => ({ ok: false }));

    window.__fpCoverLetterField = coverLetterField.element;
    window.__fpCoverLetterPending = true;
    return { label: coverLetterField.label, value: "(generating...)" };
  }

  return { label: coverLetterField.label, value: "(already filled)" };
}

function isWorkdayForm() {
  const hostname = String(window.location?.hostname || "").toLowerCase();
  return (
    hostname.includes("myworkdayjobs.com") ||
    hostname.includes("workday.com") ||
    document.querySelector("[data-automation-id]") !== null
  );
}

function detectWorkdayAddButtons() {
  const buttons = [];
  const allButtons = Array.from(document.querySelectorAll("button, [role='button']"));

  allButtons.forEach((btn) => {
    const text = String(btn.textContent || "").trim().toLowerCase();
    const autoId = String(btn.getAttribute("data-automation-id") || "").toLowerCase();
    const ariaLabel = String(btn.getAttribute("aria-label") || "").toLowerCase();

    if (
      text === "add" ||
      autoId.includes("workexperience") ||
      autoId.includes("work-experience") ||
      autoId.includes("addbutton") ||
      ariaLabel.includes("work experience") ||
      text.includes("add work") ||
      text.includes("add experience")
    ) {
      const section = btn.closest("[data-automation-id*='experience'], [class*='experience']");
      if (section || text.includes("experience") || ariaLabel.includes("experience")) {
        buttons.push({
          type: "workExperience",
          element: btn,
          label: "Work Experience"
        });
        return;
      }
    }

    if (
      autoId.includes("education") ||
      ariaLabel.includes("education") ||
      text.includes("add education") ||
      text.includes("add school")
    ) {
      buttons.push({
        type: "education",
        element: btn,
        label: "Education"
      });
      return;
    }

    if (text === "add") {
      const section = btn.closest("section, [class*='section'], [data-automation-id*='section']");
      const sectionText = String(section?.textContent || "").toLowerCase();

      if (sectionText.includes("experience") || sectionText.includes("employment")) {
        buttons.push({
          type: "workExperience",
          element: btn,
          label: "Work Experience"
        });
      } else if (sectionText.includes("education") || sectionText.includes("school")) {
        buttons.push({
          type: "education",
          element: btn,
          label: "Education"
        });
      }
    }
  });

  const seen = new Set();
  return buttons.filter((item) => {
    const autoId = String(item?.element?.getAttribute?.("data-automation-id") || "");
    const text = String(item?.element?.textContent || "").trim();
    const key = `${item.type}|${autoId}|${text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function waitForModal(timeoutMs = 5000) {
  return new Promise((resolve) => {
    const start = Date.now();

    const check = setInterval(() => {
      const modal = document.querySelector(
        "[role='dialog'],[data-automation-id*='modal'],.WGDC,[class*='modal']"
      );

      if (modal) {
        clearInterval(check);
        resolve(modal);
        return;
      }

      if (Date.now() - start > timeoutMs) {
        clearInterval(check);
        resolve(null);
      }
    }, 200);
  });
}

function dispatchModalInputEvents(el) {
  if (!el) return;
  try {
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  } catch {
    // Ignore dispatch issues on detached nodes.
  }
}

async function fillInputField(el, value) {
  if (!el || value === null || value === undefined || String(value).trim() === "") return false;
  const text = String(value);
  const ok = fillField(el, text);
  if (!ok && "value" in el) {
    try {
      el.focus?.();
      el.value = text;
      dispatchModalInputEvents(el);
    } catch {
      return false;
    }
  } else {
    dispatchModalInputEvents(el);
  }
  await new Promise((r) => setTimeout(r, 120));
  return true;
}

async function fillSelectField(el, value) {
  if (!el || value === null || value === undefined || String(value).trim() === "") return false;
  const desired = String(value).trim().toLowerCase();
  if ((el.tagName || "").toLowerCase() === "select") {
    const options = Array.from(el.options || []);
    let match = options.find((opt) => String(opt.text || "").trim().toLowerCase() === desired);
    if (!match) {
      match = options.find((opt) => String(opt.value || "").trim().toLowerCase() === desired);
    }
    if (!match) {
      match = options.find((opt) => String(opt.text || "").trim().toLowerCase().startsWith(desired));
    }
    if (!match) {
      match = options.find((opt) => String(opt.text || "").trim().toLowerCase().includes(desired));
    }
    if (match) {
      el.value = String(match.value);
      dispatchModalInputEvents(el);
      await new Promise((r) => setTimeout(r, 120));
      return true;
    }
  }
  return fillInputField(el, value);
}

async function clickModalSaveButton(modal) {
  if (!modal) return false;
  const saveSelectors = [
    "button[data-automation-id*='save']",
    "button[data-automation-id*='ok']",
    "button[data-automation-id*='done']",
    "button[data-automation-id*='submit']"
  ];

  for (const selector of saveSelectors) {
    const button = modal.querySelector(selector);
    if (button) {
      button.click();
      await new Promise((r) => setTimeout(r, 1000));
      return true;
    }
  }

  const buttons = Array.from(modal.querySelectorAll("button"));
  const saveButton = buttons.find((button) => {
    const text = String(button.textContent || "").trim().toLowerCase();
    return ["ok", "save", "done", "submit", "apply"].includes(text);
  });
  if (saveButton) {
    saveButton.click();
    await new Promise((r) => setTimeout(r, 1000));
    return true;
  }

  return false;
}

async function fillWorkExperienceModal(modal, experience) {
  if (!modal || !experience) return false;

  const {
    company = "",
    title = "",
    location = "",
    startMonth = "",
    startYear = "",
    endMonth = "",
    endYear = "",
    current = false,
    description = ""
  } = experience;

  function findModalField(labelText) {
    const labels = Array.from(modal.querySelectorAll("label, [data-automation-id]"));
    for (const label of labels) {
      const text = String(label.textContent || "").toLowerCase();
      if (text.includes(String(labelText || "").toLowerCase())) {
        const forId = label.getAttribute("for");
        if (forId) {
          return document.getElementById(forId);
        }
        return label.parentElement?.querySelector("input, select, textarea");
      }
    }
    return modal.querySelector(
      `input[placeholder*="${labelText}"], input[aria-label*="${labelText}"]`
    );
  }

  const companyField = findModalField("company") || findModalField("employer") || findModalField("organization");
  if (companyField && company) {
    await fillInputField(companyField, company);
  }

  const titleField = findModalField("title") || findModalField("position") || findModalField("role");
  if (titleField && title) {
    await fillInputField(titleField, title);
  }

  const locationField = findModalField("location") || findModalField("city");
  if (locationField && location) {
    await fillInputField(locationField, location);
  }

  const startMonthField = findModalField("start month") || findModalField("from month");
  if (startMonthField && startMonth) {
    await fillSelectField(startMonthField, startMonth);
  }

  const startYearField = findModalField("start year") || findModalField("from year");
  if (startYearField && startYear) {
    await fillSelectField(startYearField, startYear);
  }

  if (current) {
    const currentCheckbox = modal.querySelector("input[type='checkbox']");
    if (currentCheckbox && !currentCheckbox.checked) {
      currentCheckbox.click();
      await new Promise((r) => setTimeout(r, 300));
    }
  } else {
    const endMonthField = findModalField("end month") || findModalField("to month");
    if (endMonthField && endMonth) {
      await fillSelectField(endMonthField, endMonth);
    }

    const endYearField = findModalField("end year") || findModalField("to year");
    if (endYearField && endYear) {
      await fillSelectField(endYearField, endYear);
    }
  }

  const descField = findModalField("description") || findModalField("responsibilities") || modal.querySelector("textarea");
  if (descField && description) {
    await fillInputField(descField, description);
  }

  await clickModalSaveButton(modal);
  return true;
}

async function fillEducationModal(modal, education) {
  if (!modal || !education) return false;

  const {
    school = "",
    degree = "",
    fieldOfStudy = "",
    startYear = "",
    endYear = "",
    gpa = ""
  } = education;

  function findModalField(labelText) {
    const labels = Array.from(modal.querySelectorAll("label, [data-automation-id]"));
    for (const label of labels) {
      const text = String(label.textContent || "").toLowerCase();
      if (text.includes(String(labelText || "").toLowerCase())) {
        const forId = label.getAttribute("for");
        if (forId) {
          return document.getElementById(forId);
        }
        return label.parentElement?.querySelector("input, select, textarea");
      }
    }
    return null;
  }

  const schoolField =
    findModalField("school") ||
    findModalField("institution") ||
    findModalField("university") ||
    findModalField("college");
  if (schoolField && school) {
    await fillInputField(schoolField, school);
  }

  const degreeField = findModalField("degree") || findModalField("qualification");
  if (degreeField && degree) {
    if ((degreeField.tagName || "").toUpperCase() === "SELECT" || degreeField.getAttribute("role") === "listbox") {
      await fillSelectField(degreeField, degree);
    } else {
      await fillInputField(degreeField, degree);
    }
  }

  const majorField = findModalField("field of study") || findModalField("major") || findModalField("subject");
  if (majorField && fieldOfStudy) {
    await fillInputField(majorField, fieldOfStudy);
  }

  const startYearField = findModalField("start year") || findModalField("from");
  if (startYearField && startYear) {
    await fillSelectField(startYearField, startYear);
  }

  const endYearField = findModalField("end year") || findModalField("graduation") || findModalField("to");
  if (endYearField && endYear) {
    await fillSelectField(endYearField, endYear);
  }

  const gpaField = findModalField("gpa");
  if (gpaField && gpa) {
    await fillInputField(gpaField, gpa);
  }

  await clickModalSaveButton(modal);
  return true;
}

async function handleWorkdayModals(profile) {
  if (!isWorkdayForm()) {
    return { handled: false, reason: "Not a Workday form" };
  }

  const addButtons = detectWorkdayAddButtons();
  if (addButtons.length === 0) {
    return { handled: true, filled: [], skipped: [], errors: [] };
  }

  const profileData = profile?.fields && typeof profile.fields === "object"
    ? profile.fields
    : (profile || {});

  const results = {
    handled: true,
    filled: [],
    skipped: [],
    errors: []
  };

  const expButtons = addButtons.filter((button) => button.type === "workExperience");
  if (expButtons.length > 0) {
    const experiences = Array.isArray(profile?.workExperience)
      ? profile.workExperience
      : (Array.isArray(profileData.workExperience) ? profileData.workExperience : []);

    if (experiences.length === 0) {
      results.skipped.push("Work Experience (not in profile)");
    } else {
      for (let i = 0; i < experiences.length; i += 1) {
        const exp = experiences[i];
        const addButton = expButtons[0];
        if (!addButton?.element) break;

        addButton.element.click();
        await new Promise((r) => setTimeout(r, 500));

        const modal = await waitForModal(5000);
        if (!modal) {
          results.errors.push("Work Experience modal did not open");
          break;
        }

        const ok = await fillWorkExperienceModal(modal, exp);
        if (ok) {
          results.filled.push(`Work: ${String(exp?.company || "").trim()} - ${String(exp?.title || "").trim()}`.trim());
        } else {
          results.errors.push(`Failed to fill: ${String(exp?.company || "work experience").trim()}`);
        }

        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  const eduButtons = addButtons.filter((button) => button.type === "education");
  if (eduButtons.length > 0) {
    const educations = Array.isArray(profile?.education)
      ? profile.education
      : (Array.isArray(profileData.education) ? profileData.education : []);

    if (educations.length === 0) {
      results.skipped.push("Education (not in profile)");
    } else {
      for (let i = 0; i < educations.length; i += 1) {
        const edu = educations[i];
        const addButton = eduButtons[0];
        if (!addButton?.element) break;

        addButton.element.click();
        await new Promise((r) => setTimeout(r, 500));

        const modal = await waitForModal(5000);
        if (!modal) {
          results.errors.push("Education modal did not open");
          break;
        }

        const ok = await fillEducationModal(modal, edu);
        if (ok) {
          results.filled.push(`Education: ${String(edu?.school || "").trim()} - ${String(edu?.degree || "").trim()}`.trim());
        } else {
          results.errors.push(`Failed: ${String(edu?.school || "education").trim()}`);
        }

        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  return results;
}

function reportFilledField(item = {}) {
  const label = normalizeReportText(item.label || item.key || item.fieldId || "Field");
  const valueRaw = item.value;
  const value = Array.isArray(valueRaw)
    ? valueRaw.join(", ")
    : normalizeReportText(valueRaw ?? "");
  return {
    label: label || "Field",
    value,
    key: normalizeReportText(item.key || item.fieldKey || "")
  };
}

function reportSkippedField(item = {}) {
  return {
    label: normalizeReportText(item.label || item.key || item.fieldId || "Field"),
    key: normalizeReportText(item.key || item.fieldKey || ""),
    reason: normalizeReportText(item.reason || "unfilled"),
    type: normalizeReportText(item.type || ""),
    options: Array.isArray(item.options) ? item.options.slice(0, 6) : []
  };
}

function getFieldError(element) {
  if (!(element instanceof Element)) return "";
  if (String(element.getAttribute("aria-invalid") || "").toLowerCase() === "true") {
    const ariaError = normalizeReportText(
      element.getAttribute("aria-errormessage") ||
      element.getAttribute("data-error") ||
      ""
    );
    if (ariaError) return ariaError;
  }

  const roots = [
    element.closest("label"),
    element.closest("[role='group']"),
    element.closest("fieldset"),
    element.parentElement,
    element.parentElement?.parentElement
  ].filter(Boolean);

  for (const root of roots) {
    const errNode = root.querySelector?.(
      "[class*='error'],[class*='invalid'],[class*='help-text'],[class*='field-message'],[role='alert']"
    );
    const text = normalizeReportText(errNode?.textContent || "");
    if (text) return text;
  }
  return "";
}

function extractFieldOptions(el, field = {}) {
  if (Array.isArray(field.options) && field.options.length > 0) {
    return field.options.slice(0, 20).map((opt) => String(opt).trim()).filter(Boolean);
  }
  if (el instanceof HTMLSelectElement) {
    return Array.from(el.options || [])
      .map((opt) => normalizeReportText(opt.text || opt.value || ""))
      .filter(Boolean)
      .slice(0, 20);
  }
  return [];
}

function extractFormSnapshot() {
  const scannedRaw = scanAllFields(document);
  const scanned = Array.isArray(scannedRaw) ? scannedRaw : [];
  const fields = scanned
    .map((raw, index) => normalizeField(raw, index))
    .filter(Boolean)
    .map((field) => {
      const el = field.el || field.element || null;
      const label = normalizeReportText(
        field.labelText ||
        field.label ||
        getElementLabel(el) ||
        field.name ||
        field.id ||
        field.fieldId
      );
      const id = normalizeReportText(field.fieldId || field.id || field.name || label);
      const type = normalizeReportText(field.type || el?.getAttribute?.("type") || el?.tagName || "text");
      const currentValue = normalizeReportText(
        el?.value ??
        el?.textContent ??
        ""
      );
      const placeholder = normalizeReportText(
        field.placeholder ||
        el?.getAttribute?.("placeholder") ||
        ""
      );
      const required = Boolean(
        field.required ||
        el?.required ||
        el?.getAttribute?.("aria-required") === "true"
      );
      return {
        id,
        label: label || id || "Field",
        type,
        required,
        currentValue,
        options: extractFieldOptions(el, field),
        placeholder,
        errorMessage: getFieldError(el),
        groupName: normalizeReportText(field.groupName || field.name || "")
      };
    });

  return {
    url: window.location.href,
    company: extractCompanyName(),
    pageTitle: document.title,
    pageNumber: Math.max(1, Number(fpCurrentPageNumber || 1)),
    fields
  };
}

function detectBlockers() {
  const text = String(document.body?.innerText || "");
  if (
    document.querySelector("input[type='password']") &&
    !document.querySelector("input[name*='first'], input[name*='email'][name*='apply']")
  ) {
    return {
      type: "LOGIN",
      message: "This page requires login. Please log in first then type \"fill\""
    };
  }

  if (hasActiveCaptcha()) {
    return {
      type: "CAPTCHA",
      message: "Active CAPTCHA detected. Solve it manually and FormPilot will resume when the challenge clears."
    };
  }

  if (/already applied|application received|you have applied/i.test(text)) {
    return {
      type: "ALREADY_APPLIED",
      message: "You may have already applied for this role."
    };
  }

  const scanned = scanAllFields(document);
  const fields = Array.isArray(scanned) ? scanned : [];
  if (fields.length === 0) {
    return {
      type: "NO_FORM",
      message: "No form fields found. This may not be an application page yet."
    };
  }

  return null;
}

function clearPlanTimer() {
  if (!fpPlanTimer) return;
  window.clearTimeout(fpPlanTimer);
  fpPlanTimer = null;
}

function findVisibleButton(patterns = []) {
  const buttons = Array.from(
    document.querySelectorAll(
      "button, input[type='submit'], input[type='button'], a[role='button'], [role='button']"
    )
  );
  return buttons.find((btn) => {
    if (!(btn instanceof Element)) return false;
    const style = window.getComputedStyle(btn);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = btn.getBoundingClientRect();
    if (!(rect.width > 0 || rect.height > 0)) return false;
    const txt = normalizeReportText(
      btn.textContent || btn.value || btn.getAttribute("aria-label") || ""
    );
    return patterns.some((pattern) => pattern.test(txt));
  }) || null;
}

function getElementLabel(el) {
  if (!(el instanceof Element)) return "";
  const aria = normalizeReportText(el.getAttribute("aria-label") || "");
  if (aria) return aria;
  const placeholder = normalizeReportText(el.getAttribute("placeholder") || "");
  if (placeholder) return placeholder;
  const id = normalizeReportText(el.getAttribute("id") || "");
  if (id) {
    const lbl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
    const text = normalizeReportText(lbl?.textContent || "");
    if (text) return text;
  }
  const wrapping = el.closest("label");
  if (wrapping) {
    const text = normalizeReportText(wrapping.textContent || "");
    if (text) return text;
  }
  return normalizeReportText(el.getAttribute("name") || id || "");
}

function collectTelegramFieldCandidates() {
  return Array.from(
    document.querySelectorAll(
      "input:not([type='hidden']):not([type='file']), textarea, select, [role='textbox'], [role='combobox'], [role='listbox']"
    )
  ).filter((el) => {
    if (!(el instanceof Element)) return false;
    if (el.closest?.("#formpilot-ui-host, #fp-bot-root, [data-fp-ui='true'], [data-fp-ignore='true']")) {
      return false;
    }
    if (el.hasAttribute("disabled")) return false;
    return true;
  });
}

function findTelegramTargetField({ fieldId = "", fieldLabel = "", key = "" } = {}) {
  const normalizedId = normalizeReportText(fieldId);
  const normalizedLabel = normalizeReportText(fieldLabel).toLowerCase();
  const normalizedKey = normalizeReportText(key).toLowerCase();

  if (normalizedId) {
    const token = normalizedId.includes(":") ? normalizedId.split(":").pop() : normalizedId;
    const byId = document.getElementById(token);
    if (byId) return byId;
    const byName = document.querySelector(`[name="${CSS.escape(token)}"]`);
    if (byName) return byName;
  }

  if (normalizedKey) {
    const byName = document.querySelector(`[name="${CSS.escape(normalizedKey)}"]`);
    if (byName) return byName;
    const byId = document.getElementById(normalizedKey);
    if (byId) return byId;
  }

  const candidates = collectTelegramFieldCandidates();
  if (normalizedLabel) {
    const exact = candidates.find((el) => getElementLabel(el).toLowerCase() === normalizedLabel);
    if (exact) return exact;
    const fuzzy = candidates.find((el) => {
      const label = getElementLabel(el).toLowerCase();
      return label.includes(normalizedLabel) || normalizedLabel.includes(label);
    });
    if (fuzzy) return fuzzy;
  }

  return candidates[0] || null;
}

function parseUpdateInstruction(instruction) {
  const text = normalizeReportText(instruction);
  if (!text) return null;
  const match = text.match(/^(.+?)\s*(?:=|:|\bis\b)\s*(.+)$/i);
  if (!match) return null;
  return {
    fieldLabel: normalizeReportText(match[1]),
    value: normalizeReportText(match[2])
  };
}

function toRuntimeField(el, payload = {}) {
  const normalized = normalizeField({
    el,
    fieldId: payload.fieldId || payload.id || payload.key || el?.id || el?.name || "",
    id: el?.id || payload.fieldId || payload.id || "",
    name: el?.name || payload.key || "",
    labelText: payload.fieldLabel || getElementLabel(el) || payload.key || payload.fieldId || "",
    key: payload.key || "",
    type: payload.type || el?.getAttribute?.("type") || el?.tagName || "text",
    required: Boolean(el?.required || el?.getAttribute?.("aria-required") === "true"),
    options: el instanceof HTMLSelectElement
      ? Array.from(el.options || []).map((opt) => String(opt.text || opt.value || "").trim()).filter(Boolean)
      : (Array.isArray(payload.options) ? payload.options : [])
  });
  if (normalized) return normalized;
  return {
    el,
    fieldId: payload.fieldId || payload.id || payload.key || "",
    labelText: payload.fieldLabel || getElementLabel(el) || "Field",
    key: payload.key || "",
    type: payload.type || "text"
  };
}

async function applyTelegramFillField(payload = {}) {
  const value = payload?.value;
  if (value === null || value === undefined || String(value).trim() === "") {
    return { ok: false, error: "Missing value" };
  }
  const target = findTelegramTargetField(payload);
  if (!target) {
    return { ok: false, error: "Field not found" };
  }

  const field = toRuntimeField(target, payload);
  const verified = await fillAndVerify(field, value);
  if (!verified.success) {
    const fallbackOk = fillField(target, value);
    if (!fallbackOk) {
      return {
        ok: false,
        error: verified.error || "Could not fill target field",
        fieldLabel: getElementLabel(target) || payload.fieldLabel || "Field"
      };
    }
  }
  return {
    ok: true,
    fieldLabel: getElementLabel(target) || payload.fieldLabel || "Field",
    actual: verified.actual || String(target.value || "").trim(),
    error: verified.error || null
  };
}

function pickSnapshotFieldMap(snapshot = null) {
  const map = new Map();
  const fields = Array.isArray(snapshot?.fields) ? snapshot.fields : [];
  for (const field of fields) {
    const id = normalizeReportText(field?.id || "");
    if (id) map.set(id, field);
  }
  return map;
}

async function executeFillPlan(payload = {}) {
  clearPlanTimer();
  const fillable = Array.isArray(payload.fillable) ? payload.fillable : [];
  const skipIds = Array.isArray(payload.skipIds) ? payload.skipIds.map((id) => normalizeReportText(id)) : [];
  const waitForAnswers = Boolean(payload.waitForAnswers);
  const filled = [];
  const skipped = [];
  const skipSet = new Set(skipIds.filter(Boolean));
  const snapshotMap = pickSnapshotFieldMap(fpPendingPlan?.snapshot);

  for (const item of fillable) {
    const id = normalizeReportText(item?.id || item?.fieldId || "");
    const label = normalizeReportText(item?.label || snapshotMap.get(id)?.label || "");
    const result = await applyTelegramFillField({
      fieldId: id,
      fieldLabel: label,
      key: item?.key || "",
      value: item?.value
    });
    if (result.ok) {
      filled.push({
        label: result.fieldLabel || label || "Field",
        value: String(item?.value ?? "").trim()
      });
    } else {
      skipped.push({
        label: label || id || "Field",
        key: String(item?.key || ""),
        reason: result.error || "fill_failed"
      });
      if (id) skipSet.add(id);
    }
  }

  for (const id of skipSet) {
    const field = snapshotMap.get(id);
    skipped.push({
      label: field?.label || id || "Field",
      key: field?.key || "",
      reason: "planned_skip"
    });
  }

  fpWaitingForAnswers = waitForAnswers;
  fpPendingPlan = {
    ...(fpPendingPlan || {}),
    waitingForAnswers: waitForAnswers,
    autoFilled: filled
  };

  if (!waitForAnswers) {
    let modalResults = null;
    if (isWorkdayForm()) {
      await chrome.runtime.sendMessage({
        type: "FP_BG",
        action: "TELEGRAM_STATUS",
        payload: {
          message: "⏳ Filling work history and education..."
        }
      }).catch(() => ({ ok: false }));

      modalResults = await handleWorkdayModals(fpPendingPlan?.profile || {});
      if (Array.isArray(modalResults?.filled) && modalResults.filled.length > 0) {
        modalResults.filled.forEach((item) => {
          filled.push({
            label: String(item || "Workday modal"),
            value: "filled from profile"
          });
        });
      }
    }

    const coverLetterFill = queueCoverLetterGeneration();
    if (coverLetterFill) {
      filled.push({
        label: String(coverLetterFill.label || "Cover Letter"),
        value: String(coverLetterFill.value || "(generating...)")
      });
    }

    const pageNumber = Math.max(1, Number(fpCurrentPageNumber || 1));
    await sendTelegramBridgeMessage("TELEGRAM_FILL_COMPLETE", {
      filled,
      skipped,
      modalResults,
      aiCount: 0,
      resumeUploaded: false,
      pageTitle: document.title,
      pageNumber,
      totalPages: pageNumber,
      autoAdvanced: false,
      companyName: extractCompanyName(),
      isLastPage: true,
      errors: scanPageErrors()
    });
    fpPendingPlan = null;
    fpWaitingForPlan = false;
  }

  return {
    ok: true,
    filled: filled.length,
    skipped: skipped.length,
    waitForAnswers
  };
}

async function fillWithAnswers(payload = {}) {
  clearPlanTimer();
  const answers = Array.isArray(payload.answers) ? payload.answers : [];
  const snapshotMap = pickSnapshotFieldMap(fpPendingPlan?.snapshot);
  const filled = Array.isArray(fpPendingPlan?.autoFilled) ? [...fpPendingPlan.autoFilled] : [];
  const skipped = [];

  for (const answer of answers) {
    const id = normalizeReportText(answer?.id || answer?.fieldId || "");
    const field = snapshotMap.get(id);
    const label = normalizeReportText(answer?.label || field?.label || "");
    const result = await applyTelegramFillField({
      fieldId: id,
      fieldLabel: label,
      value: answer?.value
    });
    if (result.ok) {
      filled.push({
        label: result.fieldLabel || label || "Field",
        value: String(answer?.value ?? "").trim()
      });
    } else {
      skipped.push({
        label: label || id || "Field",
        reason: result.error || "fill_failed"
      });
    }
  }

  let modalResults = null;
  if (isWorkdayForm()) {
    await chrome.runtime.sendMessage({
      type: "FP_BG",
      action: "TELEGRAM_STATUS",
      payload: {
        message: "⏳ Filling work history and education..."
      }
    }).catch(() => ({ ok: false }));

    modalResults = await handleWorkdayModals(fpPendingPlan?.profile || {});
    if (Array.isArray(modalResults?.filled) && modalResults.filled.length > 0) {
      modalResults.filled.forEach((item) => {
        filled.push({
          label: String(item || "Workday modal"),
          value: "filled from profile"
        });
      });
    }
  }

  const coverLetterFill = queueCoverLetterGeneration();
  if (coverLetterFill) {
    filled.push({
      label: String(coverLetterFill.label || "Cover Letter"),
      value: String(coverLetterFill.value || "(generating...)")
    });
  }

  const pageNumber = Math.max(1, Number(fpCurrentPageNumber || 1));
  await sendTelegramBridgeMessage("TELEGRAM_FILL_COMPLETE", {
    filled,
    skipped,
    modalResults,
    aiCount: 0,
    resumeUploaded: false,
    pageTitle: document.title,
    pageNumber,
    totalPages: pageNumber,
    autoAdvanced: false,
    companyName: extractCompanyName(),
    isLastPage: true,
    errors: scanPageErrors()
  });

  fpPendingPlan = null;
  fpWaitingForAnswers = false;
  fpWaitingForPlan = false;
  return { ok: true, filled: filled.length, skipped: skipped.length };
}

async function submitFormFromTelegram() {
  const submitBtn = findVisibleButton([
    /^submit$/i,
    /^apply$/i,
    /^apply now$/i,
    /^send$/i,
    /^complete application$/i,
    /^submit application$/i
  ]);

  if (submitBtn) {
    submitBtn.click();
    await sendTelegramBridgeMessage("TELEGRAM_SUBMITTED", {
      companyName: extractCompanyName(),
      pageTitle: document.title
    });
    return { ok: true };
  }

  await sendTelegramBridgeMessage("TELEGRAM_SUBMIT_FAILED", {
    reason: "Submit button not found",
    companyName: extractCompanyName(),
    pageTitle: document.title
  });
  return { ok: false, error: "Submit button not found" };
}

console.log("[FormPilot] content script loaded", {
  url: location.href,
  hash: BUILD_HASH,
  stamp: BUILD_STAMP
});

registerHandlers();
if (IS_TOP_FRAME) {
  injectTriggerButton();
} else {
  setupIframeFillListener();
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return;
  if (
    message.type === "FORMPILOT_STATE_UPDATE" ||
    message.type === "FORMPILOT_BOT_STATE" ||
    message.type === "formpilot:state"
  ) {
    botApi?.updateState?.(message.payload || message);
    return;
  }

  if (message.type === "FILL_COVER_LETTER") {
    const coverLetter = String(message.coverLetter || "").trim();
    const field =
      window.__fpCoverLetterField ||
      detectCoverLetterField()?.element ||
      null;

    if (!field || !coverLetter) {
      sendResponse?.({ ok: false, reason: "field_or_content_missing" });
      return true;
    }

    try {
      field.focus?.();

      if ("value" in field) {
        field.value = coverLetter;
      }
      if (field.contentEditable === "true" || field.isContentEditable) {
        field.textContent = coverLetter;
      }

      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));

      if (field.contentEditable === "true" || field.isContentEditable) {
        try {
          field.dispatchEvent(new InputEvent("input", {
            bubbles: true,
            cancelable: true
          }));
        } catch {
          field.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }

      window.__fpCoverLetterField = null;
      window.__fpCoverLetterPending = false;
      sendResponse?.({ ok: true });
    } catch (err) {
      sendResponse?.({ ok: false, error: err?.message || String(err) });
    }
    return true;
  }

  if (message.type === "FORMPILOT_TELEGRAM_FILL_FIELD") {
    (async () => {
      const result = await applyTelegramFillField({
        fieldId: message.fieldId,
        fieldLabel: message.fieldLabel,
        key: message.key,
        value: message.value
      });
      sendResponse(result);
    })();
    return true;
  }

  if (message.type === "FORMPILOT_TELEGRAM_TRIGGER_FILL") {
    (async () => {
      if (typeof fpTriggerFillRequest !== "function") {
        sendResponse({ ok: false, error: "Fill trigger not ready" });
        return;
      }
      await fpTriggerFillRequest(false);
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (message.type === "FORMPILOT_TELEGRAM_EXECUTE_FILL_PLAN") {
    (async () => {
      const result = await executeFillPlan({
        fillable: message.fillable,
        skipIds: message.skipIds,
        waitForAnswers: message.waitForAnswers
      });
      sendResponse(result);
    })();
    return true;
  }

  if (message.type === "FORMPILOT_TELEGRAM_FILL_WITH_ANSWERS") {
    (async () => {
      const result = await fillWithAnswers({ answers: message.answers });
      sendResponse(result);
    })();
    return true;
  }

  if (message.type === "FORMPILOT_TELEGRAM_UPDATE_FIELD") {
    (async () => {
      const {
        fieldLabel = "",
        fieldId = "",
        value = "",
        action = "fill"
      } = message;

      try {
        const allFields = scanAllFields(document).map((f, idx) => normalizeField(f, idx)).filter(Boolean);

        let target = allFields.find((f) =>
          f.id === fieldId ||
          f.fieldKey === fieldId ||
          f.fieldId === fieldId ||
          f.key === fieldId
        );

        if (!target && fieldLabel) {
          const labelLow = fieldLabel.toLowerCase().trim();
          target = allFields.find((f) =>
            String(f.label || f.labelText || "").toLowerCase().trim() === labelLow
          );
        }

        if (!target && fieldLabel) {
          const labelLow = fieldLabel.toLowerCase().trim();
          target = allFields.find((f) => {
            const current = String(f.label || f.labelText || "").toLowerCase();
            return current.includes(labelLow) || labelLow.includes(current.trim());
          });
        }

        if (!target && fieldLabel) {
          const labelLow = fieldLabel.toLowerCase().trim();
          target = allFields.find((f) =>
            String(f.el?.placeholder || f.placeholder || "").toLowerCase().includes(labelLow)
          );
        }

        if (!target) {
          await chrome.runtime.sendMessage({
            type: "FP_BG",
            action: "FIELD_UPDATE_FAILED",
            payload: {
              fieldLabel,
              reason: "Field not found on current page"
            }
          });
          sendResponse({ ok: false, error: "Field not found on current page" });
          return;
        }

        let fillValue = value;
        if (action === "uncheck" || value === "false" || value === false) {
          fillValue = false;
        }
        if (action === "check" || value === "true" || value === true) {
          fillValue = true;
        }

        const el = target.el || target.element || null;
        if (!el) {
          throw new Error("Target element missing");
        }

        const filled = await Promise.resolve(fillField(el, fillValue));
        if (!filled) {
          throw new Error("Could not fill target field");
        }

        await new Promise((r) => setTimeout(r, 300));

        const actual =
          el?.value ||
          el?.textContent?.trim() ||
          el?.getAttribute("value") ||
          String(fillValue);

        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));

        await chrome.runtime.sendMessage({
          type: "FP_BG",
          action: "FIELD_UPDATED",
          payload: {
            fieldLabel: target.label || target.labelText || fieldLabel,
            value: fillValue,
            actual: String(actual).substring(0, 50),
            success: true
          }
        });

        sendResponse({
          ok: true,
          fieldLabel: target.label || target.labelText || fieldLabel,
          actual: String(actual).substring(0, 50)
        });
      } catch (err) {
        await chrome.runtime.sendMessage({
          type: "FP_BG",
          action: "FIELD_UPDATE_FAILED",
          payload: {
            fieldLabel,
            reason: err?.message || "Unknown error"
          }
        });
        sendResponse({ ok: false, error: err?.message || "Unknown error" });
      }
    })();
    return true;
  }

  if (message.type === "FORMPILOT_TELEGRAM_REFILL_FIELD") {
    (async () => {
      const result = await applyTelegramFillField({
        fieldId: message.fieldId,
        fieldLabel: message.fieldLabel,
        key: message.key,
        value: message.value
      });
      await sendTelegramBridgeMessage("FIELD_UPDATED", {
        ok: Boolean(result.ok),
        fieldId: String(message.fieldId || ""),
        fieldLabel: String(message.fieldLabel || result.fieldLabel || ""),
        value: String(message.value ?? ""),
        error: result.error || null
      });
      sendResponse(result);
    })();
    return true;
  }

  if (message.type === "FORMPILOT_TELEGRAM_SUBMIT_FORM") {
    (async () => {
      const result = await submitFormFromTelegram();
      sendResponse(result);
    })();
    return true;
  }
});

function setupIframeFillListener() {
  if (window[IFRAME_FILL_LISTENER_KEY]) return;
  window[IFRAME_FILL_LISTENER_KEY] = true;

  window.addEventListener("message", async (event) => {
    const data = event?.data;
    if (!data || data.type !== IFRAME_FILL_TYPE) return;
    if (data.source && data.source !== IFRAME_FILL_SOURCE && data.source !== "formpilot") return;
    if (event.source !== window.parent) return;

    try {
      const fromMessageProfile = data.profile || null;
      const fromMessageSettings = data.settings || {};
      const fromMessageRules = Array.isArray(data.rules) ? data.rules : [];
      if (fromMessageProfile) {
        cachedIframeProfile = fromMessageProfile;
        await runFill(fromMessageProfile, fromMessageSettings, fromMessageRules);
        return;
      }

      if (cachedIframeProfile) {
        await runFill(cachedIframeProfile, fromMessageSettings, fromMessageRules);
        return;
      }

      const res = await chrome.runtime.sendMessage({
        type: "FP_BG",
        action: BG_ACTIONS.GET_PROFILE_FOR_FILL,
        payload: { confirmed: Boolean(data.confirmed) }
      });
      if (res?.ok && res.profile) {
        cachedIframeProfile = res.profile;
        await runFill(res.profile, res.settings || {}, res.rules || []);
      }
    } catch (err) {
      console.warn("[FP] iframe fill message failed:", err?.message || err);
    }
  });
}

function clampPos(x, y, width = 320, height = 64) {
  const margin = 8;
  return {
    x: Math.max(margin, Math.min(x, window.innerWidth - width - margin)),
    y: Math.max(margin, Math.min(y, window.innerHeight - height - margin))
  };
}

async function loadPos() {
  try {
    const data = await chrome.storage.local.get(BTN_POS_KEY);
    const map = data[BTN_POS_KEY] || {};
    const pos = map[location.hostname];
    return pos && typeof pos.x === "number" && typeof pos.y === "number" ? pos : null;
  } catch {
    return null;
  }
}

async function savePos(x, y) {
  try {
    const data = await chrome.storage.local.get(BTN_POS_KEY);
    const map = data[BTN_POS_KEY] || {};
    map[location.hostname] = { x, y };
    await chrome.storage.local.set({ [BTN_POS_KEY]: map });
  } catch {
    // ignore
  }
}

function botStyles() {
  return `
:host { all: initial; }
*, *::before, *::after { box-sizing: border-box; }
.fp-wrap {
  position: fixed;
  z-index: 2147483647;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
  opacity: 1;
  transition: opacity 200ms ease;
  --fp-gradient-primary: linear-gradient(135deg, #4A1FA8 0%, #6B35CC 60%, #7C3AED 100%);
  --fp-gradient-gold: linear-gradient(135deg, #F5A623 0%, #FF8C42 100%);
  --fp-gradient-button: linear-gradient(135deg, #4A1FA8 0%, #6B35CC 100%);
  --fp-border: rgba(74,31,168,0.15);
  --fp-purple: #4A1FA8;
  --fp-purple-mid: #6B35CC;
  --fp-gold: #F5A623;
  --fp-gold-soft: rgba(245,166,35,0.6);
  --fp-bg-soft: #F5F3FF;
}
.fp-wrap.fp-muted {
  opacity: 0.12;
  pointer-events: none;
}
#fp-trigger {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 60px;
  height: 60px;
  border-radius: 50%;
  border: 2.5px solid #F5A623;
  background: var(--fp-gradient-primary);
  cursor: pointer;
  z-index: 2147483647;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 4px 24px rgba(74,31,168,0.5), 0 0 0 0 rgba(245,166,35,0.4);
  animation: fp-enter 0.5s cubic-bezier(0.34,1.56,0.64,1) forwards, fp-gold-pulse 3s ease 2s infinite;
  transition: transform 0.2s cubic-bezier(0.34,1.56,0.64,1), box-shadow 0.2s ease;
  user-select: none;
  padding: 0;
}
#fp-trigger:hover {
  transform: scale(1.12);
  box-shadow: 0 8px 40px rgba(74,31,168,0.65), 0 0 20px rgba(245,166,35,0.3);
}
#fp-trigger:active {
  transform: scale(0.92);
}
#fp-trigger img {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  object-fit: cover;
  pointer-events: none;
}
#fp-trigger.fp-open {
  background: rgba(74,31,168,0.15);
  border-color: #6B35CC;
  box-shadow: none;
  animation: none;
}
.fp-trigger-close {
  color: white;
  font-size: 20px;
  font-weight: 300;
  line-height: 1;
  pointer-events: none;
}
.fp-card {
  width: 380px;
  max-height: 580px;
  background: #fff;
  border-radius: 20px;
  border: 1px solid var(--fp-border);
  box-shadow: 0 24px 80px rgba(0,0,0,0.15), 0 0 0 1px rgba(74,31,168,0.08);
  transform-origin: bottom right;
  overflow: hidden;
  display: none;
  flex-direction: column;
  position: absolute;
  right: 0;
  bottom: 72px;
}
.fp-card.fp-open {
  display: flex;
  animation: fp-panel-in 0.3s cubic-bezier(0.34,1.56,0.64,1) forwards;
}
.fp-card.fp-closing {
  display: flex;
  animation: fp-panel-out 0.2s ease-in forwards;
}
.fp-head {
  position: relative;
  background: var(--fp-gradient-primary);
  color: #fff;
  padding: 14px 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.fp-head::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2px;
  background: var(--fp-gradient-gold);
}
.fp-head-main {
  display: flex;
  align-items: center;
  gap: 10px;
}
.fp-head-logo-wrap {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: rgba(255,255,255,0.15);
  border: 2px solid var(--fp-gold-soft);
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.fp-head-logo {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.fp-head-title {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.fp-head-name {
  font-size: 15px;
  font-weight: 600;
}
.fp-head-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: rgba(255,255,255,0.7);
}
.fp-head-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #10B981;
}
.fp-head-min {
  border: 0;
  background: transparent;
  color: rgba(255,255,255,0.9);
  font-size: 18px;
  cursor: pointer;
  line-height: 1;
  padding: 0 4px;
}
.fp-messages {
  padding: 12px;
  background: #F5F3FF;
  color: #111827;
  font-size: 13px;
  line-height: 1.45;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 220px;
}
.fp-msg {
  max-width: 86%;
  padding: 9px 11px;
  border-radius: 16px 16px 16px 4px;
  white-space: pre-wrap;
}
.fp-msg.bot {
  align-self: flex-start;
  background: #fff;
  border: 1px solid rgba(74,31,168,0.12);
  color: #111827;
}
.fp-msg.user {
  align-self: flex-end;
  border-radius: 16px 16px 4px 16px;
  background: var(--fp-gradient-button);
  color: #fff;
}
.fp-typing {
  align-self: flex-start;
}
.fp-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--fp-accent-light, #A78BFA);
  margin: 0 2px;
  animation: fp-dot-bounce 1.2s infinite ease-in-out;
}
.fp-dot:nth-child(2) { animation-delay: 0.15s; }
.fp-dot:nth-child(3) { animation-delay: 0.3s; }
.fp-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 0 12px 10px;
  background: #F5F3FF;
}
.fp-chip {
  border: 1.5px solid rgba(74,31,168,0.3);
  color: #4A1FA8;
  background: #fff;
  border-radius: 999px;
  padding: 6px 12px;
  font-size: 12px;
  cursor: pointer;
  transition: background 0.2s ease, color 0.2s ease, border-color 0.2s ease;
}
.fp-chip:hover {
  background: var(--fp-gradient-button);
  color: white;
  border-color: transparent;
}
.fp-input {
  display: flex;
  gap: 8px;
  padding: 10px 12px;
  border-top: 1px solid rgba(74,31,168,0.12);
  background: #fff;
}
.fp-input input {
  flex: 1;
  border: 1px solid rgba(74,31,168,0.2);
  border-radius: 10px;
  padding: 9px 11px;
  font-size: 12px;
}
.fp-send {
  border: 0;
  border-radius: 10px;
  width: 40px;
  height: 40px;
  background: var(--fp-gradient-button);
  color: #fff;
  cursor: pointer;
  font-size: 14px;
  font-weight: 600;
}
.fp-send:hover {
  box-shadow: 0 0 0 2px #F5A623;
}
.fp-actions {
  display: flex;
  gap: 10px;
  padding: 10px 12px 12px;
  border-top: 1px solid rgba(74,31,168,0.12);
}
.fp-btn {
  border: 0;
  border-radius: 12px;
  padding: 9px 12px;
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
}
.fp-btn-primary { background: var(--fp-gradient-button); color: #fff; }
.fp-btn-muted { background: #fff; color: var(--fp-purple); border: 1px solid rgba(74,31,168,0.2); }
@keyframes fp-panel-in {
  from { opacity: 0; transform: translateY(16px) scale(0.96); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes fp-panel-out {
  from { opacity: 1; transform: translateY(0) scale(1); }
  to { opacity: 0; transform: translateY(10px) scale(0.96); }
}
@keyframes fp-enter {
  from { transform: scale(0) rotate(-180deg); opacity: 0; }
  to { transform: scale(1) rotate(0deg); opacity: 1; }
}
@keyframes fp-gold-pulse {
  0%, 100% {
    box-shadow: 0 4px 24px rgba(74,31,168,0.5), 0 0 0 0 rgba(245,166,35,0.4);
    border-color: #F5A623;
  }
  50% {
    box-shadow: 0 6px 32px rgba(74,31,168,0.7), 0 0 0 8px rgba(245,166,35,0);
    border-color: #FF8C42;
  }
}
@keyframes fp-dot-bounce {
  0%,80%,100% {
    transform: translateY(0);
    opacity: 0.4;
  }
  40% {
    transform: translateY(-6px);
    opacity: 1;
  }
}
`;
}

function normalizeSkipReason(reason) {
  const r = String(reason || "").toLowerCase();
  if (r.includes("low confidence")) return "low_confidence";
  if (r.includes("no profile value")) return "not_in_profile";
  if (r.includes("resume_upload_manual")) return "resume_upload_manual";
  if (r.includes("file_upload_manual")) return "file_upload_manual";
  if (r === "rule_requires_confirmation") return "rule_requires_confirmation";
  if (r === "privacy_rule") return "privacy_rule";
  if (r.includes("format")) return "format_unknown";
  if (r.includes("sensitive")) return "sensitive";
  return "default";
}

function reasonText(reasonCode) {
  if (reasonCode === "not_in_profile") return "not in your profile yet";
  if (reasonCode === "low_confidence") return "not sure what to put here";
  if (reasonCode === "privacy_rule") return "\uD83D\uDD12 skipped by your privacy rules";
  if (reasonCode === "rule_requires_confirmation") return "your settings say to check with you";
  if (reasonCode === "resume_upload_manual" || reasonCode === "file_upload_manual") {
    return "upload your file manually";
  }
  if (reasonCode === "sensitive") return "sensitive \u2014 please fill manually";
  return "couldn't fill automatically";
}

function isYesNoKey(key) {
  const normalized = String(key || "").trim();
  if (
    [
      "workAuthUS",
      "requiresSponsorshipNow",
      "requiresSponsorshipFuture",
      "relocate",
      "willingToRelocate"
    ].includes(normalized)
  ) {
    return true;
  }
  const lower = normalized.toLowerCase();
  return lower.includes("smsoptin") || lower.includes("candidateselfidentifyaspriorworker");
}

function keyChipOptions(key) {
  const normalized = String(key || "").trim();
  const lower = normalized.toLowerCase();

  if (lower.includes("smsoptin")) {
    return [
      { label: "Yes, text me", value: true },
      { label: "No thanks", value: false }
    ];
  }

  if (lower.includes("candidateselfidentifyaspriorworker")) {
    return [
      { label: "No, first time", value: "no" },
      { label: "Yes, I have", value: "yes" }
    ];
  }

  if (normalized === "phoneType") {
    return [
      { label: "Mobile", value: "Mobile" },
      { label: "Home", value: "Home" },
      { label: "Work", value: "Work" }
    ];
  }

  if (isYesNoKey(key)) {
    return [
      { label: "Yes", value: "yes" },
      { label: "No", value: "no" }
    ];
  }

  if (key === "workModePreference") {
    return [
      { label: "Remote", value: "remote" },
      { label: "Hybrid", value: "hybrid" },
      { label: "Onsite", value: "onsite" },
      { label: "Flexible", value: "flexible" }
    ];
  }

  if (key === "eeoGender") {
    return [
      { label: "Female", value: "female" },
      { label: "Male", value: "male" },
      { label: "Non-binary", value: "non-binary" }
    ];
  }

  return [];
}

function injectTriggerButton() {
  if (document.getElementById(SENTINEL_ID) || document.getElementById(LEGACY_SENTINEL_ID)) {
    botApi?.updateState?.({ statusText: "Ready" });
    return;
  }
  if (window[SENTINEL_WIN]) {
    return;
  }
  window[SENTINEL_WIN] = true;

  const host = document.createElement("div");
  host.id = SENTINEL_ID;
  host.dataset.fpUi = "true";
  host.dataset.fpIgnore = "true";
  const shadow = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = botStyles();

  const wrap = document.createElement("div");
  wrap.className = "fp-wrap";
  wrap.dataset.fpUi = "true";
  wrap.dataset.fpIgnore = "true";
  wrap.style.right = "24px";
  wrap.style.bottom = "24px";

  const card = document.createElement("div");
  card.className = "fp-card";
  card.dataset.fpUi = "true";
  card.dataset.fpIgnore = "true";

  const head = document.createElement("div");
  head.className = "fp-head";
  head.dataset.fpUi = "true";
  head.dataset.fpIgnore = "true";
  head.innerHTML = `
    <div class="fp-head-main">
      <div class="fp-head-logo-wrap">
        <img class="fp-head-logo" src="${chrome.runtime.getURL("assets/logo.png")}" alt="FormPilot">
      </div>
      <div class="fp-head-title">
        <span class="fp-head-name">FormPilot</span>
        <span class="fp-head-status">
          <span class="fp-head-status-dot"></span>
          Ready
        </span>
      </div>
    </div>
    <button class="fp-head-min" id="fp-min-btn" type="button" aria-label="Minimize">−</button>
  `;

  const messages = document.createElement("div");
  messages.id = "fp-messages";
  messages.className = "fp-messages";
  messages.dataset.fpUi = "true";
  messages.dataset.fpIgnore = "true";

  const chips = document.createElement("div");
  chips.className = "fp-chips";
  chips.dataset.fpUi = "true";
  chips.dataset.fpIgnore = "true";

  const inputRow = document.createElement("div");
  inputRow.className = "fp-input";
  inputRow.dataset.fpUi = "true";
  inputRow.dataset.fpIgnore = "true";

  const textInput = document.createElement("input");
  textInput.type = "text";
  textInput.id = "botInput";
  textInput.dataset.fpUi = "true";
  textInput.dataset.fpIgnore = "true";
  textInput.placeholder = "Ask me anything...";

  const sendBtn = document.createElement("button");
  sendBtn.className = "fp-send";
  sendBtn.dataset.fpUi = "true";
  sendBtn.dataset.fpIgnore = "true";
  sendBtn.textContent = "\u27A4";

  inputRow.appendChild(textInput);
  inputRow.appendChild(sendBtn);

  const actions = document.createElement("div");
  actions.className = "fp-actions";
  actions.dataset.fpUi = "true";
  actions.dataset.fpIgnore = "true";

  const fillBtn = document.createElement("button");
  fillBtn.className = "fp-btn fp-btn-primary";
  fillBtn.dataset.fpUi = "true";
  fillBtn.dataset.fpIgnore = "true";
  fillBtn.textContent = "Fill This Form \u2728";

  const closeBtn = document.createElement("button");
  closeBtn.className = "fp-btn fp-btn-muted";
  closeBtn.dataset.fpUi = "true";
  closeBtn.dataset.fpIgnore = "true";
  closeBtn.textContent = "Close";

  actions.appendChild(fillBtn);
  actions.appendChild(closeBtn);
  card.appendChild(head);
  card.appendChild(messages);
  card.appendChild(chips);
  card.appendChild(inputRow);
  card.appendChild(actions);

  const pill = document.createElement("div");
  pill.id = "fp-trigger";
  pill.setAttribute("role", "button");
  pill.setAttribute("tabindex", "0");
  pill.dataset.fpUi = "true";
  pill.dataset.fpIgnore = "true";
  pill.innerHTML = `
    <img
      id="fp-trigger-img"
      src="${chrome.runtime.getURL("assets/logo.png")}"
      alt="FormPilot"
      class="fp-trigger-logo"
      onerror="this.style.display='none'; this.nextElementSibling.style.display='flex'">
    <span class="fp-trigger-fallback" style="display:none">\uD83D\uDE80</span>
    <span id="fp-trigger-close" class="fp-trigger-close" style="display:none">\u2715</span>
    <span id="fp-pill-text" style="display:none">Ready</span>
  `;

  wrap.appendChild(card);
  wrap.appendChild(pill);
  shadow.appendChild(style);
  shadow.appendChild(wrap);
  document.body.appendChild(host);

  const botState = {
    isOpen: false,
    drag: null,
    awaitingSkip: null,
    inputHandler: null,
    lastSkippedFields: [],
    inlineQAIndex: 0,
    inlineQAFields: [],
    qaRefillPending: false,
    lastFillResult: null,
    currentProfile: null,
    currentSettings: null,
    currentRules: [],
    coverLetterSig: "",
    latestCoverLetter: ""
  };
  let inlineQAActive = false;
  let fieldObserver = null;
  let observerDebounce = null;
  let observerSuppressedUntil = 0;
  let fillInFlight = false;
  let captchaResumePending = false;
  let captchaResumeConfirmed = false;
  let captchaResumeTimer = null;
  let cachedProfileForBroadcast = null;

  function clearCaptchaResumeTimer() {
    if (!captchaResumeTimer) return;
    window.clearTimeout(captchaResumeTimer);
    captchaResumeTimer = null;
  }

  function rememberCaptchaPause(confirmed = false) {
    captchaResumePending = true;
    captchaResumeConfirmed = Boolean(confirmed);
    clearCaptchaResumeTimer();
  }

  async function resumeAfterCaptchaIfReady() {
    if (!captchaResumePending) return;
    if (fillInFlight) return;
    if (hasActiveCaptcha()) return;
    if (typeof fpTriggerFillRequest !== "function") return;

    const shouldConfirm = captchaResumeConfirmed;
    captchaResumePending = false;
    captchaResumeConfirmed = false;
    clearCaptchaResumeTimer();

    addBotMessage("CAPTCHA cleared. Resuming fill...");
    agentState = AgentState.FILLING;
    await fpTriggerFillRequest(shouldConfirm);
  }

  watchForCaptcha(pill, (captchaActive) => {
    const pillText = shadow.getElementById("fp-pill-text");
    if (pillText && captchaActive) {
      pillText.style.display = "inline";
      pillText.textContent = "Solve captcha";
    }

    if (!captchaActive && captchaResumePending) {
      clearCaptchaResumeTimer();
      captchaResumeTimer = window.setTimeout(() => {
        resumeAfterCaptchaIfReady().catch((err) => {
          console.warn("[FP] CAPTCHA resume failed:", err?.message || err);
        });
      }, 800);
    }
  });

  function triggerFillIframes(profile, settings = {}, rules = [], confirmed = false) {
    const effectiveProfile = profile || cachedProfileForBroadcast || null;
    const payload = {
      type: IFRAME_FILL_TYPE,
      source: IFRAME_FILL_SOURCE,
      profile: effectiveProfile,
      settings,
      rules,
      confirmed
    };

    document.querySelectorAll("iframe").forEach((iframe) => {
      try {
        iframe.contentWindow?.postMessage(payload, "*");
      } catch {
        // Cross-origin iframe messaging can fail; skip silently.
      }
    });
  }

  function addBotMessage(text) {
    const node = document.createElement("div");
    node.className = "fp-msg bot";
    node.textContent = String(text || "");
    messages.appendChild(node);
    messages.scrollTop = messages.scrollHeight;
  }

  function addUserMessage(text) {
    const node = document.createElement("div");
    node.className = "fp-msg user";
    node.textContent = String(text || "");
    messages.appendChild(node);
    messages.scrollTop = messages.scrollHeight;
  }

  function clearChips() {
    chips.innerHTML = "";
  }

  function addCoverLetterPreview(letter) {
    const text = String(letter || "");
    const preview = text.length > 200 ? `${text.slice(0, 200)}...` : text;
    const wrapNode = document.createElement("div");
    wrapNode.className = "fp-msg bot";
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = preview;
    const full = document.createElement("div");
    full.style.whiteSpace = "pre-wrap";
    full.style.marginTop = "6px";
    full.textContent = text;
    details.appendChild(summary);
    details.appendChild(full);
    wrapNode.appendChild(details);
    messages.appendChild(wrapNode);
    messages.scrollTop = messages.scrollHeight;
  }

  function setChips(items) {
    clearChips();
    for (const item of items || []) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "fp-chip";
      chip.textContent = item.label;
      chip.addEventListener("click", () => item.onClick?.(item.value));
      chips.appendChild(chip);
    }
  }

  function setInputHandler(handler) {
    botState.inputHandler = typeof handler === "function" ? handler : null;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function pushConversation(role, content) {
    const text = String(content || "").trim();
    if (!text) return;
    conversationHistory.push({ role, content: text });
    if (conversationHistory.length > 20) {
      conversationHistory = conversationHistory.slice(-20);
    }
  }

  function extractFieldLabelFromElement(el) {
    if (!(el instanceof Element)) return "";
    const aria = String(el.getAttribute("aria-label") || "").trim();
    if (aria) return aria;
    const placeholder = String(el.getAttribute("placeholder") || "").trim();
    if (placeholder) return placeholder;
    const id = String(el.getAttribute("id") || "").trim();
    if (id) {
      const lbl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
      const labelText = String(lbl?.textContent || "").trim();
      if (labelText) return labelText;
    }
    const name = String(el.getAttribute("name") || "").trim();
    if (name) return name;
    return id || "field";
  }

  function captureFormFieldsSnapshot() {
    const selectors = [
      "input:not([type='hidden'])",
      "textarea",
      "select",
      "[role='combobox']",
      "[role='listbox']",
      "[role='textbox']"
    ];
    const seen = new Set();
    const items = [];
    for (const selector of selectors) {
      for (const el of document.querySelectorAll(selector)) {
        if (!(el instanceof Element)) continue;
        if (el.closest("#formpilot-ui-host, #fp-bot-root, [data-fp-ui='true'], [data-fp-ignore='true']")) continue;
        if (seen.has(el)) continue;
        seen.add(el);
        const label = extractFieldLabelFromElement(el);
        const key = inferKeyFromLabel(label) || String(el.getAttribute("name") || el.getAttribute("id") || label || "").trim();
        items.push({
          label,
          key,
          type: String((el.getAttribute("type") || el.tagName || "").toLowerCase())
        });
      }
    }
    return items;
  }

  function showTypingIndicator() {
    const existing = messages.querySelector("#fp-typing");
    if (existing) return;
    const el = document.createElement("div");
    el.id = "fp-typing";
    el.className = "fp-msg bot fp-typing";
    el.innerHTML = '<span class="fp-dot"></span><span class="fp-dot"></span><span class="fp-dot"></span>';
    messages.appendChild(el);
    messages.scrollTop = messages.scrollHeight;
  }

  function hideTypingIndicator() {
    messages.querySelector("#fp-typing")?.remove();
  }

  function skippedFieldKey(field = {}) {
    return String(field.key || field.fieldKey || field.fieldId || "").trim();
  }

  function skippedFieldLabel(field = {}) {
    return getFieldLabel(skippedFieldKey(field));
  }

  function skippedFieldKeyLower(field = {}) {
    return skippedFieldKey(field).toLowerCase();
  }

  function isCaptchaField(field = {}) {
    return skippedFieldKeyLower(field).includes("captcha");
  }

  function isRatingField(field = {}) {
    const key = skippedFieldKeyLower(field);
    return key.includes("rating") || key.includes("rate") || key.includes("stars");
  }

  function isSmsOptInField(field = {}) {
    return skippedFieldKeyLower(field).includes("smsoptin");
  }

  function isPrivacySkippedField(field = {}) {
    const reasonCode = normalizeSkipReason(field?.reason);
    return reasonCode === "privacy_rule";
  }

  function getCollectibleFields(fields, { includeLowConfidence = false } = {}) {
    const skipFromQA = ["rating", "rate", "stars"];
    return (fields || []).filter((f) => {
      const reasonCode = normalizeSkipReason(f?.reason);
      if (reasonCode !== "not_in_profile" && (!includeLowConfidence || reasonCode !== "low_confidence")) {
        return false;
      }
      if (isPrivacySkippedField(f)) return false;
      const key = skippedFieldKeyLower(f);
      if (!key) return false;
      if (key.includes("captcha")) return false;
      return !skipFromQA.some((s) => key.includes(s.toLowerCase()));
    });
  }

  function isBotUISkippedField(field = {}) {
    const labelLower = skippedFieldLabel(field).toLowerCase();
    const keyLower = skippedFieldKey(field).toLowerCase();
    const botUIPatterns = [
      "ask me anything",
      "type here",
      "type anything",
      "formpilot",
      "fp-bot"
    ];
    return botUIPatterns.some((p) => labelLower.includes(p) || keyLower.includes(p));
  }

  function getEnumChips(key) {
    const normalized = String(key || "").trim();
    const lower = normalized.toLowerCase();

    if (normalized === "phoneType") {
      return ["Mobile", "Home", "Work"];
    }
    if (lower.includes("smsoptin")) {
      return ["Yes, text me", "No thanks"];
    }
    if (lower.includes("candidateselfidentifyaspriorworker")) {
      return ["No, first time", "Yes, I have"];
    }

    const enums = {
      workAuthUS: ["Yes \u2014 citizen/PR", "Yes \u2014 with visa", "No"],
      workModePreference: ["Remote", "Hybrid", "On-site"],
      relocate: ["Yes", "No", "Maybe"],
      gender: ["Male", "Female", "Non-binary", "Prefer not to say"]
    };
    return enums[String(key || "").trim()] || null;
  }

  function parseFieldValue(text) {
    const match = String(text || "").trim().match(/^(.+?)\s*[;:=]\s*(.+)$/);
    if (!match) return null;
    return {
      label: match[1].trim(),
      value: match[2].trim()
    };
  }

  function inferKeyFromLabel(label) {
    const text = String(label || "").toLowerCase().trim();
    const patterns = [
      [/first.?name|given.?name/, "firstName"],
      [/last.?name|family.?name|surname/, "lastName"],
      [/full.?name|your.?name|^name$/, "fullName"],
      [/email/, "email"],
      [/phone|mobile|cell|tel/, "phone"],
      [/phone.?type|device.?type/, "phoneType"],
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
      [/how.*hear|referral|source/, "hearAboutUs"],
      [/cover.?letter/, "coverLetter"]
    ];
    for (const [pattern, key] of patterns) {
      if (pattern.test(text)) return key;
    }
    return null;
  }

  async function saveFieldAnswer(key, value) {
    const fieldKey = String(key || "").trim();
    if (!fieldKey || fieldKey.startsWith("input:")) return;

    const lowerKey = fieldKey.toLowerCase();
    let resolvedValue = value;

    if (fieldKey === "phoneType") {
      const v = String(value || "").toLowerCase();
      if (v.includes("home")) resolvedValue = "Home";
      else if (v.includes("work") || v.includes("office")) resolvedValue = "Work";
      else resolvedValue = "Mobile";
    } else if (lowerKey.includes("smsoptin")) {
      const v = String(value || "").toLowerCase();
      resolvedValue = value === true || v.startsWith("yes");
    } else if (lowerKey.includes("candidateselfidentifyaspriorworker")) {
      const v = String(value || "").toLowerCase();
      resolvedValue = v.startsWith("yes") ? "yes" : "no";
    }

    const fieldsPatch = { [fieldKey]: resolvedValue };
    if (fieldKey === "fullName" && String(value || "").trim()) {
      const fullName = String(value).trim();
      const parts = fullName.split(/\s+/);
      fieldsPatch.fullName = fullName;
      fieldsPatch.firstName = parts[0] || "";
      fieldsPatch.lastName = parts.slice(1).join(" ");
    }

    await chrome.runtime.sendMessage({
      type: "FP_BG",
      action: BG_ACTIONS.SAVE_PROFILE,
      payload: { fields: fieldsPatch }
    });
  }

  function isAIConfigured(settings = {}) {
    return Boolean(settings?.aiProvider && settings.aiProvider !== "none");
  }

  async function ensureProfileContext() {
    if (botState.currentProfile) {
      return {
        profile: botState.currentProfile,
        settings: botState.currentSettings || {},
        rules: botState.currentRules || []
      };
    }
    const res = await chrome.runtime.sendMessage({
      type: "FP_BG",
      action: BG_ACTIONS.GET_PROFILE_FOR_FILL,
      payload: { confirmed: false }
    });
    if (!res?.ok || !res.profile) return null;
    botState.currentProfile = res.profile;
    botState.currentSettings = res.settings || {};
    botState.currentRules = res.rules || [];
    return { profile: res.profile, settings: res.settings || {}, rules: res.rules || [] };
  }

  function findCoverLetterTextarea() {
    const sig = String(botState.coverLetterSig || "");
    if (sig) {
      const bySig = document.querySelector(`textarea[data-formpilot-cover-sig="${CSS.escape(sig)}"]`);
      if (bySig) return bySig;
    }
    const fallback = Array.from(document.querySelectorAll("textarea")).find((ta) => {
      const id = ta.id || "";
      const name = ta.name || "";
      const placeholder = ta.getAttribute("placeholder") || "";
      let label = "";
      if (id) {
        const lbl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
        label = lbl?.innerText || lbl?.textContent || "";
      }
      const text = `${id} ${name} ${placeholder} ${label}`.toLowerCase();
      return /cover.?letter|why.+role|why.+company|tell us about|introduce yourself/i.test(text);
    });
    return fallback || null;
  }

  function applyCoverLetter(letter, focusAfter = false) {
    const ta = findCoverLetterTextarea();
    if (!ta) {
      addBotMessage("I couldn't find the cover letter field. Open that field and try again.");
      return;
    }
    fillField(ta, letter);
    if (focusAfter) ta.focus();
  }

  async function generateCoverLetter() {
    addBotMessage("Writing your cover letter... \u270D\uFE0F");

    let ctx;
    try {
      ctx = await ensureProfileContext();
    } catch {
      ctx = null;
    }

    if (!ctx?.profile) {
      addBotMessage("I need your profile loaded first. Click Fill This Form \u2728 and try again.");
      return;
    }

    const profileFields =
      ctx.profile && typeof ctx.profile.fields === "object"
        ? ctx.profile.fields
        : (ctx.profile || {});
    const jobContext = extractJobContext();
    const prompt = buildCoverLetterPrompt(profileFields, jobContext);

    let letter = "";
    let usedFallback = false;

    if (isAIConfigured(ctx.settings)) {
      try {
        const res = await chrome.runtime.sendMessage({
          type: "FP_BG",
          action: BG_ACTIONS.AI_COMPLETE,
          payload: { prompt }
        });
        letter = String(res?.result?.answer || "").trim();
      } catch {
        letter = "";
      }
    } else {
      addBotMessage(
        "I need an AI key to write fully personalized cover letters. " +
        "I can still draft a strong version now."
      );
    }

    if (!letter) {
      letter = buildFallbackCoverLetter(profileFields, jobContext);
      usedFallback = true;
    }

    botState.latestCoverLetter = letter;
    addCoverLetterPreview(letter);
    if (usedFallback) {
      addBotMessage("Draft ready. Add an AI key in Dashboard settings for deeper tailoring.");
    }

    setChips([
      {
        label: "Use this",
        onClick: () => {
          clearChips();
          applyCoverLetter(letter, false);
          addBotMessage("Done! Review it before you submit.");
        }
      },
      {
        label: "Regenerate",
        onClick: async () => {
          clearChips();
          await generateCoverLetter();
        }
      },
      {
        label: "Edit first",
        onClick: () => {
          clearChips();
          applyCoverLetter(letter, true);
          addBotMessage("I've added it to the field. Edit it, then submit when ready.");
        }
      }
    ]);
  }

  async function saveAnswer(key, value) {
    if (!key) return false;
    const fieldKey = String(key).trim();
    const fieldsPatch = { [fieldKey]: value };
    if (fieldKey === "fullName" && String(value || "").trim()) {
      const fullName = String(value).trim();
      const parts = fullName.split(/\s+/);
      fieldsPatch.fullName = fullName;
      fieldsPatch.firstName = parts[0] || "";
      fieldsPatch.lastName = parts.slice(1).join(" ");
    }
    try {
      await chrome.runtime.sendMessage({
        type: "FP_BG",
        action: BG_ACTIONS.SAVE_PROFILE,
        payload: { patch: { fields: fieldsPatch } }
      });
      return true;
    } catch {
      return false;
    }
  }

  function tryFindElement(skip) {
    const token = String(skip?.fieldId || "").split(":").pop() || "";
    if (skip?.key) {
      let byName = document.querySelector(`[name="${CSS.escape(skip.key)}"]`);
      if (byName) return byName;
      const byId = document.getElementById(skip.key);
      if (byId) return byId;
    }
    if (token) {
      const byId = document.getElementById(token);
      if (byId) return byId;
      const byName = document.querySelector(`[name="${CSS.escape(token)}"]`);
      if (byName) return byName;
    }
    return null;
  }

  async function fillSkippedField(skip, value) {
    const ok = await saveAnswer(skip.key, value);
    if (!ok) {
      addBotMessage("I couldn't save that answer yet.");
      return;
    }

    const target = tryFindElement(skip);
    if (!target) {
      addBotMessage("Saved! \u2705 I'll use that next time.");
      return;
    }
    fillField(target, value);
    addBotMessage("Got it \u2014 filled! \u2705");
  }

  async function askSkipped(skip) {
    const reasonCode = normalizeSkipReason(skip.reason);
    const label = getFieldLabel(skip.key || skip.fieldKey || skip.fieldId || skip.label || "");

    if (reasonCode === "privacy_rule") {
      addBotMessage(`${label} \u2014 ${reasonText(reasonCode)}`);
      return;
    }

    if (reasonCode === "sensitive") {
      addBotMessage(`${label} \u2014 ${reasonText(reasonCode)}`);
      return;
    }

    addBotMessage(`${label} \u2014 ${reasonText(reasonCode)}`);
    const options = keyChipOptions(skip.key);

    if (options.length > 0) {
      setChips(options.map((o) => ({
        ...o,
        onClick: async () => {
          addUserMessage(o.label);
          clearChips();
          await fillSkippedField(skip, o.value);
        }
      })));
      botState.awaitingSkip = skip;
      return;
    }

    botState.awaitingSkip = skip;
    textInput.placeholder = `Answer for ${label}`;
  }

  async function askNextInlineField() {
    if (botState.inlineQAIndex >= botState.inlineQAFields.length) {
      inlineQAActive = false;
      setInputHandler(null);
      textInput.placeholder = "Ask me anything...";
      clearChips();
      addBotMessage("All saved! Want me to fill the form again with everything? \u2728");
      setChips([
        {
          label: "Yes, fill now \u2728",
          onClick: () => {
            clearChips();
            botState.qaRefillPending = true;
            triggerFillWithConfirm(false);
          }
        },
        {
          label: "I'll review first",
          onClick: () => clearChips()
        }
      ]);
      return;
    }

    const field = botState.inlineQAFields[botState.inlineQAIndex];
    const key = skippedFieldKey(field);
    const label = skippedFieldLabel(field) || "This field";
    addBotMessage(`${label}?`);

    const options = getEnumChips(key);
    if (Array.isArray(options) && options.length > 0) {
      setInputHandler(null);
      setChips(options.map((opt) => ({
        label: opt,
        value: opt,
        onClick: async (val) => {
          try {
            addUserMessage(val);
            clearChips();
            await saveFieldAnswer(key, val);
            addBotMessage("Got it \u2705");
            botState.inlineQAIndex += 1;
            await askNextInlineField();
          } catch {
            inlineQAActive = false;
            setInputHandler(null);
            textInput.placeholder = "Ask me anything...";
            addBotMessage("I couldn't save that answer. Try again.");
          }
        }
      })));
      return;
    }

    clearChips();
    textInput.placeholder = `Answer for ${label}`;
    setInputHandler(async (val) => {
      try {
        addUserMessage(val);
        await saveFieldAnswer(key, val);
        addBotMessage("Got it \u2705");
        botState.inlineQAIndex += 1;
        await askNextInlineField();
      } catch {
        inlineQAActive = false;
        setInputHandler(null);
        textInput.placeholder = "Ask me anything...";
        addBotMessage("I couldn't save that answer. Try again.");
      }
    });
  }

  async function resolveCurrentQAAnswer(userText) {
    const text = String(userText || "").trim();
    if (!inlineQAActive || !text) return;

    try {
      const field = botState.inlineQAFields[botState.inlineQAIndex];
      if (!field) {
        inlineQAActive = false;
        setInputHandler(null);
        textInput.placeholder = "Ask me anything...";
        return;
      }

      const key = skippedFieldKey(field);
      let answer = text;
      const options = getEnumChips(key);
      if (Array.isArray(options) && options.length > 0) {
        const lower = text.toLowerCase();
        const matched =
          options.find((opt) => String(opt).toLowerCase() === lower) ||
          options.find((opt) => String(opt).toLowerCase().includes(lower)) ||
          options.find((opt) => lower.includes(String(opt).toLowerCase()));
        if (matched) answer = matched;
      }

      addUserMessage(text);
      clearChips();
      await saveFieldAnswer(key, answer);
      addBotMessage("Got it \u2705");
      botState.inlineQAIndex += 1;
      await askNextInlineField();
    } catch {
      inlineQAActive = false;
      setInputHandler(null);
      textInput.placeholder = "Ask me anything...";
      addBotMessage("I couldn't save that answer. Try again.");
    }
  }

  async function startInlineQA(fields) {
    inlineQAActive = true;
    botState.inlineQAFields = Array.isArray(fields) ? [...fields] : [];
    botState.inlineQAIndex = 0;
    botState.awaitingSkip = null;
    setInputHandler(null);
    clearChips();
    try {
      await askNextInlineField();
    } catch {
      inlineQAActive = false;
      setInputHandler(null);
      textInput.placeholder = "Ask me anything...";
      addBotMessage("I couldn't continue Q&A right now.");
    }
  }

  async function callAgentAI(prompt, timeoutMs = 8000) {
    const response = await Promise.race([
      chrome.runtime.sendMessage({
        type: "FP_BG",
        action: BG_ACTIONS.AI_COMPLETE,
        payload: { prompt }
      }),
      sleep(timeoutMs).then(() => null)
    ]);
    const answer = String(response?.result?.answer || "").trim();
    return answer || null;
  }

  function buildAgentPrompt(
    userMessage,
    profile,
    formFields,
    filledFields,
    skippedFields,
    history
  ) {
    const f = profile?.fields && typeof profile.fields === "object"
      ? profile.fields
      : (profile || {});
    const skippedList = (skippedFields || [])
      .slice(0, 12)
      .map((field) => `- ${field?.label || skippedFieldLabel(field) || field?.key || field?.fieldId || "Unknown field"}`)
      .join("\n") || "none";
    const hist = (history || [])
      .slice(-6)
      .map((m) => `${m.role}: ${m.content}`)
      .join("\n");

    return `You are FormPilot Agent - an intelligent assistant that fills job applications by having a conversation.

## WHO YOU ARE
- You fill forms automatically
- You ask for missing info naturally
- You understand context and intent
- You are concise - max 2 sentences
- You ALWAYS take action, never just acknowledge

## CANDIDATE PROFILE
Name: ${[f.firstName || "", f.lastName || ""].join(" ").trim()}
Email: ${f.email || "(not set)"}
Phone: ${f.phone || "(not set)"}
Title: ${f.currentTitle || ""}
Company: ${f.currentCompany || ""}
Location: ${f.locationCity || f.city || ""} ${f.locationState || f.state || ""}
LinkedIn: ${f.linkedin || "(not set)"}
Work Auth: ${f.workAuthUS || ""}
Skills: ${(f.skills || []).slice(0, 8).join(", ")}
Education: ${f.education?.[0]?.degree || ""} ${f.education?.[0]?.school || ""}
Field of Study: ${f.fieldOfStudy || f.education?.[0]?.major || ""}
Country: ${f.country || "United States"}
Salary Target: ${f.desiredSalary || ""}
Start Date: ${f.availableStartDate || ""}
Relocate: ${f.relocate || ""}
Work Mode: ${f.workModePreference || ""}

## CURRENT FORM STATE
Fields detected: ${(formFields || []).length}
Fields filled: ${(filledFields || []).length}
Fields needing input:
${skippedList}

## CONVERSATION HISTORY
${hist || "none"}

## USER JUST SAID
"${String(userMessage || "").trim()}"

## YOUR RESPONSE RULES
1. If user says fill/go/start/try/again:
   Respond: ACTION:FILL
2. If user provides a value for a field:
   Respond: ACTION:SAVE field=X value=Y
   Then: ACTION:FILL
3. If user asks what you need:
   List pending fields naturally and ask first one
4. If user answers a question:
   Respond: ACTION:SAVE field=X value=Y and then fill or ask next
5. If form has no data for a field:
   Ask conversationally for it
6. If unclear:
   Ask ONE clarifying question
7. Never say "noted" without an action

## RESPONSE FORMAT
ACTION:FILL
ACTION:SAVE field=linkedin value=https://...
ACTION:SAVE field=hearAboutUs value=LinkedIn
ACTION:SAVE field=smsOptIn value=false
ACTION:ASK What's your LinkedIn URL?
TEXT:Got it! Filling now...

You can combine multiple actions.
For pure conversation, still include an action when possible.`;
  }

  function normalizeAgentFieldKey(rawField) {
    const cleaned = String(rawField || "")
      .trim()
      .replace(/^["'`]|["'`]$/g, "")
      .replace(/\.$/, "");
    if (!cleaned) return "";
    const inferred = inferKeyFromLabel(cleaned);
    if (inferred) return inferred;
    if (/^[a-zA-Z_][\w.]*$/.test(cleaned)) return cleaned;
    return cleaned.toLowerCase().replace(/[^\w]+/g, "_").replace(/^_+|_+$/g, "");
  }

  function coerceAgentValue(rawValue) {
    const trimmed = String(rawValue || "").trim().replace(/^["'`]|["'`]$/g, "");
    const lower = trimmed.toLowerCase();
    if (lower === "true") return true;
    if (lower === "false") return false;
    return trimmed;
  }

  async function executeAgentResponse(rawResponse) {
    const lines = String(rawResponse || "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);

    let textToShow = "";
    let shouldFill = false;
    let savedAny = false;
    let askedAny = false;

    for (const line of lines) {
      if (/^ACTION:FILL$/i.test(line)) {
        shouldFill = true;
        continue;
      }

      const saveMatch = line.match(/^ACTION:SAVE\s+field=([^\s]+)\s+value=(.+)$/i);
      if (saveMatch) {
        const key = normalizeAgentFieldKey(saveMatch[1]);
        const typedVal = coerceAgentValue(saveMatch[2]);
        if (key) {
          await saveFieldAnswer(key, typedVal);
          collectedAnswers[key] = typedVal;
          savedAny = true;
          console.log("[FP Agent] Saved:", key, "=", typedVal);
        }
        continue;
      }

      if (/^ACTION:ASK\s+/i.test(line)) {
        const question = line.replace(/^ACTION:ASK\s*/i, "").trim();
        if (question) {
          textToShow = question;
          askedAny = true;
          agentState = AgentState.ASKING;
        }
        continue;
      }

      if (/^TEXT:/i.test(line)) {
        textToShow = line.replace(/^TEXT:\s*/i, "").trim();
        continue;
      }

      if (!/^ACTION:/i.test(line)) {
        textToShow = `${textToShow} ${line}`.trim();
      }
    }

    if (textToShow) {
      addBotMessage(textToShow);
      pushConversation("assistant", textToShow);
    }

    if (shouldFill) {
      await sleep(400);
      await triggerFillWithConfirm(false);
      return { acted: true, shouldFill: true, savedAny, askedAny };
    }

    if (savedAny && agentState !== AgentState.ASKING) {
      setChips([{
        label: "Fill form now \u2728",
        onClick: async () => {
          clearChips();
          await triggerFillWithConfirm(false);
        }
      }]);
      return { acted: true, shouldFill: false, savedAny, askedAny };
    }

    return {
      acted: Boolean(shouldFill || savedAny || askedAny),
      shouldFill: false,
      savedAny,
      askedAny
    };
  }

  async function askNextPendingField() {
    if (currentFieldIndex >= pendingFields.length) {
      pendingFields = [];
      currentFieldIndex = 0;
      setInputHandler(null);
      agentState = AgentState.IDLE;
      addBotMessage("All set! Filling now \u2728");
      pushConversation("assistant", "All set! Filling now \u2728");
      await sleep(400);
      await triggerFillWithConfirm(false);
      return;
    }

    const field = pendingFields[currentFieldIndex];
    const label = field?.label || skippedFieldLabel(field) || field?.key || field?.fieldId || "this field";
    const profileCtx = await ensureProfileContext();
    const f = profileCtx?.profile?.fields || profileCtx?.profile || {};

    const askPrompt = `You are FormPilot filling a job application. You need to ask the user for one missing piece of information.

Field needed: "${label}"
Candidate name: ${f.firstName || "there"}

Ask for this in ONE short, friendly, natural sentence. No preamble.
Examples:
- "What's your LinkedIn URL?"
- "Did you hear about this role through LinkedIn?"
- "What field did you study in college?"
- "Are you open to receiving SMS updates?"

Just the question, nothing else.`;

    let question = await callAgentAI(askPrompt, 3000);
    if (!question) question = `What is your ${label}?`;
    question = question.replace(/^TEXT:\s*/i, "").trim();

    addBotMessage(question);
    pushConversation("assistant", question);
    agentState = AgentState.WAITING;

    const captureAnswer = async (answer) => {
      const userAnswer = String(answer || "").trim();
      if (!userAnswer) return;

      addUserMessage(userAnswer);
      pushConversation("user", userAnswer);

      const targetKey =
        normalizeAgentFieldKey(field?.key || field?.fieldKey || label) ||
        inferKeyFromLabel(label) ||
        label.toLowerCase().replace(/[^\w]+/g, "_");

      try {
        await saveFieldAnswer(targetKey, userAnswer);
        collectedAnswers[targetKey] = userAnswer;
        addBotMessage("Got it \u2705");
        pushConversation("assistant", "Got it \u2705");
      } catch {
        addBotMessage("I couldn't save that answer. Try once more.");
        pushConversation("assistant", "I couldn't save that answer. Try once more.");
        agentState = AgentState.WAITING;
        setInputHandler(captureAnswer);
        return;
      }

      currentFieldIndex += 1;
      agentState = AgentState.ASKING;
      await sleep(350);
      await askNextPendingField();
    };

    setInputHandler(captureAnswer);
  }

  async function proactivelyAsk(fields) {
    if (!Array.isArray(fields) || fields.length === 0) return;
    pendingFields = [...fields];
    currentFieldIndex = 0;
    agentState = AgentState.ASKING;
    await askNextPendingField();
  }

  async function handleUserMessage(text) {
    const message = String(text || "").trim();
    if (!message) return;

    addUserMessage(message);
    pushConversation("user", message);

    const profileCtx = await ensureProfileContext();
    const profile = profileCtx?.profile || {};
    const formFields = lastScannedFields || [];
    const filled = lastFilledFields || [];
    const skipped = lastSkippedFields || [];

    const prompt = buildAgentPrompt(
      message,
      profile,
      formFields,
      filled,
      skipped,
      conversationHistory
    );

    showTypingIndicator();
    let response = null;
    try {
      response = await callAgentAI(prompt, 8000);
    } catch (err) {
      console.error("[FP Agent] error:", err?.message || err);
      response = null;
    } finally {
      hideTypingIndicator();
    }

    if (!response) {
      const fallbackFieldValue = parseFieldValue(message);
      if (fallbackFieldValue) {
        const fallbackKey =
          inferKeyFromLabel(fallbackFieldValue.label) ||
          fallbackFieldValue.label.toLowerCase().replace(/[^\w]+/g, "_");
        await saveFieldAnswer(fallbackKey, fallbackFieldValue.value);
        addBotMessage(`Got it \u2705 Saved ${fallbackFieldValue.label}. Filling now...`);
        pushConversation("assistant", `Got it! Saved ${fallbackFieldValue.label}. Filling now...`);
        await triggerFillWithConfirm(false);
        return;
      }

      if (/fill|go|start|again|try/i.test(message)) {
        addBotMessage("Filling now \uD83D\uDE80");
        pushConversation("assistant", "Filling now \uD83D\uDE80");
        await triggerFillWithConfirm(false);
        return;
      }

      if ((skipped || []).length > 0) {
        await proactivelyAsk(skipped);
        return;
      }

      addBotMessage("I couldn't map that yet, so I'll run fill and then ask for anything missing.");
      pushConversation(
        "assistant",
        "I couldn't map that yet, so I'll run fill and then ask for anything missing."
      );
      await triggerFillWithConfirm(false);
      return;
    }

    pushConversation("assistant", response);
    const agentOutcome = await executeAgentResponse(response);
    if (!agentOutcome?.acted) {
      addBotMessage("Filling now \uD83D\uDE80");
      pushConversation("assistant", "Filling now \uD83D\uDE80");
      await triggerFillWithConfirm(false);
    }
  }

  async function handleChatSend() {
    const text = textInput.value.trim();
    if (!text) return;
    textInput.value = "";

    if (inlineQAActive) {
      await resolveCurrentQAAnswer(text);
      return;
    }

    if (botState.inputHandler) {
      const handler = botState.inputHandler;
      setInputHandler(null);
      await handler(text);
      return;
    }

    if (botState.awaitingSkip) {
      addUserMessage(text);
      const pending = botState.awaitingSkip;
      botState.awaitingSkip = null;
      textInput.placeholder = "Ask me anything...";
      await fillSkippedField(pending, text);
      return;
    }

    if (COVER_LETTER_CHAT_RE.test(text)) {
      const hasSettings = Boolean(botState.currentSettings);
      if (!hasSettings) {
        try {
          await ensureProfileContext();
        } catch {
          // Continue with fallback logic in generateCoverLetter
        }
      }
      addUserMessage(text);
      pushConversation("user", text);
      await generateCoverLetter();
      return;
    }

    try {
      await handleUserMessage(text);
    } catch (err) {
      console.error("[FP Agent] message handling failed:", err?.message || err);
      addBotMessage("Something went wrong. Try clicking Fill \uD83D\uDE80");
    }
  }
  async function recordMilestone(result) {
    try {
      const rec = await chrome.runtime.sendMessage({
        type: "FP_BG",
        action: BG_ACTIONS.RECORD_JOB,
        payload: {
          company: document.title || "Unknown",
          role: document.title || "Unknown",
          url: location.href,
          platform: result?.adapterUsed || "Generic",
          fieldsFilledCount: result?.filled?.length || 0
        }
      });
      if (rec?.milestone) {
        const cheer = getEncouragement(rec.milestone);
        if (cheer) addBotMessage(cheer);
      }
    } catch {
      // best-effort
    }
  }

  async function waitForFields(maxWait = 3000) {
    const selector = "input:not([type=hidden]),textarea,select";
    const existing = document.querySelectorAll(selector);
    if (existing.length > 2) return existing.length;
    if (!document.body) return existing.length;

    return await new Promise((resolve) => {
      const start = Date.now();
      let settled = false;
      let observer = null;
      let timeoutId = null;

      const finish = (count) => {
        if (settled) return;
        settled = true;
        if (observer) observer.disconnect();
        if (timeoutId) clearTimeout(timeoutId);
        resolve(count);
      };

      observer = new MutationObserver(() => {
        const fields = document.querySelectorAll(selector);
        if (fields.length > 2) {
          finish(fields.length);
          return;
        }
        if (Date.now() - start > maxWait) {
          finish(fields.length);
        }
      });

      observer.observe(document.body, {
        childList: true,
        subtree: true
      });

      timeoutId = window.setTimeout(() => {
        finish(document.querySelectorAll(selector).length);
      }, maxWait);
    });
  }

  async function getPreferences() {
    try {
      const res = await chrome.storage.local.get("fp_preferences");
      return res?.fp_preferences || {};
    } catch {
      return {};
    }
  }

  function isVisibleButton(btn) {
    if (!(btn instanceof Element)) return false;
    const style = window.getComputedStyle(btn);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = btn.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0;
  }

  function findButton(patterns = []) {
    const buttons = Array.from(
      document.querySelectorAll(
        "button, input[type='submit'], input[type='button'], a[role='button'], [role='button']"
      )
    );
    return buttons.find((btn) => {
      if (!isVisibleButton(btn)) return false;
      const txt = String(
        btn.textContent ||
        btn.value ||
        btn.getAttribute("aria-label") ||
        ""
      ).trim();
      return patterns.some((pattern) => pattern.test(txt));
    }) || null;
  }

  async function waitForPageChange(timeout = 3000) {
    const initial = document.body?.innerHTML?.length || 0;
    const start = Date.now();
    return await new Promise((resolve) => {
      const timer = window.setInterval(() => {
        const current = document.body?.innerHTML?.length || 0;
        if (Math.abs(current - initial) > 500) {
          window.clearInterval(timer);
          window.setTimeout(resolve, 800);
          return;
        }
        if (Date.now() - start > timeout) {
          window.clearInterval(timer);
          resolve();
        }
      }, 200);
    });
  }

  async function handlePostFill(answerable = [], reportContext = {}) {
    const beforeAction = typeof reportContext.onBeforeAction === "function"
      ? reportContext.onBeforeAction
      : async () => {};

    if (answerable.length > 0) {
      await beforeAction({ autoAdvancing: false, isLastPage: false, handled: false });
      return { handled: false, autoAdvanced: false, isLastPage: false };
    }

    const prefs = await getPreferences();
    if (prefs.autoAdvance === false) {
      await beforeAction({ autoAdvancing: false, isLastPage: true, handled: false });
      return { handled: false, autoAdvanced: false, isLastPage: true };
    }

    await sleep(500);
    const nextBtn = findButton([
      /^next$/i,
      /^continue$/i,
      /^next step$/i,
      /^save.{0,10}continue$/i,
      /^proceed$/i
    ]);
    const submitBtn = findButton([
      /^submit$/i,
      /^apply now$/i,
      /^submit application$/i,
      /^send application$/i
    ]);

    if (submitBtn) {
      submitBtn.style.outline = "3px solid #F5A623";
      submitBtn.style.outlineOffset = "4px";
      addBotMessage("\uD83C\uDF89 Application complete! Review and click Submit \u2705");
      pushConversation("assistant", "Application complete! Review and click Submit.");
      await beforeAction({ autoAdvancing: false, isLastPage: true, handled: true });
      return { handled: true, autoAdvanced: false, isLastPage: true };
    }

    if (!nextBtn) {
      await beforeAction({ autoAdvancing: false, isLastPage: true, handled: false });
      return { handled: false, autoAdvanced: false, isLastPage: true };
    }

    await beforeAction({ autoAdvancing: true, isLastPage: false, handled: true });

    addBotMessage("Moving to next page \uD83D\uDE80");
    pushConversation("assistant", "Moving to next page.");
    await sleep(600);
    nextBtn.click();
    fpCurrentPageNumber += 1;
    await waitForPageChange();
    window.setTimeout(() => {
      triggerFillWithConfirm(false);
    }, 0);
    return { handled: true, autoAdvanced: true, isLastPage: false };
  }

  function startFieldObserver() {
    if (!document.body) return;
    if (fieldObserver) fieldObserver.disconnect();

    fieldObserver = new MutationObserver((mutations) => {
      if (Date.now() < observerSuppressedUntil) return;
      const hasNewInputs = mutations.some((mutation) =>
        Array.from(mutation.addedNodes || []).some((node) => {
          if (!(node instanceof Element)) return false;
          if (node.matches?.("input,select,textarea,[role='textbox'],[role='combobox'],[role='listbox']")) {
            return !node.closest?.("[data-fp-ui='true'], [data-fp-ignore='true'], #formpilot-ui-host");
          }
          return Boolean(
            node.querySelector?.(
              "input,select,textarea,[role='textbox'],[role='combobox'],[role='listbox']"
            )
          );
        })
      );
      if (!hasNewInputs) return;

      if (observerDebounce) window.clearTimeout(observerDebounce);
      observerDebounce = window.setTimeout(() => {
        if (Date.now() < observerSuppressedUntil || fillInFlight) return;
        console.log("[FP] New fields detected - filling...");
        triggerFillWithConfirm(false);
      }, 1000);
    });

    fieldObserver.observe(document.body, {
      childList: true,
      subtree: true
    });
  }

  function stopFieldObserver() {
    if (fieldObserver) fieldObserver.disconnect();
    fieldObserver = null;
    if (observerDebounce) window.clearTimeout(observerDebounce);
    observerDebounce = null;
  }

  async function handleFillResult(result) {
    fpWaitingForPlan = false;
    fpWaitingForAnswers = false;
    clearPlanTimer();
    botState.lastFillResult = result;
    botState.coverLetterSig = result?.coverLetterField?.element || "";
    const totalFilled = result?.filled?.length || 0;
    const aiFilled = Number(result?.aiFilledCount || 0);
    const profileFilled = Number(result?.profileFilledCount || Math.max(0, totalFilled - aiFilled));
    const mins = calculateMinutesSaved(totalFilled);
    const fileUploadedCount = Number(result?.fileUploadedCount || 0);
    const completedPageNumber = Math.max(1, fpCurrentPageNumber);

    const pageUrl = `${location.origin}${location.pathname}`;
    if (!fpLastFillUrl) {
      fpLastFillUrl = pageUrl;
    } else if (fpLastFillUrl !== pageUrl && Date.now() - fpLastFillAt > 15000) {
      fpCurrentPageNumber = 1;
      fpAllFilledAcrossPages = [];
    }
    fpLastFillUrl = pageUrl;
    fpLastFillAt = Date.now();

    const coverSkipId = result?.coverLetterField?.fieldId || "";
    const allSkipped = (result?.skipped || []).filter((s) => {
      if (s?.fieldId === coverSkipId) return false;
      if (isBotUISkippedField(s)) return false;
      return true;
    });

    const uniqueSeen = new Set();
    const uniqueSkipped = allSkipped.filter((field) => {
      const label = (field?.label || skippedFieldLabel(field) || field?.key || field?.fieldId || "").toLowerCase();
      if (!label) return false;
      if (uniqueSeen.has(label)) return false;
      uniqueSeen.add(label);
      return true;
    });

    const reportFilled = (result?.filled || [])
      .map((item) => reportFilledField(item))
      .filter((item) => item.label);
    const reportSkipped = uniqueSkipped.map((item) => reportSkippedField(item));

    let modalResults = null;
    if (isWorkdayForm()) {
      await chrome.runtime.sendMessage({
        type: "FP_BG",
        action: "TELEGRAM_STATUS",
        payload: {
          message: "⏳ Filling work history and education..."
        }
      }).catch(() => ({ ok: false }));

      modalResults = await handleWorkdayModals(botState.currentProfile || {});
      if (Array.isArray(modalResults?.filled) && modalResults.filled.length > 0) {
        modalResults.filled.forEach((item) => {
          reportFilled.push({
            label: String(item || "Workday modal"),
            value: "filled from profile",
            key: ""
          });
        });
      }
    }

    const coverLetterFill = queueCoverLetterGeneration();
    if (coverLetterFill) {
      reportFilled.push({
        label: String(coverLetterFill.label || "Cover Letter"),
        value: String(coverLetterFill.value || "(generating...)"),
        key: "coverLetter"
      });
    }

    const seenAcross = new Set(
      fpAllFilledAcrossPages.map((item) =>
        `${String(item?.label || "").toLowerCase()}::${String(item?.value || "").toLowerCase()}`
      )
    );
    for (const item of reportFilled) {
      const sig = `${String(item.label || "").toLowerCase()}::${String(item.value || "").toLowerCase()}`;
      if (!seenAcross.has(sig)) {
        seenAcross.add(sig);
        fpAllFilledAcrossPages.push(item);
      }
    }

    const answerable = uniqueSkipped.filter((field) => {
      const reasonCode = normalizeSkipReason(field?.reason);
      return reasonCode === "not_in_profile" || reasonCode === "low_confidence" || !field?.reason;
    });
    const impossible = uniqueSkipped.filter((field) => {
      if (isCaptchaField(field) || isRatingField(field)) return true;
      const reasonCode = normalizeSkipReason(field?.reason);
      return ["sensitive", "file_upload_manual", "resume_upload_manual"].includes(reasonCode);
    });

    botState.lastSkippedFields = answerable;
    lastFilledFields = Array.isArray(result?.filled) ? [...result.filled] : [];
    lastSkippedFields = uniqueSkipped.map((field) => ({
      ...field,
      label: field?.label || skippedFieldLabel(field)
    }));
    lastFillStats = {
      filled: totalFilled,
      aiCount: aiFilled,
      profileCount: profileFilled
    };

    const summary =
      `Filled ${totalFilled} fields \u2705\n` +
      `\uD83E\uDDE0 ${Math.max(0, totalFilled - aiFilled)} from your profile\n` +
      `\u2728 ${aiFilled} written by AI\n` +
      `\u23F1 Saved ~${Math.max(1, mins)} minutes`;
    addBotMessage(summary);
    pushConversation("assistant", summary);

    if (fileUploadedCount > 0) {
      addBotMessage("\uD83D\uDCCE Resume uploaded automatically \u2705");
      pushConversation("assistant", "Resume uploaded automatically.");
    }

    const aiPreviews = Array.isArray(result?.aiPreviews) ? result.aiPreviews : [];
    for (const previewItem of aiPreviews.slice(0, 3)) {
      const label = String(previewItem?.label || "this field");
      const previewText = String(previewItem?.preview || "").trim();
      if (!previewText) continue;
      const previewMessage = `\u2728 I wrote this for "${label}":\n\n"${previewText}"`;
      addBotMessage(previewMessage);
      pushConversation("assistant", `I wrote this for ${label}.`);
    }

    if (impossible.length > 0) {
      const labels = impossible
        .slice(0, 3)
        .map((field) => field?.label || skippedFieldLabel(field) || field?.key || "unknown field")
        .join(", ");
      const manualMessage = `\uD83D\uDD10 These need manual input: ${labels}`;
      addBotMessage(manualMessage);
      pushConversation("assistant", manualMessage);
    }

    const companyName = extractCompanyName();
    const postFillOutcome = await handlePostFill(answerable, {
      onBeforeAction: async (actionState = {}) => {
        await sendTelegramBridgeMessage("TELEGRAM_PAGE_COMPLETE", {
          pageNumber: completedPageNumber,
          filled: reportFilled,
          skipped: reportSkipped,
          modalResults,
          autoAdvancing: Boolean(actionState.autoAdvancing),
          companyName,
          isLastPage: Boolean(actionState.isLastPage)
        });
      }
    });

    const estimatedTotalPages = Math.max(
      completedPageNumber,
      postFillOutcome?.autoAdvanced ? completedPageNumber + 1 : completedPageNumber
    );
    const pageErrors = scanPageErrors();

    await sendTelegramBridgeMessage("TELEGRAM_FILL_COMPLETE", {
      filled: reportFilled,
      skipped: reportSkipped,
      modalResults,
      aiCount: aiFilled,
      resumeUploaded: fileUploadedCount > 0,
      pageTitle: document.title,
      pageNumber: completedPageNumber,
      totalPages: estimatedTotalPages,
      autoAdvanced: Boolean(postFillOutcome?.autoAdvanced),
      companyName,
      isLastPage: Boolean(postFillOutcome?.isLastPage),
      errors: pageErrors
    });

    if (postFillOutcome?.handled) {
      return;
    }

    if (answerable.length > 0) {
      await sleep(800);
      await proactivelyAsk(answerable);
    } else if (uniqueSkipped.length === 0) {
      const doneMessage = "\uD83C\uDF89 Form is complete! Review and submit when ready.";
      addBotMessage(doneMessage);
      pushConversation("assistant", doneMessage);
      agentState = AgentState.IDLE;
    }

    if (result?.coverLetterField?.found && !window.__fpCoverLetterPending) {
      addBotMessage("I found a cover letter field. Want me to write one for you?");
      setChips([
        { label: "Yes, write it", onClick: () => generateCoverLetter() },
        { label: "I'll write it myself", onClick: () => clearChips() }
      ]);
    }

    if ((result?.filled?.length || 0) > 0) {
      await recordMilestone(result);
    }
  }

  async function triggerFillWithConfirm(confirmed = false) {
    if (fillInFlight) {
      console.log("[FP] Fill already in progress");
      return;
    }
    fillInFlight = true;
    observerSuppressedUntil = Date.now() + 1200;
    try {
    agentState = AgentState.FILLING;
    console.log("[FP] Fill triggered");
    const allInputs = document.querySelectorAll("input, textarea, select");
    console.log("[FP] inputs in doc:", allInputs.length);
    console.log("[FP] url:", location.href);

    if (allInputs.length === 0) {
      const iframes = document.querySelectorAll("iframe");
      console.log("[FP] iframes:", iframes.length);
      iframes.forEach((frame, i) => {
        console.log("[FP] iframe", i, String(frame.src || "").substring(0, 60));
        try {
          frame.contentWindow?.postMessage(
            {
              type: IFRAME_FILL_TYPE,
              source: "formpilot",
              profile: cachedProfileForBroadcast || null
            },
            "*"
          );
        } catch {
          // Cross-origin frame access can fail.
        }
      });

      if (iframes.length === 0) {
        addBotMessage(
          "I couldn't find any form fields on this page 🤔\n\n" +
          "Try navigating to the actual application form page."
        );
        return;
      }
    }

    const fieldCount = await waitForFields();
    console.log("[FP] fields after wait:", fieldCount);
    lastScannedFields = captureFormFieldsSnapshot();

    clearChips();
    addBotMessage("Scanning... \uD83D\uDD0D");

    try {
      const res = await chrome.runtime.sendMessage({
        type: "FP_BG",
        action: BG_ACTIONS.GET_PROFILE_FOR_FILL,
        payload: { confirmed }
      });

      if (res?.warning === "duplicate") {
        addBotMessage(res.warningMessage);
        agentState = AgentState.WAITING;
        setChips([
          { label: "Yes, apply again", onClick: () => triggerFillWithConfirm(true) },
          { label: "No, go back", onClick: () => clearChips() }
        ]);
        return;
      }

      if (!res?.ok || !res.profile) {
        addBotMessage("Needs your help \uD83D\uDC4B");
        agentState = AgentState.WAITING;
        return;
      }

      botState.currentProfile = res.profile;
      cachedProfileForBroadcast = res.profile;
      botState.currentSettings = res.settings || {};
      botState.currentRules = res.rules || [];
      triggerFillIframes(res.profile, res.settings || {}, res.rules || [], confirmed);
      const blocker = detectBlockers();
      if (blocker) {
        if (String(blocker.type || "").toUpperCase() === "CAPTCHA") {
          rememberCaptchaPause(confirmed);
        }
        await sendTelegramBridgeMessage("FORM_BLOCKED", blocker);
        addBotMessage(`⚠️ ${blocker.message}`);
        agentState = AgentState.WAITING;
        return;
      }
      captchaResumePending = false;
      captchaResumeConfirmed = false;
      clearCaptchaResumeTimer();

      const snapshot = extractFormSnapshot();
      fpPendingPlan = {
        profile: res.profile,
        settings: res.settings || {},
        rules: res.rules || [],
        confirmed: Boolean(confirmed),
        snapshot,
        autoFilled: []
      };
      const planAck = await sendTelegramBridgeMessage("FORM_SNAPSHOT", snapshot);
      if (planAck?.ok) {
        fpWaitingForPlan = true;
        fpWaitingForAnswers = false;
        addBotMessage("Planning fill strategy... 🧠");
        clearPlanTimer();
        fpPlanTimer = window.setTimeout(async () => {
          if (!fpWaitingForPlan) return;
          fpWaitingForPlan = false;
          fpPendingPlan = null;
          try {
            const fallbackResult = await runFill(res.profile, res.settings || {}, res.rules || []);
            await handleFillResult(fallbackResult);
            startFieldObserver();
            const pillTextFallback = shadow.getElementById("fp-pill-text");
            if (pillTextFallback) {
              const count = fallbackResult?.filled?.length || 0;
              pillTextFallback.textContent = count > 0 ? `${count} filled` : "Ready";
            }
          } catch (err) {
            console.warn("[FP] Plan timeout fallback failed:", err?.message || err);
          }
        }, 12000);
        return;
      }

      fpPendingPlan = null;
      fpWaitingForPlan = false;
      fpWaitingForAnswers = false;
      clearPlanTimer();
      const profileFields =
        res.profile && typeof res.profile.fields === "object"
          ? res.profile.fields
          : {};
      console.log("[FP] Profile loaded, keys:", Object.keys(profileFields));
      console.log("[FP] firstName:", profileFields.firstName);
      let result = await runFill(res.profile, res.settings || {}, res.rules || []);
      const firstScanCount =
        (result?.filled?.length || 0) +
        (result?.skipped?.length || 0) +
        (result?.blocked?.length || 0);
      if (firstScanCount < 3) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const retryResult = await runFill(res.profile, res.settings || {}, res.rules || []);
        const retryScanCount =
          (retryResult?.filled?.length || 0) +
          (retryResult?.skipped?.length || 0) +
          (retryResult?.blocked?.length || 0);
        if (retryScanCount > firstScanCount) {
          result = retryResult;
        }
      }
      await handleFillResult(result);
      startFieldObserver();
      const pillText = shadow.getElementById("fp-pill-text");
      if (pillText) {
        const count = result?.filled?.length || 0;
        pillText.textContent = count > 0 ? `${count} filled` : "Ready";
      }
      if (agentState === AgentState.FILLING) {
        agentState = AgentState.IDLE;
      }
    } catch (err) {
      console.error("[FP] Fill trigger error:", err);
      addBotMessage("Needs your help \uD83D\uDC4B");
      agentState = AgentState.WAITING;
    }
    } finally {
      fillInFlight = false;
      observerSuppressedUntil = Date.now() + 600;
    }
  }

  fpTriggerFillRequest = triggerFillWithConfirm;

  function openCard() {
    const triggerImg = shadow.getElementById("fp-trigger-img");
    const triggerClose = shadow.getElementById("fp-trigger-close");
    card.classList.remove("fp-closing");
    card.classList.add("fp-open");
    pill.classList.add("fp-open");
    if (triggerImg) triggerImg.style.display = "none";
    if (triggerClose) triggerClose.style.display = "block";
    botState.isOpen = true;
  }

  function closeCard() {
    stopFieldObserver();
    const triggerImg = shadow.getElementById("fp-trigger-img");
    const triggerClose = shadow.getElementById("fp-trigger-close");
    card.classList.remove("fp-open");
    card.classList.add("fp-closing");
    botState.isOpen = false;
    window.setTimeout(() => {
      card.classList.remove("fp-closing");
      card.style.display = "none";
      pill.classList.remove("fp-open");
      if (triggerImg) triggerImg.style.display = "block";
      if (triggerClose) triggerClose.style.display = "none";
    }, 200);
  }

  function setPos(x, y) {
    const c = clampPos(x, y, botState.isOpen ? 380 : 60, botState.isOpen ? 580 : 60);
    wrap.style.left = `${c.x}px`;
    wrap.style.top = `${c.y}px`;
    wrap.style.right = "auto";
    wrap.style.bottom = "auto";
  }

  function applyProximityMute(target) {
    if (!(target instanceof Element)) return;
    const tag = (target.tagName || "").toLowerCase();
    if (!["input", "textarea", "select"].includes(tag)) return;

    const a = target.getBoundingClientRect();
    const b = wrap.getBoundingClientRect();
    const dx = Math.max(0, Math.max(a.left - b.right, b.left - a.right));
    const dy = Math.max(0, Math.max(a.top - b.bottom, b.top - a.bottom));
    const dist = Math.hypot(dx, dy);
    if (dist <= 200) wrap.classList.add("fp-muted");
    else wrap.classList.remove("fp-muted");
  }

  function beginDrag(e) {
    if (e.button !== 0) return;
    botState.drag = {
      x: e.clientX,
      y: e.clientY,
      left: parseFloat(wrap.style.left || "0"),
      top: parseFloat(wrap.style.top || "0")
    };
    e.preventDefault();
  }

  function onDrag(e) {
    if (!botState.drag) return;
    const dx = e.clientX - botState.drag.x;
    const dy = e.clientY - botState.drag.y;
    setPos(botState.drag.left + dx, botState.drag.top + dy);
  }

  async function endDrag() {
    if (!botState.drag) return;
    const x = parseFloat(wrap.style.left || "24");
    const y = parseFloat(wrap.style.top || "24");
    const c = clampPos(x, y, botState.isOpen ? 380 : 60, botState.isOpen ? 580 : 60);
    setPos(c.x, c.y);
    await savePos(c.x, c.y);
    botState.drag = null;
  }

  const minBtn = shadow.getElementById("fp-min-btn");
  pill.addEventListener("click", () => {
    if (botState.isOpen) {
      closeCard();
      return;
    }
    card.style.display = "flex";
    openCard();
  });
  pill.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    if (botState.isOpen) closeCard();
    else {
      card.style.display = "flex";
      openCard();
    }
  });
  minBtn?.addEventListener("click", closeCard);
  closeBtn.addEventListener("click", closeCard);
  fillBtn.addEventListener("click", () => triggerFillWithConfirm(false));
  sendBtn.addEventListener("click", handleChatSend);
  textInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleChatSend();
    }
  });

  pill.addEventListener("mousedown", beginDrag);
  head.addEventListener("mousedown", beginDrag);
  document.addEventListener("mousemove", onDrag);
  document.addEventListener("mouseup", endDrag);

  document.addEventListener("focusin", (e) => applyProximityMute(e.target));
  document.addEventListener("focusout", () => {
    window.setTimeout(() => wrap.classList.remove("fp-muted"), 10);
  });

  window.addEventListener("resize", () => {
    const x = parseFloat(wrap.style.left || "24");
    const y = parseFloat(wrap.style.top || "24");
    const c = clampPos(x, y, botState.isOpen ? 380 : 60, botState.isOpen ? 580 : 60);
    setPos(c.x, c.y);
  });

  loadPos().then((pos) => {
    if (pos) setPos(pos.x, pos.y);
    else setPos(window.innerWidth - 100, window.innerHeight - 100);
  });

  addBotMessage("Ready on any form. Open me when you want to fill.");

  botApi = {
    updateState(payload = {}) {
      const text = String(payload.statusText || payload.state || "Ready").slice(0, 28);
      const pillText = shadow.getElementById("fp-pill-text");
      if (pillText) pillText.textContent = text || "Ready";
      if (payload.message) addBotMessage(String(payload.message));
    }
  };
}




