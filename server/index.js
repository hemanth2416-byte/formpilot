'use strict';

try {
  require('dotenv').config();
} catch(e) {}

const express = require('express');
const { WebSocketServer } = require('ws');
const TelegramBot = require(
  'node-telegram-bot-api');
const http = require('http');

const BOT_TOKEN = process.env.BOT_TOKEN;
const PORT = process.env.PORT || 3000;
const SERVER_URL =
  process.env.SERVER_URL || '';
const ANTHROPIC_KEY =
  process.env.ANTHROPIC_API_KEY || '';

console.log('[Config] PORT:', PORT);
console.log('[Config] TOKEN length:',
  (BOT_TOKEN || '').length);

if (!BOT_TOKEN) {
  console.error('[FATAL] BOT_TOKEN missing');
  console.error('[ENV]',
    JSON.stringify(
      Object.fromEntries(
        Object.entries(process.env)
          .filter(([k]) =>
            !k.startsWith('npm') &&
            !k.startsWith('NODE'))
      )
    )
  );
  process.exit(1);
}

const app = express();
app.use(express.json());
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const bot = new TelegramBot(BOT_TOKEN, { 
  polling: false 
});

bot.deleteWebHook()
  .then(() => bot.startPolling())
  .then(() => console.log('[Bot] Polling started'))
  .catch(() => bot.startPolling());

console.log('[Bot] Created successfully');

// telegramId -> { ws, profile, connectedAt, pendingUrl }
const sessions = new Map();
// code -> { chatId, expires }
const pairingCodes = new Map();
// chatId -> userId (internal)
const chatToUser = new Map();
// chatId -> { field }
const pendingQuestions = new Map();

function generateCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "FP-";
  for (let i = 0; i < 4; i += 1) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function inferKey(label) {
  const map = {
    linkedin: "linkedin",
    github: "github",
    portfolio: "portfolio",
    email: "email",
    phone: "phone",
    salary: "desiredSalary",
    country: "country",
    city: "locationCity",
    source: "hearAboutUs",
    "how did you hear": "hearAboutUs",
    "field of study": "fieldOfStudy",
    major: "fieldOfStudy",
    "start date": "availableStartDate",
    notice: "noticePeriod",
    name: "fullName",
    "first name": "firstName",
    "last name": "lastName"
  };
  return map[String(label || "").toLowerCase()] || null;
}

function normalizeFilledFields(list = []) {
  return (Array.isArray(list) ? list : []).map((field) => ({
    label: String(field?.label || field?.key || field?.fieldId || "Field").trim(),
    value: String(field?.value ?? "").trim(),
    key: String(field?.key || field?.fieldKey || "").trim(),
    fieldId: String(field?.fieldId || field?.id || "").trim()
  }));
}

function normalizeSkippedFields(list = []) {
  return (Array.isArray(list) ? list : []).map((field) => {
    const label = String(field?.label || field?.key || field?.fieldId || "Field").trim();
    return {
      id: String(field?.id || field?.fieldId || "").trim(),
      fieldId: String(field?.fieldId || field?.id || "").trim(),
      fieldKey: String(field?.fieldKey || field?.key || "").trim(),
      key: String(field?.key || field?.fieldKey || inferKey(label) || "").trim(),
      label,
      reason: String(field?.reason || "").trim(),
      type: String(field?.type || "").trim(),
      options: Array.isArray(field?.options) ? field.options.slice(0, 6) : []
    };
  });
}

function normalizeModalResults(value = {}) {
  const src = value && typeof value === "object" ? value : {};
  return {
    filled: Array.isArray(src.filled)
      ? src.filled.slice(0, 20).map((item) => String(item || "").trim()).filter(Boolean)
      : [],
    skipped: Array.isArray(src.skipped)
      ? src.skipped.slice(0, 20).map((item) => String(item || "").trim()).filter(Boolean)
      : [],
    errors: Array.isArray(src.errors)
      ? src.errors.slice(0, 20).map((item) => String(item || "").trim()).filter(Boolean)
      : []
  };
}

function isAnswerableField(field = {}) {
  const reason = String(field?.reason || "").toLowerCase();
  if (!reason) return true;
  return [
    "not_in_profile",
    "low_confidence",
    "no profile value",
    "no_profile_value",
    "rule_requires_confirmation"
  ].includes(reason);
}

function buildFillReport(payload = {}) {
  const modalResults = normalizeModalResults(payload.modalResults || {});
  const providedReport = String(payload.reportText || "").trim();
  if (providedReport) {
    let text = providedReport;
    if (modalResults.filled.length > 0) {
      text += "\n\n📝 Work History:";
      modalResults.filled.forEach((item) => {
        const line = String(item).replace(/^(work|education)\s*:\s*/i, "").trim();
        if (line) text += `\n✅ ${line}`;
      });
    }
    if (modalResults.skipped.length > 0) {
      text += "\n\n⚠️ Work history not in profile";
      text += "\nAdd via: Settings → Work Experience";
    }
    if (modalResults.errors.length > 0) {
      text += "\n\n⚠️ Some sections need manual fill";
    }
    return text.trim();
  }

  const filled = normalizeFilledFields(payload.filled || []);
  const skipped = normalizeSkippedFields(payload.skipped || []);
  const companyName = String(payload.companyName || "").trim();
  const pageTitle = String(payload.pageTitle || "").trim();
  const pageNumber = Number(payload.pageNumber || 0);
  const autoAdvancing = Boolean(payload.autoAdvancing || payload.autoAdvanced);

  const errors = Array.isArray(payload.errors) ? payload.errors : [];
  const co = companyName || pageTitle || "Application";
  let text = `\uD83D\uDCCB ${co}\n`;
  if (companyName) {
    text = `\uD83D\uDCCB ${companyName}\n`;
  }
  if (pageNumber > 1) {
    text += `Page ${pageNumber}\n`;
  }
  text += "\n";

  if (filled.length > 0) {
    filled.forEach((field) => {
      let val = String(field.value || "");
      if (val.length > 30) {
        val = `${val.slice(0, 27)}...`;
      }
      if (/password|ssn|social/i.test(String(field.label || ""))) {
        val = "******";
      }
      text += `\u2705 ${field.label}: ${val}\n`;
    });
  }

  if (autoAdvancing && !payload.isLastPage) {
    text += "\n\u23ED Moving to next page...\n";
  }
  if (skipped.length > 0) {
    const pending = skipped.slice(0, 3).map((field) => field.label).join(", ");
    text += `\nNeed input: ${pending}`;
  }
  if (errors.length > 0) {
    text += "\n\u26A0\uFE0F Issues found:\n";
    errors.forEach((err) => {
      text += `- ${String(err)}\n`;
    });
    text += "\nTell me what to fix or reply YES to submit anyway";
  }

  if (modalResults.filled.length > 0) {
    text += "\n\n📝 Work History:";
    modalResults.filled.forEach((item) => {
      const line = String(item).replace(/^(work|education)\s*:\s*/i, "").trim();
      if (line) text += `\n✅ ${line}`;
    });
  }
  if (modalResults.skipped.length > 0) {
    text += "\n\n⚠️ Work history not in profile";
    text += "\nAdd via: Settings → Work Experience";
  }
  if (modalResults.errors.length > 0) {
    text += "\n\n⚠️ Some sections need manual fill";
  }
  return text.trim();
}

