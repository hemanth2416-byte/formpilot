import { parseResumeText, extractTextFromPDF } from "../../shared/resumeParser.js";
import { enhanceResumeWithAI, testAIConnection } from "../../shared/aiClient.js";
import { calculateProfileStrength } from "../../shared/profileStrength.js";
import { getEncouragement } from "../../shared/encouragement.js";

const state = {
  profilePatch: {},
  resumeParsed: null,
  settings: {},
  questionQueue: [],
  qIndex: -1,
  awaitingText: false,
  currentQuestion: null,
  completed: false,
  progressPct: 0,
  resumeSkipTimer: null,
  draftEducation: {},
  draftExperience: {},
  inputMode: "normal",
  onboardingMarked: false,
  questionHistory: [],
  pendingPrefill: ""
};

function byId(...ids) {
  for (const id of ids) {
    const node = document.getElementById(id);
    if (node) return node;
  }
  return null;
}

const el = {
  progressLine: byId("progressBar", "obProgressLine"),
  splash: byId("splash", "obSplash"),
  start: byId("btnStart", "obStart"),
  chat: byId("chat", "obChat"),
  messages: byId("messages", "obMessages"),
  typing: byId("typing", "obTyping"),
  chips: byId("chips", "obChips"),
  inputRow: byId("qaInputArea", "obInputRow"),
  fileInput: byId("fileInput", "obFileInput"),
  textInput: byId("textInput", "obTextInput"),
  send: byId("btnSend", "obSend"),
  final: byId("finalActions", "obFinal"),
  openDashboard: byId("btnOpenDashboard", "btnDashboard", "obOpenDashboard"),
  finish: byId("btnStartApplying", "btnFinish", "obFinish"),
  qaNavRow: byId("qaNavRow"),
  qaBackBtn: byId("qaBackBtn"),
  qaSkipBtn: byId("qaSkipBtn")
};

function setProgress(pct) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  state.progressPct = clamped;
  if (el.progressLine) el.progressLine.style.width = `${clamped}%`;
}

function setUploadProgress(stage, pct) {
  const wrap = document.getElementById("resumeProgress");
  const fill = document.getElementById("uploadProgressFill");
  const label = document.getElementById("uploadStageLabel");
  const pctEl = document.getElementById("uploadStagePct");

  if (!wrap) return;
  wrap.style.display = "block";

  const stages = {
    reading: "📄 Reading file...",
    extracting: "🔍 Extracting content...",
    parsing: "🧠 Parsing resume...",
    enhancing: "🤖 AI enhancement...",
    saving: "💾 Saving profile...",
    done: "✅ Resume processed!"
  };

  if (label) label.textContent = stages[stage] || stage;
  if (fill) fill.style.width = `${Math.max(0, Math.min(100, Number(pct) || 0))}%`;
  if (pctEl) pctEl.textContent = `${Math.max(0, Math.min(100, Number(pct) || 0))}%`;
}

function hideUploadProgress() {
  const wrap = document.getElementById("resumeProgress");
  if (wrap) wrap.style.display = "none";
}

function addBubble(text, who = "bot") {
  const node = document.createElement("div");
  node.className = who === "user" ? "bubble bubble-user" : "bubble bubble-bot fade-in";
  node.textContent = text;
  el.messages.appendChild(node);
  scrollToBottom();
}

async function botSay(text, instant = false) {
  const t = String(text || "").trim();
  if (!t) return;
  el.typing.style.display = "block";
  scrollToBottom();
  if (!instant) {
    const delay = Math.min(1600, Math.max(400, 400 + t.length * 12));
    await new Promise((r) => setTimeout(r, delay));
  }
  el.typing.style.display = "none";
  addBubble(t, "bot");
}

function userSay(text) {
  const t = String(text || "").trim();
  if (!t) return;
  addBubble(t, "user");
  clearChips();
}

function clearChips() {
  el.chips.innerHTML = "";
}

function setChips(items) {
  clearChips();
  for (const item of items || []) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.textContent = item.label;
    chip.addEventListener("mousedown", (e) => {
      e.preventDefault();
      clearChips();
      item.onClick?.(item.value || item.label);
    });
    el.chips.appendChild(chip);
  }
}

async function bg(action, payload = {}) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: "FP_BG", action, payload }, (res) => resolve(res));
  });
}

function isFilled(value) {
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "boolean") return value;
  return String(value ?? "").trim().length > 0;
}

function scrollToBottom() {
  if (!el.messages) return;
  el.messages.scrollTop = el.messages.scrollHeight;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function validateEmail(val) {
  if (!val || !val.trim()) {
    return { ok: false, msg: "Please enter your email." };
  }
  const pattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!pattern.test(val.trim())) {
    return { ok: false, msg: "Try: name@example.com" };
  }
  return { ok: true };
}

function validatePhone(val) {
  if (!val || !val.trim()) {
    return { ok: true };
  }
  const digits = val.replace(/[^0-9]/g, "");
  if (digits.length < 7 || digits.length > 15) {
    return { ok: false, msg: "Enter a valid phone number." };
  }
  return { ok: true };
}

function validateYear(val) {
  if (!val || !val.trim()) {
    return { ok: false, msg: "Please enter a year." };
  }
  const yr = parseInt(val.trim(), 10);
  const now = new Date().getFullYear();
  if (isNaN(yr) || yr < 1950 || yr > now + 1) {
    return { ok: false, msg: `Enter a year between 1950 and ${now}.` };
  }
  return { ok: true };
}