function safeJsonParse(text) {
  if (!text) return null;
  const clean = String(text)
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();
  try {
    return JSON.parse(clean);
  } catch {
    return null;
  }
}

async function callClaude(systemPrompt, userMessage, maxTokens = 1000) {
  if (!ANTHROPIC_KEY) {
    console.log("[Claude] No API key, using fallback");
    return null;
  }
  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_KEY,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: maxTokens,
        system: String(systemPrompt || ""),
        messages: [{ role: "user", content: String(userMessage || "") }]
      })
    });
    if (!response.ok) {
      console.error("[Claude] API error:", response.status);
      return null;
    }
    const data = await response.json();
    return data?.content?.[0]?.text || null;
  } catch (err) {
    console.error("[Claude] Error:", err?.message || err);
    return null;
  }
}

function generateTemplateLetter(name, company, title, role, skills, recentWork) {
  const co = company || "your company";
  const pos = role || "this position";
  const t = title || "a software professional";

  return (
    `I am excited to apply for ${pos} at ${co}. As ${t}, I have developed strong skills in ${skills || "software development"} and am eager to bring this expertise to your team.` +
    "\n\n" +
    `${recentWork ? `${recentWork}. ` : ""}` +
    `Throughout my career I have consistently delivered high-quality work and collaborated effectively with cross-functional teams. I am particularly drawn to ${co} because of its reputation for innovation and impact.` +
    "\n\n" +
    "I would welcome the opportunity to discuss how my background aligns with your needs. Thank you for considering my application."
  );
}

async function generateCoverLetter(jobDescription, companyName, profile, pageTitle) {
  const profileObj = profile && typeof profile === "object" ? profile : {};
  const name = [
    profileObj.firstName,
    profileObj.lastName
  ].filter(Boolean).join(" ") || "the applicant";

  const currentTitle = profileObj.currentTitle || profileObj.jobTitle || "";
  const yearsExp = profileObj.yearsOfExperience || profileObj.yearsExperience || "";
  const skills = Array.isArray(profileObj.skills)
    ? profileObj.skills.join(", ")
    : String(profileObj.skills || "");
  const recentWork = Array.isArray(profileObj.workExperience) && profileObj.workExperience.length > 0
    ? `Most recent role: ${profileObj.workExperience[0]?.title || "Role"} at ${profileObj.workExperience[0]?.company || "Company"}`
    : "";
  const education = Array.isArray(profileObj.education) && profileObj.education.length > 0
    ? `Education: ${profileObj.education[0]?.degree || "Degree"} in ${profileObj.education[0]?.fieldOfStudy || "Field"} from ${profileObj.education[0]?.school || "School"}`
    : "";

  if (ANTHROPIC_KEY) {
    const systemPrompt = `
You write professional, concise cover
letters for job applications.

Rules:
- Maximum 3 paragraphs
- Maximum 250 words total
- Professional but warm tone
- Specific to the job and company
- Highlight relevant experience
- No generic filler phrases
- Do not start with "I am writing to"
- Do not use "To Whom It May Concern"
- End with enthusiasm for the role
- Return ONLY the cover letter text
  No subject line, no date, no address
    `.trim();

    const userMessage = `
Write a cover letter for this application:

Company: ${companyName || "the company"}
Role: ${pageTitle || "the position"}

Job Description:
${String(jobDescription || "Not available").substring(0, 2000)}

Applicant Profile:
Name: ${name}
Current Title: ${currentTitle}
Years Experience: ${yearsExp}
Skills: ${skills}
${recentWork}
${education}
LinkedIn: ${profileObj.linkedin || ""}

Write a targeted 3-paragraph cover
letter that:
1. Opens with enthusiasm for THIS role
   at THIS company specifically
2. Connects their experience to
   the job requirements
3. Closes with next steps
    `.trim();

    const letter = await callClaude(systemPrompt, userMessage, 600);
    if (String(letter || "").trim()) {
      return String(letter).trim();
    }
  }

  return generateTemplateLetter(
    name,
    companyName,
    currentTitle,
    pageTitle,
    skills,
    recentWork
  );
}

function templateQuestion(field, companyName) {
  const label = String(field?.label || field?.key || "").toLowerCase();
  const co = companyName || "This company";

  if (/previously employed|worked here|worked at|employed by/i.test(label)) {
    return `Have you worked at ${co} before? (Yes/No)`;
  }
  if (/authorized|authorization|legally/i.test(label)) {
    return "Are you authorized to work in the US? (Yes/No)";
  }
  if (/sponsor|sponsorship/i.test(label)) {
    return "Do you need visa sponsorship for this role? (Yes/No)";
  }
  if (/sms|text message/i.test(label)) {
    return `Do you want SMS notifications from ${co}? (Yes/No)`;
  }
  if (/disability/i.test(label)) {
    return `${co} asks about disability status. How would you like to answer? (Yes/No/Decline)`;
  }
  if (/veteran|military/i.test(label)) {
    return `${co} asks about veteran status. Are you a veteran? (Yes/No/Decline)`;
  }
  if (/hear about|source|referral/i.test(label)) {
    return `How did you hear about this role at ${co}?`;
  }
  if (/salary|compensation|expectation/i.test(label)) {
    return `What salary are you expecting at ${co}?`;
  }
  if (/start date|available/i.test(label)) {
    return `When can you start at ${co}?`;
  }

  if (field?.options?.length > 0) {
    const opts = field.options.slice(0, 4).join(", ");
    return `${co} asks: "${field.label}"\nOptions: ${opts}`;
  }

  return `${co} needs: "${field?.label || field?.key || "this field"}"\nPlease provide your answer.`;
}

async function generateQuestion(field, companyName, profile) {
  const prompt = `
You are helping fill a job application.

Company: ${companyName || "Unknown"}
Field label: "${field?.label || field?.key || "Unknown field"}"
Field type: ${field?.type || "unknown"}
${field?.options?.length ? `Options: ${field.options.join(", ")}` : ""}

The applicant's profile:
${JSON.stringify(profile || {}, null, 2)}

Generate ONE short, natural question to ask the applicant to get this value.
Include the company name for context.
Return ONLY the question.
  `.trim();
  const response = await callClaude(
    "You ask concise form questions. Return only plain text.",
    prompt,
    180
  );
  return response?.trim() || templateQuestion(field, companyName);
}

async function askField(chatId, field, profile, companyName = "") {
  const question = await generateQuestion(field, companyName, profile);
  pendingQuestions.set(chatId, {
    field,
    askedAt: Date.now(),
    profile: profile || {},
    companyName
  });
  await bot.sendMessage(chatId, question);
}