function validateSalary(val) {
  if (!val || !val.trim()) {
    return { ok: false, msg: "Please enter a salary." };
  }
  const input = String(val).trim();
  if (/competitive|negotiable|open/i.test(input)) {
    return { ok: true, normalized: input };
  }
  if (/^\$?\s*\d+(?:\.\d+)?k\+?$/i.test(input)) {
    const amount = parseFloat(input.replace(/[$,\s+k+]/gi, ""));
    return { ok: true, normalized: String(Math.round(amount * 1000)) };
  }
  if (/^\$?\s*\d+(?:\.\d+)?k?\s*-\s*\$?\s*\d+(?:\.\d+)?k?\+?$/i.test(input)) {
    return { ok: true, normalized: input };
  }
  const cleaned = input.replace(/[$,\s]/g, "").toLowerCase();
  const num = cleaned.endsWith("k")
    ? parseFloat(cleaned) * 1000
    : parseFloat(cleaned);
  if (isNaN(num) || num <= 0) {
    return { ok: false, msg: "Enter a number like 120000 or 120k." };
  }
  return { ok: true, normalized: String(Math.round(num)) };
}

function showValidationError(msg) {
  let errEl = document.getElementById("qaValidationError");
  if (!errEl) {
    errEl = document.createElement("p");
    errEl.id = "qaValidationError";
    errEl.className = "qa-error";
    const inputArea = document.getElementById("qaInputArea")
      || document.querySelector(".qa-input-wrap")
      || el.inputRow;
    if (inputArea && inputArea.parentNode) {
      inputArea.parentNode.insertBefore(errEl, inputArea.nextSibling);
    }
  }

  errEl.textContent = msg;
  errEl.style.display = "block";
  errEl.classList.remove("shake");
  void errEl.offsetWidth;
  errEl.classList.add("shake");
}

function clearValidationError() {
  const errEl = document.getElementById("qaValidationError");
  if (errEl) {
    errEl.style.display = "none";
    errEl.textContent = "";
  }
}

function validateQuestionAnswer(questionKey, answer) {
  if (questionKey === "email") return validateEmail(answer);
  if (questionKey === "phone" || questionKey === "alternatePhone") return validatePhone(answer);
  if (questionKey === "eduYear" || questionKey === "graduationYear") return validateYear(answer);
  if (questionKey === "desiredSalary" || questionKey === "salaryMin" || questionKey === "salaryMax") {
    return validateSalary(answer);
  }
  return { ok: true };
}

function updateQaNavVisibility() {
  if (!el.qaNavRow) return;
  const inQAPhase = state.qIndex >= 0
    && state.qIndex < state.questionQueue.length
    && !state.completed;
  el.qaNavRow.style.display = inQAPhase ? "flex" : "none";
  if (el.qaBackBtn) {
    el.qaBackBtn.style.display = state.questionHistory.length > 0 ? "block" : "none";
  }
}

function hasEducation() {
  return Array.isArray(state.profilePatch.education) && state.profilePatch.education.length >= 1;
}

function hasExperience() {
  return Array.isArray(state.profilePatch.experience) && state.profilePatch.experience.length >= 1;
}

function hasSkills() {
  return Array.isArray(state.profilePatch.skills) && state.profilePatch.skills.length >= 3;
}

function profilePatchFromParsed(parsed) {
  return {
    firstName: parsed.firstName || "",
    lastName: parsed.lastName || "",
    email: parsed.email || "",
    phone: parsed.phone || "",
    locationCity: parsed.locationCity || parsed.city || "",
    locationState: parsed.locationState || parsed.state || "",
    city: parsed.city || parsed.locationCity || "",
    state: parsed.state || parsed.locationState || "",
    currentTitle: parsed.currentTitle || "",
    currentCompany: parsed.currentCompany || "",
    yearsExperience: parsed.yearsExperience || "",
    highestDegree: parsed.highestDegree || "",
    university: parsed.university || "",
    linkedin: parsed.linkedin || "",
    github: parsed.github || "",
    website: parsed.website || "",
    education: Array.isArray(parsed.education) ? parsed.education : [],
    experience: Array.isArray(parsed.experience) ? parsed.experience : [],
    skills: Array.isArray(parsed.skills) ? parsed.skills : []
  };
}

function normalizeFieldLabel(key) {
  const map = {
    firstName: "First name",
    lastName: "Last name",
    email: "Email",
    phone: "Phone",
    locationCity: "City",
    locationState: "State",
    currentTitle: "Current title",
    currentCompany: "Current company",
    education: "Education",
    experience: "Experience",
    skills: "Skills"
  };
  return map[key] || key;
}

async function loadState() {
  try {
    const res = await bg("GET_STATE", {});
    const st = res?.state || {};
    const profile = st?.profilesById?.[st?.activeProfileId] || {};
    state.profilePatch = { ...(profile.fields || {}) };
    state.settings = { ...(st.settings || {}) };
  } catch {
    state.profilePatch = {};
    state.settings = {};
  }
}

function detectProviderFromKey(key) {
  if (key.startsWith("sk-ant-")) return "claude";
  if (key.startsWith("sk-")) return "openai";
  if (key.startsWith("AIza")) return "gemini";
  return "unknown";
}

async function tryProvider(provider, key) {
  const settings = { aiProvider: provider, apiKey: key };
  const test = await testAIConnection(settings);
  if (!test?.ok) return null;
  return settings;
}

async function resolveAndTestKey(key) {
  const guess = detectProviderFromKey(key);
  if (guess !== "unknown") {
    return tryProvider(guess, key);
  }
  const providers = ["claude", "openai", "gemini"];
  for (const provider of providers) {
    const ok = await tryProvider(provider, key);
    if (ok) return ok;
  }
  return null;
}

async function saveProfilePatch(patch) {
  if (!patch || typeof patch !== "object") return;
  state.profilePatch = { ...state.profilePatch, ...patch };
  console.log("[FP Onboard] saving fields:", Object.keys(patch));
  const saveRes = await bg("SAVE_PROFILE", { fields: patch });
  console.log("[FP] save result:", saveRes);
  console.log("[FP] patch.skills:", patch.skills);
  console.log("[FP] patch.skills length:", patch.skills?.length);
}

async function saveAnswer(key, value) {
  if (!key) return;
  state.profilePatch = { ...state.profilePatch, [key]: value };
  await bg("SAVE_PROFILE", {
    fields: { [key]: value }
  });
}