function normalizeCompanyKey(companyName = "") {
  return String(companyName || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
}

function normalizeQuestion(text) {
  const lower = String(text || "").toLowerCase();
  if (!lower) return "generic";
  if (/worked|previously employed|employed by|worked at/.test(lower)) {
    return "previously_employed";
  }
  if (/authorized|work authorization|legally/.test(lower)) {
    return "work_authorized";
  }
  if (/sponsor|sponsorship|visa/.test(lower)) {
    return "visa_sponsorship";
  }
  if (/sms|text/.test(lower)) {
    return "sms_notifications";
  }
  if (/disability/.test(lower)) {
    return "disability_status";
  }
  if (/veteran|military/.test(lower)) {
    return "veteran_status";
  }
  if (/salary|compensation/.test(lower)) {
    return "salary_expectation";
  }
  if (/start date|available/.test(lower)) {
    return "start_date";
  }
  if (/hear about|source|referral/.test(lower)) {
    return "hear_about_role";
  }
  return lower
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4)
    .join("_") || "generic";
}

async function saveAnswer(ws, sessionChatId, field, value, companyName) {
  const saveKey = field?.id || field?.fieldId || field?.key || field?.fieldKey;
  if (!saveKey) return;
  sendWs(ws, {
    type: "SAVE_PROFILE_FIELD",
    key: saveKey,
    value
  });

  const companyKey = normalizeCompanyKey(companyName);
  if (companyKey) {
    sendWs(ws, {
      type: "SAVE_PROFILE_FIELD",
      key: `company_${companyKey}_${saveKey}`,
      value
    });
  }

  const pattern = normalizeQuestion(field?.question || field?.label || field?.key);
  sendWs(ws, {
    type: "SAVE_PROFILE_FIELD",
    key: `qa_${pattern}`,
    value
  });

  const session = sessions.get(sessionChatId) || {};
  const profile = session.profile && typeof session.profile === "object"
    ? { ...session.profile }
    : {};
  profile[saveKey] = value;
  if (companyKey) {
    profile[`company_${companyKey}_${saveKey}`] = value;
  }
  profile[`qa_${pattern}`] = value;
  session.profile = profile;
  sessions.set(sessionChatId, session);
}

async function checkMemory(ws, field, profile, companyName) {
  const profileObj = profile && typeof profile === "object" ? profile : {};
  const fieldId = field?.id || field?.fieldId || field?.key || field?.fieldKey || "";
  const companyKey = normalizeCompanyKey(companyName);
  if (companyKey && fieldId) {
    const remembered = profileObj[`company_${companyKey}_${fieldId}`];
    if (remembered !== undefined) return remembered;
  }
  const pattern = normalizeQuestion(field?.question || field?.label || field?.key);
  const patternAnswer = profileObj[`qa_${pattern}`];
  if (patternAnswer !== undefined) return patternAnswer;
  if (fieldId && profileObj[fieldId] !== undefined) {
    return profileObj[fieldId];
  }
  return null;
}

function profileValueForField(field, profile = {}) {
  const profileObj = profile && typeof profile === "object"
    ? profile
    : {};
  const label = String(field?.label || "").toLowerCase();
  const type = String(field?.type || "").toLowerCase();
  const options = Array.isArray(field?.options) ? field.options : [];
  const key = field?.key || field?.fieldKey || inferKey(label);
  const direct = key ? profileObj[key] : undefined;
  if (direct !== undefined && direct !== null && String(direct).trim() !== "") {
    return String(direct).trim();
  }

  if (/first name/.test(label) && profileObj.firstName) return profileObj.firstName;
  if (/last name/.test(label) && profileObj.lastName) return profileObj.lastName;
  if (/full name|name/.test(label) && profileObj.fullName) return profileObj.fullName;
  if (/email/.test(label) && profileObj.email) return profileObj.email;
  if (/phone/.test(label) && profileObj.phone) return profileObj.phone;
  if (/linkedin/.test(label) && profileObj.linkedin) return profileObj.linkedin;
  if (/github/.test(label) && profileObj.github) return profileObj.github;
  if (/portfolio|website/.test(label) && (profileObj.portfolio || profileObj.website)) {
    return profileObj.portfolio || profileObj.website;
  }
  if (/city/.test(label) && (profileObj.locationCity || profileObj.city)) {
    return profileObj.locationCity || profileObj.city;
  }
  if (/state/.test(label) && (profileObj.locationState || profileObj.state)) {
    const state = String(profileObj.locationState || profileObj.state);
    if (/^ca$/i.test(state)) return "California";
    return state;
  }
  if (/country/.test(label) && (profileObj.country || profileObj.locationCountry)) {
    const countryRaw = String(profileObj.country || profileObj.locationCountry);
    if (/^us$|^usa$|united states/i.test(countryRaw)) {
      return "United States of America";
    }
    return countryRaw;
  }
  if (/country phone code|country code/.test(label) && profileObj.phone) {
    if (/^\+?1/.test(String(profileObj.phone))) {
      const us = options.find((opt) => /united states/i.test(opt) && /\+1/.test(opt));
      if (us) return us;
    }
  }
  if (/phone type/.test(label)) {
    return "Mobile";
  }
  if (/authorized|authorization|legally/.test(label)) {
    if (profileObj.workAuthorization === true || /yes|true/i.test(String(profileObj.workAuthorization || profileObj.workAuthUS || ""))) {
      return "Yes";
    }
  }
  if (/sms|marketing/.test(label)) {
    return "No";
  }
  if (/privacy|terms|consent/.test(label) && (type === "checkbox" || type === "radio")) {
    return "true";
  }
  return null;
}

function buildFallbackPlan(fields = [], profile = {}) {
  const fillable = [];
  const needInput = [];
  const skip = [];
  for (const field of fields) {
    const id = String(field?.id || field?.fieldId || "").trim();
    if (!id) continue;
    const label = String(field?.label || "").trim() || id;
    const type = String(field?.type || "text").toLowerCase();
    const options = Array.isArray(field?.options) ? field.options : [];
    if (/password|captcha|recaptcha/i.test(label)) {
      skip.push(id);
      continue;
    }
    const value = profileValueForField(field, profile);
    if (value !== null && value !== undefined && String(value).trim() !== "") {
      fillable.push({
        id,
        label,
        value: String(value),
        confidence: 0.72
      });
      continue;
    }
    const required = Boolean(field?.required);
    if (required || options.length > 0) {
      needInput.push({
        id,
        label,
        type: /yes|no|checkbox|radio/.test(type) ? "yesno" : (options.length > 0 ? "select" : "text"),
        options: options.slice(0, 6),
        question: templateQuestion(field, "")
      });
    } else {
      skip.push(id);
    }
  }
  return { fillable, needInput, skip };
}