async function extractPDFText(file) {
  const pdfjsLib = window["pdfjs-dist/build/pdf"] || window.pdfjsLib;
  if (typeof pdfjsLib !== "undefined" && pdfjsLib?.GlobalWorkerOptions) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("shared/pdf.worker.min.js");
  }
  return extractTextFromPDF(file);
}

async function extractWordText(file) {
  const mammoth = window.mammoth;
  if (!mammoth) throw new Error("Word parser unavailable");
  const buf = await file.arrayBuffer();
  const out = await mammoth.extractRawText({ arrayBuffer: buf });
  return out.value || "";
}

async function extractFromFile(file) {
  const name = (file?.name || "").toLowerCase();
  if (name.endsWith(".pdf")) return extractPDFText(file);
  if (name.endsWith(".doc") || name.endsWith(".docx")) return extractWordText(file);
  if (name.endsWith(".txt")) return file.text();
  throw new Error("Unsupported file type");
}

async function storeResumeFile(file) {
  if (!file) return false;
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      const base64 = e?.target?.result;
      try {
        const resumeFields = {
          resumeFileName: file.name,
          resumeFileData: base64,
          resumeFileType: file.type || "application/pdf",
          resumeFileSize: file.size,
          resumeUploadedAt: new Date().toISOString()
        };
        await bg("SAVE_PROFILE", { fields: resumeFields });
        state.profilePatch = { ...state.profilePatch, ...resumeFields };
        console.log("[FP Onboard] Resume stored:", file.name, file.size, "bytes");
        resolve(true);
      } catch (err) {
        console.error("[FP Onboard] Resume store failed:", err);
        resolve(false);
      }
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function inferNameFromFileName(fileName) {
  const base = String(fileName || "")
    .replace(/\.[^.]+$/, "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/resume|cv/gi, " ")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const parts = base.split(" ").filter(Boolean);
  if (parts.length < 2 || parts.length > 4) return null;
  if (parts.some((p) => /\d/.test(p))) return null;

  const clean = parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase());
  return { firstName: clean[0], lastName: clean.slice(1).join(" ") };
}

function buildKnownProfileSummary(fields) {
  const fullName = [fields.firstName, fields.lastName].filter(Boolean).join(" ").trim();
  const lines = [
    `Name: ${fullName || "(missing)"}`,
    `Email: ${fields.email || "(missing)"}`,
    `Phone: ${fields.phone || "(missing)"}`,
    `Location: ${[fields.locationCity || fields.city, fields.locationState || fields.state].filter(Boolean).join(", ") || "(missing)"}`,
    `Current role: ${fields.currentTitle || "(missing)"}`,
    `Current company: ${fields.currentCompany || "(missing)"}`,
    `Skills: ${Array.isArray(fields.skills) && fields.skills.length ? fields.skills.slice(0, 8).join(", ") : "(missing)"}`
  ];
  return lines.join("\n");
}

function resolvePostOnboardingMessage(input, fields) {
  const text = String(input || "").toLowerCase().trim();
  if (!text) return "";

  if (text.includes("what do you know") || text.includes("my details")) {
    return `Here is what I currently have:\n${buildKnownProfileSummary(fields)}`;
  }

  if (text.includes("what is my name") || text === "my name" || text.includes("who am i")) {
    const fullName = [fields.firstName, fields.lastName].filter(Boolean).join(" ").trim();
    if (fullName) return `Your name is ${fullName}.`;
    return "I do not have your name saved yet. Tell me your first and last name and I will save it.";
  }

  if (text.includes("skills") && Array.isArray(fields.skills) && fields.skills.length) {
    return `Top saved skills: ${fields.skills.slice(0, 10).join(", ")}`;
  }

  return "";
}

function showExtractedSummary(parsed) {
  const lines = [];
  const name = [parsed.firstName, parsed.lastName].filter(Boolean).join(" ");
  if (name) lines.push(`\uD83D\uDC64 ${name}`);
  if (parsed.currentTitle || parsed.currentCompany) {
    const role = [parsed.currentTitle, parsed.currentCompany ? `at ${parsed.currentCompany}` : ""].join(" ").trim();
    lines.push(`\uD83D\uDCBC ${role}`);
  }
  if (Array.isArray(parsed.education) && parsed.education.length) lines.push(`\uD83C\uDF93 ${parsed.education.length} education entries`);
  if (Array.isArray(parsed.experience) && parsed.experience.length) lines.push(`\uD83D\uDCBC ${parsed.experience.length} work experiences`);
  if (Array.isArray(parsed.skills) && parsed.skills.length) lines.push(`\uD83D\uDEE0 ${parsed.skills.length} skills`);
  return lines;
}

function showPasteComposer() {
  clearChips();
  const wrap = document.createElement("div");
  wrap.className = "paste-wrap";

  const ta = document.createElement("textarea");
  ta.placeholder = "Paste resume text here...";
  ta.className = "chat-input";

  const parseBtn = document.createElement("button");
  parseBtn.className = "btn-cta btn-cta-sm";
  parseBtn.textContent = "Parse resume text";

  const helper = document.createElement("div");
  helper.className = "paste-help";
  helper.textContent = "Tip: add as much detail as possible for better extraction.";

  parseBtn.addEventListener("click", async () => {
    const text = ta.value.trim();
    if (!text) {
      await botSay("Please paste your resume text first.");
      return;
    }
    userSay("Pasted resume text");
    await processResume(text);
  });

  wrap.appendChild(ta);
  wrap.appendChild(parseBtn);
  wrap.appendChild(helper);
  el.chips.appendChild(wrap);
}

async function processResume(text, sourceFileName = "") {
  setUploadProgress("parsing", 55);
  let parsed = parseResumeText(text || "");
  if (!parsed.firstName || !parsed.lastName) {
    const inferred = inferNameFromFileName(sourceFileName);
    if (inferred) {
      parsed = {
        ...parsed,
        firstName: parsed.firstName || inferred.firstName,
        lastName: parsed.lastName || inferred.lastName
      };
    }
  }
  if (state.settings.aiProvider && state.settings.aiProvider !== "none" && state.settings.apiKey) {
    setUploadProgress("enhancing", 75);
    try {
      const enhanced = await enhanceResumeWithAI(text, state.settings);
      if (enhanced && typeof enhanced === "object") parsed = { ...parsed, ...enhanced };
    } catch {
      // Keep regex parse result.
    }
  }

  state.resumeParsed = parsed;
  const patch = profilePatchFromParsed(parsed);
  setUploadProgress("saving", 90);
  await saveProfilePatch(patch);
  setUploadProgress("done", 100);
  setTimeout(hideUploadProgress, 1500);

  await botSay(getEncouragement("onboarding_resume_success"));
  const bullets = showExtractedSummary(parsed);
  if (bullets.length) {
    await botSay(bullets.join("\n"), true);
  }

  if (parsed.firstName || parsed.lastName) {
    await botSay(
      "You've got a strong profile. I only need a few quick things your resume did not cover \uD83D\uDE0A"
    );
  } else {
    await botSay(
      "Got your resume. Extracted what I could. I will ask a few quick questions to fill the rest \u2728"
    );
  }

  if (state.resumeSkipTimer) {
    clearTimeout(state.resumeSkipTimer);
    state.resumeSkipTimer = null;
  }

  setProgress(50);
  await startQAPhase();
}

async function startApiKeyPhase() {
  setProgress(15);
  await botSay(
    "Hey! So glad you're here \uD83D\uDC4B\n\n" +
    "To make me really smart I need an AI key.\n" +
    "This lets me write cover letters, understand\n" +
    "tricky questions and fill complex forms.\n\n" +
    "Just paste any key here \u2014 I'll figure out\n" +
    "the rest automatically \uD83D\uDE80"
  );

  el.textInput.placeholder = "Paste your AI key here...";
  setChips([
    {
      label: "Skip for now",
      value: "skip",
      onClick: async () => {
        userSay("Skip for now");
        state.settings.aiProvider = "none";
        state.settings.apiKey = "";
        await botSay(
          "No problem. I can still fill most fields automatically.\n" +
          "You can add an AI key later in Dashboard settings \u2728"
        );
        setProgress(25);
        await startResumePhase();
      }
    }
  ]);

  state.awaitingText = true;
  state.currentQuestion = {
    key: "apiKey",
    parse: async (value) => {
      const key = String(value || "").trim();
      if (!key) return { ok: false, message: "Paste a key or skip for now." };
      const resolved = await resolveAndTestKey(key);
      if (!resolved) {
        return {
          ok: false,
          message:
            "Hmm, that key did not work \uD83E\uDD14\n" +
            "Double-check it and try again, or skip for now and add it later."
        };
      }
      await bg("SAVE_SETTINGS", { settings: resolved });
      state.settings = { ...state.settings, ...resolved };
      return { ok: true, value: resolved };
    },
    onSuccess: async (result) => {
      userSay(`${result.aiProvider} connected \u2705`);
      await botSay(`${getEncouragement("onboarding_question_answer")} Your AI brain is ready \uD83E\uDDE0`);
      setProgress(25);
      await startResumePhase();
    }
  };
}

async function startResumePhase() {
  setProgress(30);
  state.inputMode = "normal";
  hideUploadProgress();
  if (el.qaNavRow) el.qaNavRow.style.display = "none";
  await botSay(
    "Now let's get to know you! \uD83D\uDCC4\n\n" +
    "Drop your resume here and I'll extract\n" +
    "everything \u2014 experience, education,\n" +
    "skills, all of it.\n\n" +
    "The more you give me now the less\n" +
    "I'll need to ask later \u2728"
  );

  setChips([
    { label: "\uD83D\uDCC4 Upload PDF", value: "pdf", onClick: () => triggerFilePick(".pdf") },
    { label: "\uD83D\uDCC4 Upload Word", value: "word", onClick: () => triggerFilePick(".doc,.docx") },
    { label: "\uD83D\uDCCE Paste text", value: "paste", onClick: showPasteComposer }
  ]);

  state.awaitingText = false;
  state.currentQuestion = null;

  state.resumeSkipTimer = setTimeout(() => {
    setChips([
      { label: "\uD83D\uDCC4 Upload PDF", value: "pdf", onClick: () => triggerFilePick(".pdf") },
      { label: "\uD83D\uDCC4 Upload Word", value: "word", onClick: () => triggerFilePick(".doc,.docx") },
      { label: "\uD83D\uDCCE Paste text", value: "paste", onClick: showPasteComposer },
      {
        label: "Skip resume for now",
        value: "skip",
        onClick: async () => {
          userSay("Skip resume for now");
          hideUploadProgress();
          await botSay(
            "No worries. I'll learn about you as we go.\n" +
            "Every answer you give me I remember forever \uD83D\uDCC8"
          );
          setProgress(50);
          await startQAPhase();
        }
      }
    ]);
  }, 8000);
}

function pushQuestion(q) {
  if (!q) return;
  state.questionQueue.push(q);
}

function buildQuestionQueue(profilePatch = state.profilePatch, savedFilledKeys = []) {
  state.questionQueue = [];
  const patch = profilePatch || {};
  const saved = new Set(savedFilledKeys || []);
  console.log(
    "[FP] buildQuestionQueue:",
    "skills=", patch.skills?.length || 0,
    "firstName=", patch.firstName || "(none)",
    "savedFilledKeys=", savedFilledKeys?.length || 0
  );

  const hasFirstName = isFilled(patch.firstName) || saved.has("firstName");
  const hasLastName = isFilled(patch.lastName) || saved.has("lastName");
  const hasEmail = isFilled(patch.email) || saved.has("email");
  const hasCurrentTitle = isFilled(patch.currentTitle) || saved.has("currentTitle");
  const hasCurrentCompany = isFilled(patch.currentCompany) || saved.has("currentCompany");
  const hasEducationEntries =
    (Array.isArray(patch.education) && patch.education.length > 0) ||
    saved.has("education");
  const hasExperienceEntries =
    (Array.isArray(patch.experience) && patch.experience.length > 0) ||
    saved.has("experience");
  const hasSkillsEntries =
    (Array.isArray(patch.skills) && patch.skills.length > 0) ||
    saved.has("skills");
  console.log("[FP] hasSkillsEntries:", hasSkillsEntries);

  if (!hasFirstName) {
    pushQuestion({ key: "firstName", prompt: "What is your first name?", text: true, placeholder: "First name" });
  }

  if (!hasLastName) {
    pushQuestion({ key: "lastName", prompt: "What is your last name?", text: true, placeholder: "Last name" });
  }

  if (!hasEmail) {
    pushQuestion({
      key: "email",
      prompt: "📧 Email address\nUsed to fill contact fields\non every application.",
      text: true,
      placeholder: "name@example.com"
    });
  }

  if (!isFilled(patch.workAuthUS)) {
    pushQuestion({
      key: "workAuthUS",
      prompt:
        "🇺🇸 Work Authorization\n" +
        "Are you authorized to work\n" +
        "in the United States?\n" +
        "Required on most applications.",
      chips: [
        { label: "Yes, I'm a citizen/PR", value: "citizen" },
        { label: "Yes, with visa", value: "visa" },
        { label: "No/Other", value: "other" }
      ],
      parse: async (value) => {
        if (value === "citizen") {
          return {
            workAuthUS: "yes",
            requiresSponsorshipNow: "no",
            requiresSponsorshipFuture: "no"
          };
        }
        if (value === "visa") {
          state.questionQueue.splice(state.qIndex + 1, 0, {
            key: "workAuthType",
            prompt: "What visa type should I store?",
            text: true,
            placeholder: "Example: H-1B, TN, F-1 OPT"
          });
          return { workAuthUS: "yes" };
        }
        return {
          workAuthUS: "no",
          requiresSponsorshipNow: "yes",
          requiresSponsorshipFuture: "yes"
        };
      }
    });
  }

  if (!isFilled(patch.desiredSalary)) {
    pushQuestion({
      key: "desiredSalary",
      prompt:
        "💰 Salary Expectation\n" +
        "What base salary are you\n" +
        "targeting?\n" +
        "Example: 120000 or 120k",
      chips: [
        { label: "$60-80k", value: "$60-80k" },
        { label: "$80-100k", value: "$80-100k" },
        { label: "$100-130k", value: "$100-130k" },
        { label: "$130-160k", value: "$130-160k" },
        { label: "$160k+", value: "$160k+" },
        { label: "Type my own", value: "__text__" }
      ],
      textPlaceholder: "Type your salary range"
    });
  }

  if (!isFilled(patch.workModePreference)) {
    pushQuestion({
      key: "workModePreference",
      prompt:
        "🏠 Work Location\n" +
        "What's your preference?\n" +
        "This fills work mode fields\n" +
        "automatically.",
      chips: [
        { label: "Remote \uD83C\uDFE0", value: "remote" },
        { label: "Hybrid \uD83D\uDD04", value: "hybrid" },
        { label: "Onsite \uD83C\uDFE2", value: "onsite" },
        { label: "Flexible", value: "flexible" }
      ],
      parse: async (value) => ({ workModePreference: value, remotePreference: value })
    });
  }

  if (!isFilled(patch.relocate)) {
    pushQuestion({
      key: "relocate",
      prompt:
        "📍 Relocation\n" +
        "Are you open to relocating\n" +
        "for the right opportunity?",
      chips: [
        { label: "Yes, open to it", value: "yes" },
        { label: "No, staying put", value: "no" },
        { label: "Maybe", value: "maybe" }
      ],
      parse: async (value) => ({ relocate: value, willingToRelocate: value })
    });
  }

  if (!isFilled(patch.availableStartDate)) {
    pushQuestion({
      key: "availableStartDate",
      prompt:
        "⏰ Start Date\n" +
        "When could you start a new role?\n" +
        "Example: Immediately, 2 weeks,\n" +
        "1 month, 3 months",
      chips: [
        { label: "Right away", value: "Right away" },
        { label: "2 weeks", value: "2 weeks" },
        { label: "1 month", value: "1 month" },
        { label: "3 months", value: "3 months" }
      ],
      parse: async (value) => ({ availableStartDate: value, noticePeriod: value })
    });
  }

  if (!isFilled(patch.eeoChoice)) {
    pushQuestion({
      key: "eeoChoice",
      prompt:
        "👥 Diversity Questions\n" +
        "Many forms ask about gender\n" +
        "and ethnicity for compliance.\n" +
        "These are always optional.\n" +
        "How should I handle them?",
      chips: [
        { label: "Yes, set them now", value: "yes" },
        { label: "Always skip these", value: "skip" },
        { label: "Ask me each time", value: "ask" }
      ],
      parse: async (value) => {
        if (value === "yes") {
          state.questionQueue.splice(state.qIndex + 1, 0,
            { key: "eeoGender", prompt: "What gender should I use when asked?", text: true, placeholder: "Type gender preference" },
            { key: "eeoRace", prompt: "What race/ethnicity should I use when asked?", text: true, placeholder: "Type race/ethnicity preference" }
          );
          return { eeoChoice: "set_now" };
        }
        if (value === "skip") return { eeoChoice: "always_skip" };
        return { eeoChoice: "always_ask" };
      }
    });
  }

  if (!hasEducationEntries) {
    pushQuestion({ key: "eduSchool", prompt: "What school did you attend most recently?", text: true, placeholder: "School name" });
    pushQuestion({ key: "eduDegree", prompt: "What degree did you earn?", text: true, placeholder: "Degree" });
    pushQuestion({ key: "eduYear", prompt: "What year did you graduate?", text: true, placeholder: "Graduation year" });
  }

  if (!hasExperienceEntries && !(hasCurrentTitle && hasCurrentCompany)) {
    pushQuestion({ key: "expCompany", prompt: "What's your current or most recent company?", text: true, placeholder: "Company" });
    pushQuestion({ key: "expTitle", prompt: "What's your title there?", text: true, placeholder: "Title" });
    pushQuestion({ key: "expYears", prompt: "What years did you work there?", text: true, placeholder: "Example: 2021 - Present" });
  }

  if (!hasSkillsEntries) {
    pushQuestion({
      key: "skills",
      prompt:
        "🛠 Your Skills\n" +
        "List your top technical skills,\n" +
        "separated by commas.\n" +
        "Example: Python, React, AWS,\n" +
        "PostgreSQL, Docker",
      text: true,
      placeholder: "Python, SQL, React"
    });
  }
}

async function startQAPhase() {
  setProgress(55);
  state.questionHistory = [];
  state.pendingPrefill = "";
  updateQaNavVisibility();
  let filledKeys = [];
  try {
    const stateRes = await bg("GET_STATE");
    const activeId = stateRes?.state?.activeProfileId;
    const activeProfile = stateRes?.state?.profilesById?.[activeId];
    const savedFields = activeProfile?.fields || {};
    console.log("[FP] savedFields.skills:", savedFields.skills?.length || 0);
    state.profilePatch = {
      ...state.profilePatch,
      ...savedFields
    };
    const onboardingState = await bg("GET_ONBOARDING_STATE");
    filledKeys = onboardingState?.filledKeys || [];
    console.log("[FP] onboarding filledKeys:", filledKeys.length);
  } catch {
    // Fall back to existing local patch.
  }
  console.log(
    "[FP] profilePatch before queue:",
    JSON.stringify({
      hasSkills: Array.isArray(state.profilePatch?.skills) && state.profilePatch.skills.length > 0,
      skillsCount: state.profilePatch?.skills?.length,
      hasFirstName: !!state.profilePatch?.firstName
    })
  );
  buildQuestionQueue(state.profilePatch, filledKeys);
  state.qIndex = -1;
  await askNextQuestion();
}

async function askNextQuestion(prefillAnswer = "") {
  clearChips();
  clearValidationError();
  state.awaitingText = false;
  state.currentQuestion = null;
  state.qIndex += 1;

  if (state.questionQueue.length === 0 || state.qIndex >= state.questionQueue.length) {
    updateQaNavVisibility();
    await finishPhase();
    return;
  }

  const q = state.questionQueue[state.qIndex];
  state.currentQuestion = q;
  updateQaNavVisibility();
  await botSay(q.prompt);

  const progressBase = 55 + ((state.qIndex / Math.max(1, state.questionQueue.length)) * 30);
  setProgress(progressBase);

  if (q.text) {
    state.awaitingText = true;
    el.textInput.placeholder = q.placeholder || "Type your answer...";
    if (prefillAnswer) {
      el.textInput.value = prefillAnswer;
    } else if (state.pendingPrefill) {
      el.textInput.value = state.pendingPrefill;
      state.pendingPrefill = "";
    } else {
      el.textInput.value = "";
    }
    return;
  }

  if (Array.isArray(q.chips) && q.chips.length) {
    setChips(
      q.chips.map((c) => ({
        label: c.label,
        value: c.value,
        onClick: async (value) => {
          userSay(c.label);
          if (value === "__text__") {
            state.awaitingText = true;
            el.textInput.placeholder = q.textPlaceholder || "Type your answer...";
            return;
          }
          await handleAnswer(value);
        }
      }))
    );
  }
}

async function parseTextAnswer(question, answer) {
  const t = String(answer || "").trim();
  if (!t) return null;

  if (question.parse) return question.parse(t);

  switch (question.key) {
    case "workAuthType": return { workAuthType: t };
    case "desiredSalary": return { desiredSalary: t };
    case "eeoGender": return { eeoGender: t };
    case "eeoRace": return { eeoRace: t };
    case "skills": {
      if (/^(take|use)\s+from\s+resume$/i.test(t) || /^from\s+resume$/i.test(t)) {
        const resumeSkills = state.resumeParsed?.skills;
        if (Array.isArray(resumeSkills) && resumeSkills.length) {
          return { skills: resumeSkills.slice(0, 30) };
        }
      }
      return { skills: t.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 30) };
    }
    case "eduSchool": state.draftEducation.school = t; return {};
    case "eduDegree": state.draftEducation.degree = t; return {};
    case "eduYear": {
      state.draftEducation.graduationYear = t;
      const edu = {
        school: state.draftEducation.school || "",
        degree: state.draftEducation.degree || "",
        field: "",
        level: "",
        startDate: "",
        endDate: /^\d{4}$/.test(t) ? `${t}-01-01` : "",
        city: "",
        country: ""
      };
      state.draftEducation = {};
      return {
        highestDegree: edu.degree,
        university: edu.school,
        graduationYear: t,
        education: [edu]
      };
    }
    case "expCompany": state.draftExperience.company = t; return {};
    case "expTitle": state.draftExperience.title = t; return {};
    case "expYears": {
      state.draftExperience.years = t;
      const exp = {
        company: state.draftExperience.company || "",
        title: state.draftExperience.title || "",
        location: "",
        isCurrent: /present/i.test(t) ? "yes" : "no",
        startDate: "",
        endDate: "",
        summary: ""
      };
      state.draftExperience = {};
      return {
        currentCompany: exp.company,
        currentTitle: exp.title,
        experience: [exp]
      };
    }
    default: return { [question.key]: t };
  }
}

async function handleAnswer(value) {
  const q = state.currentQuestion;
  if (!q) return;

  clearValidationError();
  let answer = typeof value === "string" ? value : String(value ?? "");
  const validation = validateQuestionAnswer(q.key, answer);
  if (!validation.ok) {
    showValidationError(validation.msg);
    return;
  }
  if (validation.normalized) {
    answer = validation.normalized;
  }

  let patch = null;
  if (q.parse) {
    patch = await q.parse(answer);
  } else {
    patch = await parseTextAnswer(q, answer);
  }

  if (patch === null) {
    await botSay("I could not save that. Please try again.");
    return;
  }

  if (q.onSuccess) {
    await q.onSuccess(patch);
    return;
  }

  if (patch && Object.keys(patch).length) {
    for (const [key, val] of Object.entries(patch)) {
      await saveAnswer(key, val);
    }
  }

  state.questionHistory.push({
    id: q.key,
    index: state.qIndex,
    answer
  });
  updateQaNavVisibility();

  await botSay(getEncouragement("onboarding_question_answer"));
  await new Promise((r) => setTimeout(r, 200));
  await askNextQuestion();
}

async function advanceToNextQuestion(historyAnswer = "") {
  const q = state.currentQuestion;
  if (q) {
    state.questionHistory.push({
      id: q.key,
      index: state.qIndex,
      answer: historyAnswer
    });
  }
  updateQaNavVisibility();
  await askNextQuestion();
}