async function planFill(snapshot, profile, chatId, ws) {
  const fields = Array.isArray(snapshot?.fields) ? snapshot.fields : [];
  const company = String(snapshot?.company || "");
  const pageTitle = String(snapshot?.pageTitle || "");
  const url = String(snapshot?.url || "");
  const fieldList = fields.map((f) => {
    let desc = `ID: ${f.id}\nLabel: "${f.label}"\nType: ${f.type}\nRequired: ${Boolean(f.required)}`;
    if (f.options?.length > 0) {
      desc += `\nOptions: ${f.options.slice(0, 10).join(", ")}`;
    }
    if (f.currentValue) {
      desc += `\nCurrently: ${f.currentValue}`;
    }
    return desc;
  }).join("\n---\n");

  const profileSummary = JSON.stringify(profile || {}, null, 2);
  const systemPrompt = `
You are an expert job application assistant. You help fill job application forms accurately and completely.
You must respond with valid JSON only.
No explanation, no markdown, just JSON.
  `.trim();
  const userMessage = `
Job Application Form
Company: ${company || "Unknown"}
URL: ${url}
Page: ${pageTitle}

FORM FIELDS:
${fieldList}

USER PROFILE:
${profileSummary}

Analyze this form and return JSON:
{
  "fillable": [
    {
      "id": "field_id",
      "label": "Field Label",
      "value": "exact value to fill",
      "confidence": 0.95
    }
  ],
  "needInput": [
    {
      "id": "field_id",
      "label": "Field Label",
      "type": "yesno|text|select",
      "options": ["Yes", "No"],
      "question": "Natural question to ask user with company context"
    }
  ],
  "skip": ["field_id1", "field_id2"]
}
  `.trim();

  let plan = null;
  const claudeResponse = await callClaude(systemPrompt, userMessage, 2000);
  if (claudeResponse) {
    plan = safeJsonParse(claudeResponse);
    if (plan) {
      console.log("[Plan] Fillable:", plan.fillable?.length || 0, "NeedInput:", plan.needInput?.length || 0);
    }
  }
  if (!plan) {
    plan = buildFallbackPlan(fields, profile);
  }
  if (!Array.isArray(plan.fillable)) plan.fillable = [];
  if (!Array.isArray(plan.needInput)) plan.needInput = [];
  if (!Array.isArray(plan.skip)) plan.skip = [];
  plan.needInput = plan.needInput.map((field) => ({
    ...field,
    question: String(field?.question || templateQuestion(field, company)),
    options: Array.isArray(field?.options) ? field.options : []
  }));
  return plan;
}

async function executeAnsweredFill(chatId, session) {
  const answers = Array.isArray(session?.collectedAnswers) ? session.collectedAnswers : [];
  const ws = sessions.get(chatId)?.ws;
  if (!isWsOpen(ws)) {
    await bot.sendMessage(chatId, "Desktop disconnected. Please reconnect.");
    return;
  }
  sendWs(ws, {
    type: "FILL_WITH_ANSWERS",
    answers: answers.map((a) => ({
      id: a?.field?.id || a?.field?.fieldId || "",
      value: a?.value ?? ""
    }))
  });
  await bot.sendMessage(chatId, "Got all answers. Filling now... \u23F3");
}

async function askNextQuestion(chatId, session) {
  const remaining = Array.isArray(session?.fillPlan?.needInput) ? session.fillPlan.needInput : [];
  const asked = Number(session?.questionsAsked || 0);
  if (asked >= remaining.length) {
    await executeAnsweredFill(chatId, session);
    return;
  }

  const field = remaining[asked];
  const ws = session?.ws;
  const remembered = await checkMemory(
    ws,
    field,
    session.profile || {},
    session.currentCompany || session.companyName || ""
  );
  if (remembered !== null) {
    session.collectedAnswers = Array.isArray(session.collectedAnswers) ? session.collectedAnswers : [];
    session.collectedAnswers.push({ field, value: remembered });
    session.questionsAsked = asked + 1;
    sessions.set(chatId, session);
    await askNextQuestion(chatId, session);
    return;
  }

  session.questionsAsked = asked + 1;
  sessions.set(chatId, session);
  pendingQuestions.set(chatId, {
    field,
    isFromPlan: true,
    companyName: session.currentCompany || "",
    profile: session.profile || {}
  });
  const questionNum = asked + 1;
  const total = remaining.length;
  const prefix = total > 1 ? `(${questionNum}/${total}) ` : "";
  const questionText = String(field?.question || templateQuestion(field, session.currentCompany));
  await bot.sendMessage(chatId, `${prefix}${questionText}`);
}

function parseInstructionFallback(instruction) {
  const text = String(instruction || "").trim();
  if (!text) return [];
  const city = text.match(/^city\s+(.+)$/i);
  if (city) {
    return [{ fieldLabel: "City", value: city[1].trim(), action: "fill" }];
  }
  if (/^no\s+sms$/i.test(text)) {
    return [{ fieldLabel: "SMS notifications", value: "false", action: "uncheck" }];
  }
  const isMatch = text.match(/^(.+?)\s+is\s+(.+)$/i);
  if (isMatch) {
    return [{ fieldLabel: isMatch[1].trim(), value: isMatch[2].trim(), action: "fill" }];
  }
  const kv = text.match(/^([a-z][a-z0-9\s]{1,40})\s+(.+)$/i);
  if (kv) {
    return [{ fieldLabel: kv[1].trim(), value: kv[2].trim(), action: "fill" }];
  }
  return [];
}

async function parseInstruction(instruction, snapshot, profile) {
  if (!ANTHROPIC_KEY) {
    return parseInstructionFallback(instruction);
  }
  const fields = (snapshot?.fields || [])
    .map((f) => `"${f.label}" (id:${f.id})`)
    .join(", ");
  const systemPrompt = "You parse form fill instructions. Return JSON only. No explanation.";
  const userMessage = `
User instruction: "${instruction}"

Available form fields: ${fields}

Return JSON array of updates:
[
  {
    "fieldLabel": "exact field label",
    "fieldId": "field id if known",
    "value": "exact value to set",
    "action": "fill|clear|check|uncheck"
  }
]

Examples:
"City Pleasanton" -> [{"fieldLabel":"City","value":"Pleasanton","action":"fill"}]
"Haven't worked at Adobe" -> [{"fieldLabel":"Have you been employed by Adobe","value":"No","action":"fill"}]
"No SMS" -> [{"fieldLabel":"SMS notifications","value":"false","action":"uncheck"}]
"Country phone +1 United States" -> [{"fieldLabel":"Country Phone Code","value":"United States of America (+1)","action":"fill"}]
"Salary 130k" -> [{"fieldLabel":"salary","value":"130000","action":"fill"}]
  `.trim();
  try {
    const response = await callClaude(systemPrompt, userMessage, 500);
    const parsed = safeJsonParse(response);
    if (Array.isArray(parsed)) return parsed;
    return parseInstructionFallback(instruction);
  } catch {
    return parseInstructionFallback(instruction);
  }
}

function interpretAnswerFallback(userText, field) {
  const text = String(userText || "").trim();
  if (/^(yes|yep|yeah|sure|true|y)$/i.test(text)) return "Yes";
  if (/^(no|nope|nah|never|false|n)$/i.test(text)) return "No";
  return text;
}

async function interpretAnswer(userText, field) {
  if (!ANTHROPIC_KEY) {
    return interpretAnswerFallback(userText, field);
  }
  const options = field?.options?.length > 0
    ? `\nExact options available: ${field.options.join(", ")}`
    : "";
  const response = await callClaude(
    "Convert user answer to exact form field value. Return only the value, nothing else.",
    `
Field: "${field?.label || ""}"
Field type: ${field?.type || "text"}
${options}
User answered: "${userText}"

Return the exact value to fill.
For yes/no: return "Yes" or "No"
For select: return exact option text
For text: return cleaned value
    `.trim(),
    100
  );
  return response?.trim() || interpretAnswerFallback(userText, field);
}

function isJobUrl(url) {
  const patterns = [
    /workday\.com/i,
    /greenhouse\.io/i,
    /lever\.co/i,
    /icims\.com/i,
    /taleo\.net/i,
    /myworkdayjobs\.com/i,
    /jobs\./i,
    /careers\./i,
    /apply\./i,
    /\/jobs\//i,
    /\/careers\//i,
    /\/apply\//i,
    /jobvite\.com/i,
    /smartrecruiters\.com/i,
    /ashbyhq\.com/i,
    /rippling\.com/i
  ];
  return patterns.some((pattern) => pattern.test(String(url || "")));
}

async function showFinalSummary(
  chatId, allFilledFields,
  companyName, session) {

  const co = companyName ||
    "the company";
  let msg = `\u2705 All fields complete!\n\n`;
  msg += `\uD83D\uDCCB ${co} Application Summary:\n\n`;

  (allFilledFields || []).forEach((f) => {
    const val = String(f.value || "")
      .substring(0, 25);
    msg += `\u2022 ${f.label}: ${val}\n`;
  });

  msg += `\nReady to submit?\n`;
  msg += `Reply YES to submit\n`;
  msg += `Or tell me what to change`;

  session.awaitingSubmitConfirm = true;
  session.companyName = companyName;
  sessions.set(chatId, session);

  await bot.sendMessage(chatId, msg);
}

async function handlePageCompleteMessage(chatId, msg = {}) {
  const session = sessions.get(chatId) || {};
  const companyName = String(msg.companyName || session.companyName || "").trim();
  const filled = normalizeFilledFields(msg.filled || []);
  const skipped = normalizeSkippedFields(msg.skipped || []);
  const allFilledFields = Array.isArray(session.allFilledFields)
    ? [...session.allFilledFields]
    : [];

  const seen = new Set(allFilledFields.map((f) =>
    `${String(f?.label || "").toLowerCase()}::${String(f?.value || "").toLowerCase()}`
  ));
  for (const item of filled) {
    const sig = `${String(item?.label || "").toLowerCase()}::${String(item?.value || "").toLowerCase()}`;
    if (!seen.has(sig)) {
      seen.add(sig);
      allFilledFields.push({ label: item.label, value: item.value });
    }
  }

  session.allFilledFields = allFilledFields;
  if (companyName) {
    session.companyName = companyName;
  }
  if (Array.isArray(msg.errors) && msg.errors.length > 0) {
    session.lastErrors = msg.errors.slice(0, 5);
  }
  sessions.set(chatId, session);

  const summaryText = buildFillReport({
    ...msg,
    companyName,
    filled,
    skipped
  });
  if (summaryText) {
    await bot.sendMessage(chatId, summaryText);
  }

  const modalResults = normalizeModalResults(msg.modalResults || {});
  if (modalResults.skipped.length > 0) {
    const missing = modalResults.skipped;
    let askMsg = "⚠️ Some sections need your info:\n\n";

    if (missing.some((item) => item.includes("Work"))) {
      askMsg += "📋 Work Experience:\n";
      askMsg += "Reply with your most recent job:\n";
      askMsg += "\"Work: Company, Title, StartYear, EndYear\"\n";
      askMsg += "Example: \"Work: Google, Engineer, 2020, 2023\"\n\n";
    }

    if (missing.some((item) => item.includes("Education"))) {
      askMsg += "🎓 Education:\n";
      askMsg += "Reply with your degree:\n";
      askMsg += "\"Edu: School, Degree, Major, Year\"\n";
      askMsg += "Example: \"Edu: UC Berkeley, BS, Computer Science, 2020\"\n";
    }

    await bot.sendMessage(chatId, askMsg);

    session.awaitingProfileData = true;
    sessions.set(chatId, session);
  }

  const answerable = skipped.filter(isAnswerableField);
  if (answerable.length > 0) {
    const nextField = answerable.shift();
    const question = await generateQuestion(nextField, companyName, session.profile || {});
    pendingQuestions.set(chatId, {
      field: nextField,
      remainingFields: answerable,
      companyName,
      profile: session.profile || {},
      allFilledFields
    });
    await bot.sendMessage(chatId, question);
    return;
  }

  if (msg.isLastPage || !msg.autoAdvancing) {
    await showFinalSummary(chatId, allFilledFields, companyName, session);
  }
}

function isWsOpen(ws) {
  return !!ws && ws.readyState === 1;
}