async function skipCurrentQuestion() {
  if (!state.currentQuestion) return;
  clearValidationError();
  await advanceToNextQuestion("");
}

function backToPreviousQuestion() {
  if (state.questionHistory.length === 0) return;
  const prev = state.questionHistory.pop();
  updateQaNavVisibility();
  reaskQuestion(prev?.id || "", prev?.answer || "");
}

function reaskQuestion(questionId, previousAnswer) {
  let targetIndex = state.questionQueue.findIndex((q) => q?.key === questionId);
  for (let i = state.questionHistory.length - 1; i >= 0; i--) {
    const item = state.questionHistory[i];
    if (item?.id === questionId && Number.isInteger(item.index)) {
      targetIndex = item.index;
      break;
    }
  }
  if (targetIndex < 0) return;
  state.pendingPrefill = previousAnswer || "";
  state.qIndex = targetIndex - 1;
  void askNextQuestion(state.pendingPrefill);
}

function showCompletionError(msg) {
  const phase = el.final || document.getElementById("finalActions") || document.body;
  if (!phase) return;

  const existing = document.getElementById("completionError");
  if (existing) existing.remove();

  const errArea = document.createElement("div");
  errArea.id = "completionError";
  errArea.className = "qa-error";
  errArea.style.display = "block";
  errArea.style.margin = "10px 16px";
  errArea.style.padding = "10px 12px";
  errArea.style.background = "rgba(239, 68, 68, 0.16)";
  errArea.style.border = "1px solid rgba(239, 68, 68, 0.35)";
  errArea.style.borderRadius = "10px";
  errArea.textContent = `⚠️ Setup incomplete. ${msg || "Please try again."}`;

  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "btn-secondary-fp";
  retry.style.marginTop = "10px";
  retry.textContent = "Retry";
  retry.addEventListener("click", retryFinish);
  errArea.appendChild(document.createElement("br"));
  errArea.appendChild(retry);

  phase.appendChild(errArea);
}