function sendWs(ws, payload) {
  if (!isWsOpen(ws)) return false;
  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

function cleanupExpiredCodes() {
  const now = Date.now();
  for (const [code, entry] of pairingCodes.entries()) {
    if (!entry || now > Number(entry.expires || 0)) {
      pairingCodes.delete(code);
    }
  }
}

setInterval(cleanupExpiredCodes, 60 * 1000);

bot.onText(/\/start/, async (msg) => {
  const chatId = String(msg.chat.id);
  const name = msg?.from?.first_name || "there";

  const code = generateCode();
  pairingCodes.set(code, {
    chatId,
    expires: Date.now() + 10 * 60 * 1000
  });
  chatToUser.set(chatId, chatId);

  const text =
    `Hi ${name}. I am FormPilot.\n\n` +
    `I fill job applications on your desktop while you chat here.\n\n` +
    `Connect your desktop:\n` +
    `1. Open Chrome with FormPilot\n` +
    `2. Click Settings\n` +
    `3. Open Telegram section\n` +
    `4. Enter this code:\n\n` +
    `${code}\n\n` +
    `Code expires in 10 minutes.\n` +
    `Type /start again for a new code.`;

  await bot.sendMessage(chatId, text);
});

wss.on("connection", (ws) => {
  let sessionChatId = null;

  ws.on("message", async (data) => {
    try {
      const msg = JSON.parse(String(data || "{}"));

      switch (msg.type) {
        case "PAIR": {
          const code = String(msg.code || "").trim().toUpperCase();
          const entry = pairingCodes.get(code);
          if (!entry || Date.now() > Number(entry.expires || 0)) {
            sendWs(ws, { type: "PAIR_FAILED", reason: "Invalid or expired code" });
            return;
          }

          sessionChatId = String(entry.chatId);
          pairingCodes.delete(code);

          const prev = sessions.get(sessionChatId) || {};
          sessions.set(sessionChatId, {
            ...prev,
            ws,
            profile: msg.profile || prev.profile || {},
            connectedAt: new Date().toISOString()
          });

          sendWs(ws, { type: "PAIRED", chatId: sessionChatId });

          await bot.sendMessage(
            sessionChatId,
            "Desktop connected.\n\nCommands:\n/fill - fill current form\n/status - check connection\n/help - all commands"
          );

          const pendingUrl = String((sessions.get(sessionChatId) || {}).pendingUrl || "").trim();
          if (pendingUrl) {
            sendWs(ws, { type: "OPEN_AND_FILL", url: pendingUrl });
            const s = sessions.get(sessionChatId) || {};
            delete s.pendingUrl;
            sessions.set(sessionChatId, s);
          }
          break;
        }

        case "RECONNECT": {
          const { chatId } = msg;
          if (chatId) {
            sessionChatId = String(chatId);
            const prev = sessions.get(sessionChatId) || {};
            sessions.set(sessionChatId, { ...prev, ws });
            ws.send(JSON.stringify({ type: "RECONNECTED" }));
            console.log("[Reconnect]", sessionChatId);
          }
          break;
        }

        case "PING": {
          ws.send(JSON.stringify({ type: "PONG" }));
          break;
        }

        case "FORM_SNAPSHOT": {
          if (!sessionChatId) return;
          const snapshot = msg.payload || {};
          const session = sessions.get(sessionChatId) || {};
          const profile = session.profile || {};

          session.currentSnapshot = snapshot;
          session.currentCompany = snapshot.company || session.currentCompany || "";
          session.ws = ws;
          sessions.set(sessionChatId, session);

          console.log("[Snapshot] Received", snapshot?.fields?.length || 0, "fields");
          const plan = await planFill(snapshot, profile, sessionChatId, ws);

          session.fillPlan = plan;
          session.collectedAnswers = [];
          session.allFilledFields = [];
          session.questionsAsked = 0;
          session.awaitingSubmitConfirm = false;
          sessions.set(sessionChatId, session);

          if (!plan.needInput || plan.needInput.length === 0) {
            sendWs(ws, {
              type: "EXECUTE_FILL_PLAN",
              fillable: plan.fillable || [],
              skipIds: plan.skip || [],
              waitForAnswers: false
            });
            await bot.sendMessage(
              sessionChatId,
              `\uD83D\uDCCB ${snapshot.company || "Application"}\nFilling ${plan.fillable?.length || 0} fields...`
            );
          } else {
            sendWs(ws, {
              type: "EXECUTE_FILL_PLAN",
              fillable: plan.fillable || [],
              skipIds: plan.skip || [],
              waitForAnswers: true
            });
            await bot.sendMessage(
              sessionChatId,
              `\uD83D\uDCCB ${snapshot.company || "Application"}\n\n` +
              `Filling ${plan.fillable?.length || 0} fields automatically.\n` +
              `Need ${plan.needInput.length} answer${plan.needInput.length > 1 ? "s" : ""} first:`
            );
            await askNextQuestion(sessionChatId, session);
          }
          break;
        }

        case "FORM_BLOCKED": {
          if (!sessionChatId) return;
          const blocker = msg.blocker || msg.payload || {};
          const blockerMessage = String(blocker.message || "Form is blocked.");
          await bot.sendMessage(sessionChatId, `\u26A0\uFE0F ${blockerMessage}`);
          break;
        }

        case "TELEGRAM_STATUS": {
          if (!sessionChatId) break;
          const { message } = msg.payload || {};
          if (message) {
            await bot.sendMessage(sessionChatId, message);
          }
          break;
        }

        case "GENERATE_COVER_LETTER": {
          if (!sessionChatId) break;
          const {
            jobDescription = "",
            companyName = "",
            pageTitle = "",
            url = "",
            fieldLabel = "Cover Letter"
          } = msg.payload || {};

          const session = sessions.get(sessionChatId) || {};
          const profile = session.profile || {};

          console.log("[CoverLetter] Generating for:", companyName);

          const coverLetter = await generateCoverLetter(
            jobDescription,
            companyName,
            profile,
            pageTitle
          );

          sendWs(ws, {
            type: "FILL_COVER_LETTER",
            coverLetter
          });

          const preview = String(coverLetter || "").substring(0, 300);
          const hasMore = String(coverLetter || "").length > 300;
          const quotedPreview = `"${preview}${hasMore ? "..." : ""}"`;

          await bot.sendMessage(
            sessionChatId,
            `✍️ Cover letter written for ${companyName || "this role"}:\n\n` +
            `${quotedPreview}\n\n` +
            "Cover letter has been filled in.\n" +
            "Reply:\n" +
            "• YES to submit as-is\n" +
            "• \"edit cover letter [instruction]\" to change it\n" +
            "• \"regenerate\" for a new version"
          );

          session.coverLetter = coverLetter;
          session.coverLetterContext = {
            jobDescription,
            companyName,
            pageTitle,
            url,
            fieldLabel
          };
          session.lastJobDescription = jobDescription;
          session.lastJobTitle = pageTitle;
          sessions.set(sessionChatId, session);
          break;
        }

        case "FIELD_UPDATED": {
          if (!sessionChatId) break;
          const {
            fieldLabel = "Field",
            value = "",
            actual = ""
          } = msg.payload || msg || {};

          const displayVal = String(actual || value).substring(0, 30);
          const session = sessions.get(sessionChatId) || {};
          if (session) {
            sessions.set(sessionChatId, session);
          }

          await bot.sendMessage(
            sessionChatId,
            `✅ ${fieldLabel} → ${displayVal}\n\n` +
            `Tell me what else to change\n` +
            `or reply YES to submit`
          );
          break;
        }

        case "FIELD_UPDATE_FAILED": {
          if (!sessionChatId) break;
          const {
            fieldLabel = "Field",
            reason = "Not found"
          } = msg.payload || msg || {};

          await bot.sendMessage(
            sessionChatId,
            `⚠️ Could not update "${fieldLabel}"\n` +
            `Reason: ${reason}\n\n` +
            `Try being more specific:\n` +
            `"City: Pleasanton"\n` +
            `"First Name: Hemanth"`
          );
          break;
        }

        case "FILL_COMPLETE": {
          if (!sessionChatId) return;
          await handlePageCompleteMessage(sessionChatId, {
            ...msg,
            autoAdvancing: Boolean(msg.autoAdvancing || msg.autoAdvanced),
            isLastPage: Boolean(msg.isLastPage)
          });
          break;
        }

        case "PAGE_COMPLETE": {
          if (!sessionChatId) return;
          await handlePageCompleteMessage(sessionChatId, msg);
          break;
        }

        case "SUBMITTED": {
          if (!sessionChatId) return;
          const co = msg.companyName ||
            "the company";
          await bot.sendMessage(sessionChatId,
            `\u2705 Application submitted to ${co}!\n\nGood luck! \uD83C\uDF40`);
          const session = sessions.get(sessionChatId) || {};
          session.awaitingSubmitConfirm = false;
          sessions.set(sessionChatId, session);
          break;
        }

        case "SUBMIT_FAILED": {
          if (!sessionChatId) return;
          const reason = String(msg.reason || "Submit button not found");
          await bot.sendMessage(
            sessionChatId,
            `I could not submit automatically: ${reason}\nPlease click Submit manually in the browser.`
          );
          break;
        }

        case "PROFILE_SYNC": {
          if (!sessionChatId) return;
          const session = sessions.get(sessionChatId) || {};
          session.profile = msg.profile || {};
          sessions.set(sessionChatId, session);
          break;
        }

        default:
          break;
      }
    } catch (e) {
      console.error("[WS] Error:", e);
    }
  });

  ws.on("close", () => {
    if (!sessionChatId) return;
    const session = sessions.get(sessionChatId);
    if (!session) return;
    session.ws = null;
    sessions.set(sessionChatId, session);
  });
});

bot.onText(/\/fill/, async (msg) => {
  const chatId = String(msg.chat.id);
  const session = sessions.get(chatId) || {};
  if (!isWsOpen(session?.ws)) {
    await bot.sendMessage(chatId, "Desktop not connected. Open Chrome with FormPilot.");
    return;
  }
  pendingQuestions.delete(chatId);
  session.awaitingSubmitConfirm = false;
  session.allFilledFields = [];
  session.fillPlan = null;
  session.collectedAnswers = [];
  session.questionsAsked = 0;
  sessions.set(chatId, session);
  sendWs(session.ws, { type: "TRIGGER_FILL" });
  await bot.sendMessage(chatId, "Scanning and filling...");
});

bot.onText(/\/status/, async (msg) => {
  const chatId = String(msg.chat.id);
  const session = sessions.get(chatId);
  const connected = isWsOpen(session?.ws);
  const profile = session?.profile || {};
  const name = profile.firstName || "";
  const email = profile.email || "";

  const text =
    `${connected ? "Desktop connected" : "Desktop not connected"}\n` +
    (name ? `Name: ${name}\n` : "") +
    (email ? `Email: ${email}\n` : "") +
    (!connected ? "\nOpen Chrome with FormPilot" : "");

  await bot.sendMessage(chatId, text);
});

bot.onText(/\/help/, async (msg) => {
  const chatId = String(msg.chat.id);
  await bot.sendMessage(
    chatId,
    "FormPilot Commands\n\n" +
    "/fill - Fill the current form\n" +
    "/status - Check connection\n" +
    "/profile - Your profile\n" +
    "/start - Get pairing code\n\n" +
    "Just type naturally:\n" +
    "\"fill\" - fill the form\n" +
    "\"linkedin is [url]\" - save field\n" +
    "Share a job URL - opens on desktop"
  );
});

bot.onText(/\/profile/, async (msg) => {
  const chatId = String(msg.chat.id);
  const session = sessions.get(chatId);
  const f = session?.profile || {};

  const text =
    "Profile\n\n" +
    `Name: ${f.firstName || ""} ${f.lastName || ""}\n` +
    `Email: ${f.email || "-"}\n` +
    `Phone: ${f.phone || "-"}\n` +
    `Title: ${f.currentTitle || "-"}\n` +
    `Location: ${f.locationCity || ""} ${f.locationState || ""}\n` +
    `LinkedIn: ${f.linkedin || "-"}\n` +
    `Resume: ${f.resumeFileName ? `yes (${f.resumeFileName})` : "not uploaded"}`;

  await bot.sendMessage(chatId, text);
});

bot.on("message", async (msg) => {
  const chatId = String(msg.chat.id);
  const text = String(msg.text || "");
  if (!text || text.startsWith("/")) return;

  let session = sessions.get(chatId) || {};
  const trimmed = text.trim();

  const workMatch = text.match(/^work:\s*(.+),\s*(.+),\s*(\d{4}),\s*(\d{4})/i);
  if (workMatch) {
    if (!isWsOpen(session?.ws)) {
      await bot.sendMessage(chatId, "Desktop not connected.");
      return;
    }
    const [, company, title, start, end] = workMatch;
    sendWs(session.ws, {
      type: "SAVE_PROFILE_FIELD",
      key: "workExperience",
      value: [{
        company: company.trim(),
        title: title.trim(),
        startYear: start,
        endYear: end,
        current: false
      }],
      merge: true
    });
    session.awaitingProfileData = false;
    sessions.set(chatId, session);
    await bot.sendMessage(
      chatId,
      "✅ Saved work experience.\nType \"fill\" to retry the form."
    );
    return;
  }

  const eduMatch = text.match(/^edu:\s*(.+),\s*(.+),\s*(.+),\s*(\d{4})/i);
  if (eduMatch) {
    if (!isWsOpen(session?.ws)) {
      await bot.sendMessage(chatId, "Desktop not connected.");
      return;
    }
    const [, school, degree, major, year] = eduMatch;
    sendWs(session.ws, {
      type: "SAVE_PROFILE_FIELD",
      key: "education",
      value: [{
        school: school.trim(),
        degree: degree.trim(),
        fieldOfStudy: major.trim(),
        endYear: year
      }],
      merge: true
    });
    session.awaitingProfileData = false;
    sessions.set(chatId, session);
    await bot.sendMessage(
      chatId,
      "✅ Saved education.\nType \"fill\" to retry the form."
    );
    return;
  }

  const editMatch = text.match(/^edit\s+cover\s*letter\s+(.+)/i);
  const rewriteMatch = text.match(/^rewrite\s+cover\s*letter\s+(.+)/i);
  const isRegenerate = /^regenerate$/i.test(trimmed);
  if (editMatch || rewriteMatch || isRegenerate) {
    const current = sessions.get(chatId) || {};
    if (!current.coverLetterContext) {
      await bot.sendMessage(chatId, "No cover letter to edit. Fill a form first.");
      return;
    }

    const instruction = editMatch
      ? String(editMatch[1] || "").trim()
      : rewriteMatch
        ? String(rewriteMatch[1] || "").trim()
        : "rewrite it";
    await bot.sendMessage(chatId, "✍️ Rewriting cover letter...");

    const {
      jobDescription,
      companyName,
      pageTitle
    } = current.coverLetterContext;
    const profile = current.profile || {};

    let newLetter = "";
    if (ANTHROPIC_KEY && (editMatch || rewriteMatch) && !isRegenerate) {
      const systemPrompt = "Edit the cover letter as instructed. Return only the updated letter text.";
      const userMessage =
        `Current cover letter:\n${current.coverLetter || ""}\n\n` +
        `Instruction: ${instruction}\n\n` +
        "Return the updated letter only.";

      newLetter = String(await callClaude(systemPrompt, userMessage, 600) || "").trim();
    }

    if (!newLetter) {
      newLetter = await generateCoverLetter(
        jobDescription,
        companyName,
        profile,
        pageTitle
      );
    }

    if (newLetter && isWsOpen(current.ws)) {
      sendWs(current.ws, {
        type: "FILL_COVER_LETTER",
        coverLetter: newLetter
      });

      const preview = String(newLetter).substring(0, 300);
      const quotedPreview = `"${preview}${newLetter.length > 300 ? "..." : ""}"`;
      await bot.sendMessage(
        chatId,
        `✅ Cover letter updated:\n\n${quotedPreview}\n\n` +
        "Reply YES to submit or edit again."
      );

      current.coverLetter = newLetter;
      sessions.set(chatId, current);
    } else if (!isWsOpen(current.ws)) {
      await bot.sendMessage(chatId, "Desktop not connected.");
    } else {
      await bot.sendMessage(chatId, "Could not rewrite cover letter right now.");
    }
    return;
  }

  if (session?.awaitingSubmitConfirm) {
    if (/^(yes|submit|go|confirm|looks good|do it|apply)$/i
      .test(trimmed)) {

      session.awaitingSubmitConfirm = false;
      sessions.set(chatId, session);

      if (!isWsOpen(session?.ws)) {
        await bot.sendMessage(chatId, "Desktop not connected.");
        return;
      }
      sendWs(session.ws, {
        type: "SUBMIT_FORM"
      });
      await bot.sendMessage(chatId,
        "Submitting... \u23F3");
      return;
    }
    if (/^(no|wait|stop|cancel)$/i
      .test(trimmed)) {
      session.awaitingSubmitConfirm = false;
      sessions.set(chatId, session);
      await bot.sendMessage(chatId,
        "Cancelled. Form is still open.\n" +
        "Reply \"submit\" when ready.");
      return;
    }
    if (!isWsOpen(session?.ws)) {
      await bot.sendMessage(chatId, "Desktop not connected.");
      return;
    }
    const updates = await parseInstruction(
      text,
      session.currentSnapshot,
      session.profile
    );
    if (updates?.length > 0) {
      updates.forEach((update) => {
        sendWs(session.ws, {
          type: "UPDATE_FIELD",
          instruction: text,
          fieldLabel: update.fieldLabel,
          fieldId: update.fieldId,
          value: update.value,
          action: update.action || "fill"
        });
      });
      const summary = updates
        .map((update) => `- ${update.fieldLabel}: ${update.value}`)
        .join("\n");
      await bot.sendMessage(
        chatId,
        `Updating:\n${summary}\n\nReply YES to submit or tell me what else to change`
      );
    } else {
      await bot.sendMessage(
        chatId,
        "I couldn't understand that. Try: \"City Pleasanton\" or \"no SMS\" or \"salary 120k\"\n\nReply YES when ready to submit"
      );
    }
    return;
  }

  if (pendingQuestions.has(chatId)) {
    const pending = pendingQuestions.get(chatId);
    pendingQuestions.delete(chatId);

    if (pending?.isFromPlan) {
      if (!isWsOpen(session?.ws)) {
        await bot.sendMessage(chatId, "Desktop not connected.");
        return;
      }
      const field = pending.field || {};
      const interpreted = await interpretAnswer(trimmed, field);
      const value = interpreted || trimmed;
      await saveAnswer(
        session.ws,
        chatId,
        field,
        value,
        session.currentCompany || session.companyName || ""
      );

      session.collectedAnswers = Array.isArray(session.collectedAnswers)
        ? session.collectedAnswers
        : [];
      session.collectedAnswers.push({ field, value });
      sessions.set(chatId, session);

      await bot.sendMessage(chatId, "\u2705");
      await askNextQuestion(chatId, session);
      return;
    }

    const {
      field,
      remainingFields = [],
      companyName = "",
      profile = {},
      allFilledFields = []
    } = pending || {};

    if (!isWsOpen(session?.ws)) {
      await bot.sendMessage(chatId, "Desktop not connected.");
      return;
    }

    const userAnswer = trimmed;
    const saveKey = field?.key || field?.fieldKey || inferKey(field?.label);
    const companyKey = companyName ?
      companyName.toLowerCase() : null;

    if (saveKey) {
      sendWs(session.ws, {
        type: "SAVE_AND_FILL",
        key: saveKey,
        value: userAnswer,
        companyKey: companyKey,
        fillNow: false
      });
    }

    sendWs(session.ws, {
      type: "FILL_FIELD",
      fieldId: field?.id || field?.fieldId || saveKey,
      fieldLabel: field?.label || field?.key || "Field",
      key: saveKey || "",
      value: userAnswer
    });

    allFilledFields.push({
      label: field?.label || field?.key || "Field",
      value: userAnswer
    });
    session.allFilledFields = allFilledFields;
    session.companyName = companyName || session.companyName;
    sessions.set(chatId, session);

    await bot.sendMessage(chatId,
      "Got it \u2705");

    if (remainingFields.length > 0) {
      const nextField =
        remainingFields.shift();
      const question =
        await generateQuestion(
          nextField, companyName, profile);

      pendingQuestions.set(chatId, {
        field: nextField,
        remainingFields,
        companyName,
        profile,
        allFilledFields
      });

      await bot.sendMessage(
        chatId, question);
    } else {
      await showFinalSummary(
        chatId, allFilledFields,
        companyName, session);
    }
    return;
  }

  const urlMatch = text.match(/https?:\/\/[^\s]+/);
  if (urlMatch) {
    const url = urlMatch[0];
    if (isWsOpen(session?.ws)) {
      if (isJobUrl(url)) {
        await bot.sendMessage(
          chatId,
          `\uD83D\uDD17 Opening job application...\n${url}\n\nReading form and planning fill.`
        );
        sendWs(session.ws, { type: "OPEN_AND_FILL", url, mode: "smart" });
      } else {
        await bot.sendMessage(
          chatId,
          `Opening: ${url}\nType "fill" when form is ready.`
        );
        sendWs(session.ws, { type: "OPEN_AND_FILL", url, mode: "manual" });
      }
    } else {
      const s = session || {};
      s.pendingUrl = url;
      sessions.set(chatId, s);
      await bot.sendMessage(chatId, "Desktop not connected. Open Chrome with FormPilot first.");
    }
    return;
  }

  if (/^(fill|go|start|fill again|retry|try again|apply)$/i.test(text.trim())) {
    if (isWsOpen(session?.ws)) {
      pendingQuestions.delete(chatId);
      session.awaitingSubmitConfirm = false;
      session.allFilledFields = [];
      session.fillPlan = null;
      session.collectedAnswers = [];
      session.questionsAsked = 0;
      sessions.set(chatId, session);
      sendWs(session.ws, { type: "TRIGGER_FILL" });
      await bot.sendMessage(chatId, "Filling...");
    } else {
      await bot.sendMessage(chatId, "Open Chrome with FormPilot first.");
    }
    return;
  }

  const fieldUpdate = text.match(/^(.+?)\s+is\s+(.+)$/i);
  if (fieldUpdate) {
    const key = inferKey(fieldUpdate[1].trim());
    if (key && isWsOpen(session?.ws)) {
      const value = fieldUpdate[2].trim();
      sendWs(session.ws, {
        type: "SAVE_AND_FILL",
        key,
        value,
        fillNow: false
      });
      sendWs(session.ws, {
        type: "FILL_FIELD",
        fieldId: key,
        fieldLabel: fieldUpdate[1].trim(),
        key,
        value
      });
      await bot.sendMessage(chatId, `Saved ${fieldUpdate[1]}. Filling now...`);
      return;
    }
  }

  await bot.sendMessage(
    chatId,
    "Try:\n" +
    "- /fill to fill the form\n" +
    "- Share a job URL to open it\n" +
    "- \"linkedin is [url]\" to save\n" +
    "- /help for all commands"
  );
});

app.get('/', (req, res) => {
  res.json({
    status: 'ok',
    service: 'FormPilot Server',
    sessions: sessions.size,
    uptime: Math.floor(process.uptime())
  });
});

app.get('/ping', (req, res) => {
  res.json({ ok: true });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(
    `[Server] Listening on port ${PORT}`);
});