async function retryFinish() {
  const errArea = document.getElementById("completionError");
  if (errArea) errArea.remove();
  const ok = await finishOnboarding();
  if (ok) {
    await botSay("✅ Setup saved successfully.", true);
  }
}

async function finishOnboarding() {
  if (state.onboardingMarked) return true;
  try {
    let fields = {};
    try {
      const check = await bg("GET_PROFILE_FOR_FILL", {});
      fields = check?.profile?.fields || {};
    } catch {
      const stateCheck = await bg("GET_STATE", {});
      const activeId = stateCheck?.state?.activeProfileId;
      fields = stateCheck?.state?.profilesById?.[activeId]?.fields || {};
    }

    const keyCount = Object.keys(fields).length;
    console.log(
      "[FP Onboard] finish:",
      "firstName:", fields.firstName,
      "email:", fields.email,
      "keys:", keyCount
    );

    if (keyCount < 3 && state.profilePatch) {
      console.log("[FP Onboard] profile empty, re-saving patch...");
      await bg("SAVE_PROFILE", {
        fields: state.profilePatch
      });
    }

    await bg("SET_ONBOARDING_COMPLETE", {});
    await chrome.storage.local.set({ fp_onboarding_done: true });

    console.log("[FP Onboard] done ✅");
    state.onboardingMarked = true;
    return true;
  } catch (err) {
    console.error("[Onboarding] Finish error:", err);
    showCompletionError(err?.message || "Please try again.");
    return false;
  }
}

async function finishPhase() {
  setProgress(100);
  state.completed = true;
  updateQaNavVisibility();

  const finishOk = await finishOnboarding();
  if (!finishOk) return;

  const profile = state.profilePatch || {};
  const fields = profile;
  const score = calculateProfileStrength(fields)?.score || 0;
  const bar = "█".repeat(Math.round(score / 10))
    + "░".repeat(10 - Math.round(score / 10));

  const summaryLines = [];
  if (profile.currentTitle) summaryLines.push(`💼 ${profile.currentTitle}`);
  if (profile.workAuthUS || profile.workAuthorization) {
    summaryLines.push(`🇺🇸 ${profile.workAuthUS || profile.workAuthorization}`);
  }
  if (profile.resumeFileName) summaryLines.push("📄 Resume uploaded");
  const expCount = (profile.workExperience || profile.experience || []).length || 0;
  if (expCount > 0) summaryLines.push(`📋 ${expCount} work experience entries`);

  const completionMsg =
    `🎉 You're all set, ${profile.firstName || "there"}!\n\n` +
    `${bar} ${score}%\n\n` +
    `${summaryLines.join("\n")}\n\n` +
    "FormPilot will now:\n" +
    "✅ Fill applications automatically\n" +
    "✅ Write cover letters\n" +
    "✅ Track your applications\n" +
    "✅ Send follow-up emails\n" +
    "✅ Prep you for interviews\n\n" +
    "💡 Connect Telegram for mobile:\n" +
    "t.me/FormPilotAssistBot";

  await botSay(completionMsg);

  if (el.final) el.final.style.display = "flex";
}

function triggerFilePick(accept) {
  el.fileInput.setAttribute("accept", accept);
  el.fileInput.click();
}

async function handleTextSubmit() {
  const text = el.textInput.value.trim();
  if (!text) return;
  el.textInput.value = "";

  if (state.inputMode === "paste_resume") {
    userSay("Pasted resume text");
    state.inputMode = "normal";
    el.textInput.placeholder = "Type here...";
    await processResume(text, "pasted-resume.txt");
    return;
  }

  if (state.currentQuestion?.key === "apiKey") {
    try {
      const result = await state.currentQuestion.parse(text);
      if (!result?.ok) {
        await botSay(result?.message || "That key did not work.");
        setChips([
          {
            label: "Skip for now",
            value: "skip",
            onClick: async () => {
              userSay("Skip for now");
              state.settings.aiProvider = "none";
              state.settings.apiKey = "";
              await botSay("No problem. You can add an AI key later in Dashboard settings \u2728");
              setProgress(25);
              await startResumePhase();
            }
          }
        ]);
        return;
      }
      await state.currentQuestion.onSuccess(result.value);
      return;
    } catch {
      await botSay("Could not verify that key right now. Try again or skip for now.");
      return;
    }
  }

  userSay(text);
  if (state.awaitingText && state.currentQuestion) {
    await handleAnswer(text);
    return;
  }

  if (state.completed) {
    const answer = resolvePostOnboardingMessage(text, state.profilePatch || {});
    if (answer) {
      await botSay(answer, true);
      return;
    }
  }

  await botSay("Use the chips above or answer the current question to continue.");
}

async function handleFileChange() {
  const file = el.fileInput.files?.[0];
  el.fileInput.value = "";
  if (!file) return;

  userSay(`Uploaded ${file.name}`);
  setUploadProgress("reading", 10);
  const ext = String(file.name || "").split(".").pop()?.toLowerCase() || "";
  try {
    let text = "";
    setUploadProgress("extracting", 30);
    if (ext === "pdf") {
      text = await extractPDFText(file);
    } else if (ext === "docx" || ext === "doc") {
      text = await extractWordText(file);
    } else if (ext === "txt") {
      text = await file.text();
    } else {
      throw new Error("Unsupported format");
    }
    if (!text || text.trim().length < 50) {
      throw new Error("Could not extract text");
    }

    try {
      await storeResumeFile(file);
    } catch (storeErr) {
      console.error("[FP Onboard] Resume store failed:", storeErr);
    }

    setUploadProgress("parsing", 55);
    state.inputMode = "normal";
    el.textInput.placeholder = "Type here...";
    await processResume(text, file.name || "");
  } catch (err) {
    hideUploadProgress();
    console.error("[FP] File parse error:", err);
    await botSay(
      "Hmm, I had trouble reading that file.\n\n" +
      "This sometimes happens with scanned PDFs or protected files.\n\n" +
      "Try one of these:"
    );
    setChips([
      {
        label: "Try another file",
        onClick: () => {
          el.fileInput.click();
        }
      },
      {
        label: "Paste text instead",
        onClick: async () => {
          userSay("Paste text instead");
          await botSay("Paste your resume text below and I'll read it.");
          state.inputMode = "paste_resume";
          el.textInput.placeholder = "Paste resume text here...";
          el.textInput.focus();
        }
      },
      {
        label: "Skip resume for now",
        onClick: async () => {
          userSay("Skip resume for now");
          hideUploadProgress();
          state.inputMode = "normal";
          el.textInput.placeholder = "Type here...";
          await botSay("No problem. I'll ask you a few quick questions instead.");
          setProgress(50);
          await startQAPhase();
        }
      }
    ]);
  }
}

async function startConversation() {
  setProgress(5);
  await startApiKeyPhase();
}

function wireEvents() {
  el.start?.addEventListener("click", async () => {
    const splash = el.splash;
    const chat = el.chat;
    splash.classList.add("fade-out");
    setTimeout(async () => {
      splash.style.display = "none";
      chat.style.display = "flex";
      chat.classList.add("fade-in");
      await startConversation();
    }, 300);
  });

  el.send?.addEventListener("click", handleTextSubmit);
  el.textInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleTextSubmit();
    }
  });
  el.textInput?.addEventListener("input", () => {
    clearValidationError();
  });

  el.fileInput?.addEventListener("change", handleFileChange);

  el.qaSkipBtn?.addEventListener("click", () => {
    void skipCurrentQuestion();
  });
  el.qaBackBtn?.addEventListener("click", () => {
    backToPreviousQuestion();
  });

  el.openDashboard?.addEventListener("click", async () => {
    const ok = await finishOnboarding();
    if (!ok) return;
    try { chrome.runtime.openOptionsPage(); } catch {}
  });

  el.finish?.addEventListener("click", async () => {
    const ok = await finishOnboarding();
    if (!ok) return;
    window.close();
  });
}

async function boot() {
  const pdfjsLib = window["pdfjs-dist/build/pdf"] || window.pdfjsLib;
  if (typeof pdfjsLib !== "undefined" && pdfjsLib?.GlobalWorkerOptions) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("shared/pdf.worker.min.js");
  }
  wireEvents();
  await loadState();
  setProgress(0);
  hideUploadProgress();
  updateQaNavVisibility();
  if (el.chat) el.chat.style.display = "none";
  if (el.final) el.final.style.display = "none";
}

boot();




