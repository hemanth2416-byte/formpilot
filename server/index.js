'use strict';

try {
  require('dotenv').config();
} catch(e) {}

const express = require('express');
const { WebSocketServer } = require('ws');
const TelegramBot = require(
  'node-telegram-bot-api');
const http = require('http');
const cors = require('cors');
const crypto = require('crypto');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { google } = require('googleapis');
const { createRuntimeStatePersistence } = require('./stateStore');

const BOT_TOKEN = process.env.BOT_TOKEN;
const PORT = process.env.PORT || 3000;
const SERVER_URL =
  process.env.SERVER_URL || '';
const ANTHROPIC_KEY =
  process.env.ANTHROPIC_API_KEY || '';
const GOOGLE_CLIENT_ID =
  process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_CLIENT_SECRET =
  process.env.GOOGLE_CLIENT_SECRET || '';
const GOOGLE_REDIRECT_URI =
  process.env.GOOGLE_REDIRECT_URI ||
  "https://formpilot-production-ced2.up.railway.app/auth/google/callback";

const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.readonly"
];
const DASHBOARD_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SERVER_DATA_DIR = path.join(__dirname, 'data');
const SERVER_UPLOAD_DIR = path.join(SERVER_DATA_DIR, 'uploads');
const SERVER_GENERATED_DIR = path.join(SERVER_DATA_DIR, 'generated');

fs.mkdirSync(SERVER_UPLOAD_DIR, { recursive: true });
fs.mkdirSync(SERVER_GENERATED_DIR, { recursive: true });

function buildStoredFilePath(dirPath, prefix, ext = '') {
  const suffix = crypto.randomBytes(6).toString('hex');
  return path.join(
    dirPath,
    `${prefix}_${Date.now()}_${suffix}${ext}`
  );
}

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
app.use(cors({
  origin: [
    'http://localhost:5173',
    'http://localhost:3000',
    'https://formpilot.ai',
    'https://www.formpilot.ai',
    /https:\/\/.*\.vercel\.app$/
  ],
  credentials: true
}));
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
// chatId -> timestamp
const searchCooldowns = new Map();
// chatId -> oauth tokens
const googleTokens = new Map();
// token -> { chatId, expiresAt }
const authTokens = new Map();
const runtimeStatePersistence = createRuntimeStatePersistence({
  sessions,
  pairingCodes,
  chatToUser,
  pendingQuestions,
  searchCooldowns,
  googleTokens,
  authTokens
});

runtimeStatePersistence.hydrate();

const upload = multer({
  dest: SERVER_UPLOAD_DIR,
  limits: {
    fileSize: 10 * 1024 * 1024
  },
  fileFilter: (req, file, cb) => {
    const allowed = [
      ".pdf",
      ".docx",
      ".doc",
      ".txt",
      ".odt"
    ];
    const ext = path.extname(String(file?.originalname || "")).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
      return;
    }
    cb(new Error("Unsupported file type. Upload PDF, DOCX, DOC, or TXT"));
  }
});

function generateCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "FP-";
  for (let i = 0; i < 4; i += 1) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function generateDashboardToken(chatId) {
  const token = crypto.randomBytes(32).toString("hex");
  authTokens.set(token, {
    chatId: String(chatId || ""),
    expiresAt: Date.now() + DASHBOARD_TOKEN_TTL_MS
  });
  return token;
}

function requireDashboardAuth(req, res, next) {
  const auth = String(req.headers?.authorization || "");
  const token = auth.replace("Bearer ", "").trim();
  if (!token) {
    return res.status(401).json({
      error: "No token provided"
    });
  }

  const authEntry = authTokens.get(token);
  const chatId = typeof authEntry === "string"
    ? authEntry
    : String(authEntry?.chatId || "");
  const expiresAt = typeof authEntry === "object"
    ? Number(authEntry?.expiresAt || 0)
    : 0;

  if (!chatId || (expiresAt && Date.now() > expiresAt)) {
    authTokens.delete(token);
    return res.status(401).json({
      error: "Invalid or expired token"
    });
  }

  req.chatId = chatId;
  req.dashToken = token;
  next();
}

function createOAuthClient() {
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
    return null;
  }
  return new google.auth.OAuth2(
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
    GOOGLE_REDIRECT_URI
  );
}

function getAuthUrl(chatId) {
  const oauth2Client = createOAuthClient();
  if (!oauth2Client) return "";
  return oauth2Client.generateAuthUrl({
    access_type: "offline",
    scope: GOOGLE_SCOPES,
    prompt: "consent",
    state: String(chatId || "")
  });
}

function saveGoogleTokens(chatId, tokens) {
  const key = String(chatId || "");
  const nextTokens = tokens && typeof tokens === "object"
    ? { ...tokens }
    : null;
  if (!key || !nextTokens) return;
  googleTokens.set(key, nextTokens);
  const session = sessions.get(key) || {};
  session.googleTokens = nextTokens;
  session.googleConnectedAt = Date.now();
  sessions.set(key, session);
}

function getGoogleTokens(chatId) {
  const key = String(chatId || "");
  const session = sessions.get(key) || {};
  return session.googleTokens || googleTokens.get(key) || null;
}

async function getAuthenticatedClient(chatId) {
  const tokens = getGoogleTokens(chatId);
  if (!tokens) return null;

  const oauth2Client = createOAuthClient();
  if (!oauth2Client) return null;

  oauth2Client.setCredentials(tokens);
  oauth2Client.on("tokens", (newTokens = {}) => {
    const merged = {
      ...tokens,
      ...newTokens
    };
    if (!newTokens.refresh_token && tokens.refresh_token) {
      merged.refresh_token = tokens.refresh_token;
    }
    saveGoogleTokens(chatId, merged);
  });

  return oauth2Client;
}

function isGoogleConnected(chatId) {
  return !!getGoogleTokens(chatId);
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
      text += "\n\nðŸ“ Work History:";
      modalResults.filled.forEach((item) => {
        const line = String(item).replace(/^(work|education)\s*:\s*/i, "").trim();
        if (line) text += `\nâœ… ${line}`;
      });
    }
    if (modalResults.skipped.length > 0) {
      text += "\n\nâš ï¸ Work history not in profile";
      text += "\nAdd via: Settings â†’ Work Experience";
    }
    if (modalResults.errors.length > 0) {
      text += "\n\nâš ï¸ Some sections need manual fill";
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
    text += "\n\nðŸ“ Work History:";
    modalResults.filled.forEach((item) => {
      const line = String(item).replace(/^(work|education)\s*:\s*/i, "").trim();
      if (line) text += `\nâœ… ${line}`;
    });
  }
  if (modalResults.skipped.length > 0) {
    text += "\n\nâš ï¸ Work history not in profile";
    text += "\nAdd via: Settings â†’ Work Experience";
  }
  if (modalResults.errors.length > 0) {
    text += "\n\nâš ï¸ Some sections need manual fill";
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

async function detectJobSearchIntent(text) {
  const lower = String(text || "").toLowerCase().trim();
  const jobTriggers = [
    /find\s+.*(job|role|position|opening|work)/i,
    /search\s+.*(job|role|position)/i,
    /look\s+for\s+.*(job|role)/i,
    /jobs?\s+in\s+/i,
    /jobs?\s+at\s+/i,
    /hiring\s+for/i,
    /apply\s+to\s+.*(job|role|company)/i,
    /show\s+me\s+jobs/i,
    /get\s+me\s+jobs/i,
    /job\s+search/i
  ];

  const isJobSearch = jobTriggers.some((r) => r.test(lower));
  if (!isJobSearch) return null;
  return parseJobQuery(text);
}

function detectInterviewIntent(text) {
  const input = String(text || "").trim();
  const patterns = [
    /interview\s+(?:at|with|for)\s+([A-Za-z0-9\s&.]+?)(?:\s+tomorrow|\s+today|\s+on|\s+next|\s*$)/i,
    /(?:got|have|scheduled)\s+(?:an?\s+)?interview\s+(?:at|with|for)\s+([A-Za-z0-9\s&.]+)/i,
    /prep(?:are)?\s+(?:for\s+)?(?:interview\s+)?(?:at|with|for)\s+([A-Za-z0-9\s&.]+)/i,
    /([A-Za-z0-9\s&.]+)\s+interview\s+(?:tomorrow|today|prep)/i,
    /interview\s+prep\s+([A-Za-z0-9\s&.]+)/i
  ];

  for (const pattern of patterns) {
    const match = input.match(pattern);
    if (match?.[1]) {
      const company = String(match[1])
        .trim()
        .replace(/\s+/g, " ")
        .replace(/\binterview\b$/i, "")
        .replace(/\bprep\b$/i, "")
        .trim()
        .slice(0, 60);
      if (company.length > 1) {
        return {
          company,
          raw: input
        };
      }
    }
  }

  return null;
}

function getCompanyInfoFallback(name) {
  return {
    name,
    description: "Technology company",
    size: "unknown",
    industry: "Technology",
    knownFor: [],
    techStack: [],
    culture: "",
    recentNews: "",
    interviewStyle: "mixed",
    glassdoorRating: null,
    tips: [
      "Research their products before the interview",
      "Prepare STAR format stories",
      "Have questions ready to ask"
    ]
  };
}

async function getCompanyInfo(companyName) {
  if (!ANTHROPIC_KEY) {
    return getCompanyInfoFallback(companyName);
  }

  const systemPrompt =
    "You are a company research assistant. Return JSON only. No markdown, no explanation.";

  const userMessage = `
Research this company for a job
interview candidate:
Company: "${companyName}"

Return JSON:
{
  "name": "full company name",
  "description": "1 sentence what they do",
  "size": "startup/mid/large/enterprise",
  "industry": "industry name",
  "knownFor": ["product1", "product2"],
  "techStack": ["tech1", "tech2", "tech3"],
  "culture": "1 sentence about culture",
  "recentNews": "1 recent notable thing",
  "interviewStyle": "technical/behavioral/mixed",
  "glassdoorRating": "if known, else null",
  "tips": ["tip1", "tip2"]
}
  `.trim();

  try {
    const response = await callClaude(
      systemPrompt,
      userMessage,
      500
    );

    if (response) {
      const clean = String(response)
        .replace(/```json\n?/gi, "")
        .replace(/```\n?/g, "")
        .trim();
      return JSON.parse(clean);
    }
  } catch (e) {
    console.error("[CompanyInfo] Error:", e.message);
  }

  return getCompanyInfoFallback(companyName);
}

function getDefaultQuestions(company, role, style) {
  const interviewStyle = String(style || "mixed").toLowerCase();
  const question3 = interviewStyle === "behavioral"
    ? "Tell me about a time you influenced a technical decision without authority."
    : "What is your experience with system design and scalability?";

  return [
    {
      type: "behavioral",
      question: `Tell me about yourself and why you want to work at ${company}.`,
      why: "Standard opener at most companies",
      tip: "Keep to 2 minutes. End with why this role excites you.",
      framework: null
    },
    {
      type: "behavioral",
      question: "Tell me about a time you handled a difficult technical challenge.",
      why: "Tests problem-solving approach",
      tip: "Use STAR format. Focus on your specific contribution.",
      framework: "STAR"
    },
    {
      type: interviewStyle === "behavioral" ? "situational" : "technical",
      question: question3,
      why: "Tests technical depth",
      tip: "Mention specific scale numbers from your experience.",
      framework: null
    },
    {
      type: "cultural",
      question: `What do you know about ${company} and why do you want to join us?`,
      why: "Tests company research",
      tip: `Research ${company}'s products, mission, and recent news before the interview.`,
      framework: null
    },
    {
      type: "situational",
      question: "Where do you see yourself in 5 years?",
      why: "Tests ambition and fit",
      tip: "Align your goals with the company's growth areas.",
      framework: null
    }
  ];
}

function normalizeInterviewQuestions(items, companyName, role, style) {
  const fallback = getDefaultQuestions(companyName, role, style);
  if (!Array.isArray(items) || items.length === 0) {
    return fallback;
  }

  const normalized = items
    .slice(0, 10)
    .map((item) => ({
      type: String(item?.type || "technical").trim().toLowerCase(),
      question: String(item?.question || "").trim(),
      why: String(item?.why || "").trim(),
      tip: String(item?.tip || "").trim(),
      framework: item?.framework ? String(item.framework).trim() : null
    }))
    .filter((q) => q.question.length > 0);

  return normalized.length > 0 ? normalized : fallback;
}

async function generateInterviewQuestions(
  companyName,
  role,
  companyInfo,
  profile,
  count = 5
) {
  const profileObj = profile && typeof profile === "object" ? profile : {};
  const name = [
    profileObj.firstName,
    profileObj.lastName
  ].filter(Boolean).join(" ") || "you";

  const recentWork = Array.isArray(profileObj.workExperience) &&
    profileObj.workExperience.length > 0
    ? profileObj.workExperience[0]
    : null;

  const education = Array.isArray(profileObj.education) &&
    profileObj.education.length > 0
    ? profileObj.education[0]
    : null;

  const skills = Array.isArray(profileObj.skills)
    ? profileObj.skills.join(", ")
    : (profileObj.skills || "");

  if (!ANTHROPIC_KEY) {
    return getDefaultQuestions(
      companyName,
      role,
      companyInfo?.interviewStyle
    );
  }

  const systemPrompt =
    "You generate targeted interview prep questions with personalized coaching tips. Return JSON only.";

  const userMessage = `
Generate ${count} interview questions
for this candidate:

Company: ${companyName}
Role: ${role || "Software Engineer"}
Interview style: ${companyInfo?.interviewStyle || "mixed"}
Tech stack: ${(companyInfo?.techStack || []).join(", ") || "unknown"}

Candidate profile:
Name: ${name}
Skills: ${skills}
Recent role: ${recentWork
    ? `${recentWork.title || "Role"} at ${recentWork.company || "Company"}`
    : "not provided"}
Education: ${education
    ? `${education.degree || "Degree"} from ${education.school || "School"}`
    : "not provided"}

Return JSON array:
[
  {
    "type": "system_design|behavioral|technical|cultural|situational",
    "question": "exact interview question",
    "why": "why they likely ask this",
    "tip": "personalized coaching tip for THIS candidate",
    "framework": "STAR|explain-solve-reflect|null"
  }
]

Mix question types appropriately.
Make tips SPECIFIC to their experience.
  `.trim();

  try {
    const response = await callClaude(
      systemPrompt,
      userMessage,
      1000
    );

    if (response) {
      const clean = String(response)
        .replace(/```json\n?/gi, "")
        .replace(/```\n?/g, "")
        .trim();
      const parsed = JSON.parse(clean);
      return normalizeInterviewQuestions(
        parsed,
        companyName,
        role,
        companyInfo?.interviewStyle
      );
    }
  } catch (e) {
    console.error("[Questions] Error:", e.message);
  }

  return getDefaultQuestions(
    companyName,
    role,
    companyInfo?.interviewStyle
  );
}

function formatInterviewPrep(companyName, role, companyInfo, questions) {
  const typeEmoji = {
    system_design: "\u{1F3D7}",
    behavioral: "\u{1F4AC}",
    technical: "\u{1F4BB}",
    cultural: "\u{1F3E2}",
    situational: "\u{1F3AF}"
  };

  let msg = `\u{1F3AF} Interview Prep: ${companyName}\n`;
  if (role) {
    msg += `Role: ${role}\n`;
  }
  msg += "\n";

  if (companyInfo?.description) {
    msg += `\u{1F4CC} About ${companyName}:\n`;
    msg += `${companyInfo.description}\n`;

    if (companyInfo.knownFor?.length) {
      msg += `Known for: ${companyInfo.knownFor.slice(0, 3).join(", ")}\n`;
    }

    if (companyInfo.techStack?.length) {
      msg += `Tech: ${companyInfo.techStack.slice(0, 4).join(", ")}\n`;
    }

    if (companyInfo.interviewStyle) {
      msg += `Interview style: ${companyInfo.interviewStyle}\n`;
    }
    msg += "\n";
  }

  msg += `\u{1F525} Top ${questions.length} likely questions:\n\n`;

  questions.forEach((q, i) => {
    const emoji = typeEmoji[q.type] || "\u2753";
    msg +=
      `${i + 1}. ${emoji} ${String(q.type || "question").toUpperCase().replace(/_/g, " ")}\n` +
      `"${q.question}"\n\n` +
      `\u{1F4A1} ${q.tip || "Practice a concise, specific answer."}\n\n`;
  });

  if (companyInfo?.tips?.length) {
    msg += `\u2705 Tips for ${companyName}:\n`;
    companyInfo.tips.forEach((tip) => {
      msg += `- ${tip}\n`;
    });
    msg += "\n";
  }

  msg +=
    "Reply:\n" +
    "- YES - start mock interview\n" +
    "- \"more questions\" - 5 more\n" +
    "- \"salary info\" - comp data\n" +
    `- "about ${companyName}" - more company info`;

  return msg;
}

async function getSalaryInfo(role, company, location) {
  if (!ANTHROPIC_KEY) {
    return (
      "\u{1F4B0} Salary Research\n\n" +
      `For ${role} at ${company}:\n` +
      "Check Levels.fyi, Glassdoor,\n" +
      "and LinkedIn Salary for\n" +
      "current market rates.\n\n" +
      "Tip: Always negotiate -\n" +
      "first offer is rarely the best."
    );
  }

  const systemPrompt =
    "You provide salary research. Be specific with ranges. Keep response under 150 words.";

  const userMessage = `
Salary info for:
Role: ${role}
Company: ${company}
Location: ${location || "US"}

Provide:
1. Typical range at this company
2. Market rate for this role/location
3. Negotiation tip
4. What to say if asked expected salary

Keep it practical and specific.
  `.trim();

  const info = await callClaude(
    systemPrompt,
    userMessage,
    300
  );

  return (
    "\u{1F4B0} Salary Research:\n\n" +
    (info || "Check Levels.fyi and Glassdoor for current rates.")
  );
}

function parsedSummary(parsed) {
  const lines = [];
  if (parsed?.summary) {
    lines.push("  \u2705 Summary");
  }
  if (parsed?.experience?.length) {
    lines.push(`  \u2705 ${parsed.experience.length} work experience entries`);
  }
  if (parsed?.skills?.length) {
    lines.push(`  \u2705 ${parsed.skills.length} skills`);
  }
  if (parsed?.education?.length) {
    lines.push(`  \u2705 ${parsed.education.length} education entries`);
  }
  return lines.join("\n") || "  \u2705 Content extracted";
}

function escapeXml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeRegex(text) {
  return String(text || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getContentTypesXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;
}

function getRelsXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
}

function getDocumentRelsXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
</Relationships>`;
}

function getStylesXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
  </w:style>
</w:styles>`;
}

function paragraphXml(text, opts = {}) {
  const safe = escapeXml(text || "");
  if (!safe) {
    return "<w:p/>";
  }
  const boldOpen = opts.bold ? "<w:rPr><w:b/></w:rPr>" : "";
  const preserve = /(^\s)|(\s$)|\s{2,}/.test(String(text || ""))
    ? ' xml:space="preserve"'
    : "";
  return `<w:p><w:r>${boldOpen}<w:t${preserve}>${safe}</w:t></w:r></w:p>`;
}

function parseTextIntoSections(text) {
  const lines = String(text || "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const result = {
    name: "",
    contact: "",
    summary: "",
    experience: [],
    skills: [],
    education: [],
    certifications: [],
    rawText: String(text || "")
  };

  let currentSection = null;
  let currentJob = null;

  const sectionPatterns = {
    summary: /^(summary|objective|profile|about me|professional summary)$/i,
    experience: /^(experience|work experience|employment|work history|professional experience)$/i,
    skills: /^(skills|technical skills|core competencies|technologies|expertise)$/i,
    education: /^(education|academic background|qualifications)$/i,
    certifications: /^(certifications|certificates|licenses)$/i
  };

  const datePattern = /(\d{4}|\w+\s+\d{4})\s*[-â€“â€”]\s*(\d{4}|\w+\s+\d{4}|present|current)/i;
  const bulletPattern = /^[â€¢\-\*\u2022\u25CF\u25AAâ–ºâ–¸]\s+(.+)/;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    let sectionFound = false;
    for (const [section, pattern] of Object.entries(sectionPatterns)) {
      if (pattern.test(line.toLowerCase()) && line.length < 50) {
        currentSection = section;
        sectionFound = true;
        if (currentSection !== "experience" && currentJob) {
          result.experience.push(currentJob);
          currentJob = null;
        }
        break;
      }
    }
    if (sectionFound) continue;

    if (!result.name && !currentSection && line.length < 60 && !/[@\d]/.test(line)) {
      result.name = line;
      continue;
    }

    if (!currentSection && (line.includes("@") || /\d{3}[-.\s]?\d{3}/.test(line) || /linkedin/i.test(line))) {
      result.contact += `${line}\n`;
      continue;
    }

    if (currentSection === "summary") {
      result.summary += `${line} `;
      continue;
    }

    if (currentSection === "experience") {
      if (datePattern.test(line)) {
        if (currentJob) {
          result.experience.push(currentJob);
        }
        currentJob = {
          raw: line,
          company: "",
          title: "",
          dates: line.match(datePattern)?.[0] || "",
          bullets: [],
          rawLines: [line]
        };
        if (i > 0) {
          currentJob.title = lines[i - 1] || "";
        }
        if (i > 1) {
          currentJob.company = lines[i - 2] || "";
        }
        continue;
      }

      const bulletMatch = line.match(bulletPattern);
      if (bulletMatch && currentJob) {
        currentJob.bullets.push({
          original: bulletMatch[1],
          rewritten: null
        });
        continue;
      }

      if (currentJob) {
        currentJob.rawLines.push(line);
        if (!currentJob.company && line.length < 80) {
          currentJob.company = line;
        }
      }
      continue;
    }

    if (currentSection === "skills") {
      const skillItems = line
        .split(/[,|â€¢\-]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 1 && s.length < 40);
      result.skills.push(...skillItems);
      continue;
    }

    if (currentSection === "education") {
      if (line.length > 5) {
        result.education.push(line);
      }
      continue;
    }

    if (currentSection === "certifications") {
      if (line.length > 2) {
        result.certifications.push(line);
      }
    }
  }

  if (currentJob) {
    result.experience.push(currentJob);
  }

  result.summary = result.summary.trim();
  result.skills = Array.from(new Set(result.skills));
  return result;
}

function buildDocxXml(sections, name) {
  const docSections = sections && typeof sections === "object" ? sections : {};
  const body = [];

  if (docSections.name || name) {
    body.push(paragraphXml(docSections.name || name, { bold: true }));
  }
  if (docSections.contact) {
    String(docSections.contact)
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .forEach((line) => body.push(paragraphXml(line)));
  }

  if (docSections.summary) {
    body.push(paragraphXml("SUMMARY", { bold: true }));
    body.push(paragraphXml(docSections.summary));
  }

  if (Array.isArray(docSections.experience) && docSections.experience.length > 0) {
    body.push(paragraphXml("EXPERIENCE", { bold: true }));
    docSections.experience.forEach((job) => {
      if (job?.title) body.push(paragraphXml(job.title, { bold: true }));
      if (job?.company) body.push(paragraphXml(job.company));
      if (job?.dates) body.push(paragraphXml(job.dates));
      const bullets = Array.isArray(job?.bullets) ? job.bullets : [];
      bullets.forEach((bullet) => {
        const content = bullet?.rewritten || bullet?.original || bullet || "";
        body.push(paragraphXml(`â€¢ ${content}`));
      });
      body.push(paragraphXml(""));
    });
  }

  if (Array.isArray(docSections.skills) && docSections.skills.length > 0) {
    body.push(paragraphXml("SKILLS", { bold: true }));
    body.push(paragraphXml(docSections.skills.join(", ")));
  }

  if (Array.isArray(docSections.education) && docSections.education.length > 0) {
    body.push(paragraphXml("EDUCATION", { bold: true }));
    docSections.education.forEach((item) => body.push(paragraphXml(item)));
  }

  if (Array.isArray(docSections.certifications) && docSections.certifications.length > 0) {
    body.push(paragraphXml("CERTIFICATIONS", { bold: true }));
    docSections.certifications.forEach((item) => body.push(paragraphXml(item)));
  }

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas"
 xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
 xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"
 xmlns:v="urn:schemas-microsoft-com:vml"
 xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing"
 xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
 xmlns:w10="urn:schemas-microsoft-com:office:word"
 xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
 xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"
 xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup"
 xmlns:wpi="http://schemas.microsoft.com/office/word/2010/wordprocessingInk"
 xmlns:wne="http://schemas.microsoft.com/office/word/2006/wordml"
 xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"
 mc:Ignorable="w14 wp14">
 <w:body>
  ${body.join("\n")}
  <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>
 </w:body>
</w:document>`;
}

async function extractTextFromDocx(filePath) {
  const mammoth = require("mammoth");
  const result = await mammoth.extractRawText({
    path: filePath
  });
  return result.value || "";
}

async function extractTextFromPdf(filePath) {
  const pdfParse = require("pdf-parse");
  const buffer = fs.readFileSync(filePath);
  const data = await pdfParse(buffer);
  return data.text || "";
}

async function extractTextFromDoc(filePath) {
  const mammoth = require("mammoth");
  const result = await mammoth.extractRawText({
    path: filePath
  });
  return result.value || "";
}

async function extractTextFromOdt(filePath) {
  const PizZip = require("pizzip");
  const content = fs.readFileSync(filePath);
  const zip = new PizZip(content);
  const contentXml = zip.file("content.xml")?.asText?.() || "";
  const text = contentXml
    .replace(/<text:line-break\/>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text;
}

async function buildDocxFromText(text, outputPath, name) {
  const sections = parseTextIntoSections(text);
  const docxContent = buildDocxXml(sections, name);

  const PizZip = require("pizzip");
  const zip = new PizZip();
  zip.file("[Content_Types].xml", getContentTypesXml());
  zip.file("_rels/.rels", getRelsXml());
  zip.file("word/document.xml", docxContent);
  zip.file("word/_rels/document.xml.rels", getDocumentRelsXml());
  zip.file("word/styles.xml", getStylesXml());

  const buffer = zip.generate({
    type: "nodebuffer",
    compression: "DEFLATE"
  });

  fs.writeFileSync(outputPath, buffer);
}

async function convertToDocx(filePath, ext, originalName) {
  try {
    if (ext === ".docx") {
      const content = fs.readFileSync(filePath);
      const docxPath = `${filePath}_original.docx`;
      fs.writeFileSync(docxPath, content);
      const text = await extractTextFromDocx(docxPath);
      return {
        success: true,
        docxPath,
        text,
        format: "docx"
      };
    }

    if (ext === ".pdf") {
      const text = await extractTextFromPdf(filePath);
      const docxPath = `${filePath}_converted.docx`;
      await buildDocxFromText(text, docxPath, originalName);
      return {
        success: true,
        docxPath,
        text,
        format: "pdf"
      };
    }

    if (ext === ".doc") {
      const text = await extractTextFromDoc(filePath);
      const docxPath = `${filePath}_converted.docx`;
      await buildDocxFromText(text, docxPath, originalName);
      return {
        success: true,
        docxPath,
        text,
        format: "doc"
      };
    }

    if (ext === ".txt") {
      const text = fs.readFileSync(filePath, "utf8");
      const docxPath = `${filePath}_converted.docx`;
      await buildDocxFromText(text, docxPath, originalName);
      return {
        success: true,
        docxPath,
        text,
        format: "txt"
      };
    }

    if (ext === ".odt") {
      const text = await extractTextFromOdt(filePath);
      const docxPath = `${filePath}_converted.docx`;
      await buildDocxFromText(text, docxPath, originalName);
      return {
        success: true,
        docxPath,
        text,
        format: "odt"
      };
    }

    return {
      success: false,
      error: `Unsupported format: ${ext}`
    };
  } catch (err) {
    return {
      success: false,
      error: String(err?.message || err)
    };
  }
}

async function parseResumeContent(docxPath) {
  const text = await extractTextFromDocx(docxPath);
  return parseTextIntoSections(text);
}

function extractJdKeywordsFallback(jd) {
  if (!jd) {
    return {
      requiredSkills: [],
      preferredSkills: [],
      keyResponsibilities: [],
      keywords: [],
      experienceLevel: "mid",
      domainKeywords: []
    };
  }

  const techKeywords = [
    "python", "java", "javascript",
    "typescript", "react", "node",
    "aws", "gcp", "azure", "docker",
    "kubernetes", "sql", "nosql",
    "mongodb", "postgresql", "redis",
    "microservices", "rest", "graphql",
    "machine learning", "ai", "ml",
    "distributed systems", "scala",
    "spark", "kafka", "ci/cd", "git"
  ];

  const lower = String(jd).toLowerCase();
  const found = techKeywords.filter((keyword) => lower.includes(keyword));

  return {
    requiredSkills: found.slice(0, 8),
    preferredSkills: [],
    keyResponsibilities: [],
    keywords: found,
    experienceLevel: "mid",
    domainKeywords: []
  };
}

async function extractJdKeywords(jobDescription, role, company) {
  const jd = String(jobDescription || "");
  if (!ANTHROPIC_KEY || !jd) {
    return extractJdKeywordsFallback(jd);
  }

  const systemPrompt =
    "Extract job requirements. Return JSON only. No markdown.";

  const userMessage = `
Extract key requirements from this
job description:

Company: ${company || "Unknown"}
Role: ${role || "Unknown"}

Job Description:
${jd.substring(0, 2000)}

Return JSON:
{
  "requiredSkills": ["skill1", "skill2"],
  "preferredSkills": ["skill3"],
  "keyResponsibilities": [
    "responsibility 1",
    "responsibility 2"
  ],
  "keywords": ["keyword1", "keyword2"],
  "experienceLevel": "junior/mid/senior",
  "domainKeywords": ["domain1", "domain2"]
}
  `.trim();

  try {
    const response = await callClaude(
      systemPrompt,
      userMessage,
      500
    );

    if (response) {
      const clean = String(response)
        .replace(/```json\n?/gi, "")
        .replace(/```\n?/g, "")
        .trim();
      return JSON.parse(clean);
    }
  } catch (e) {
    console.error("[JD Keywords]:", e.message);
  }

  return extractJdKeywordsFallback(jd);
}

async function rewriteSummary(originalSummary, jdKeywords, targetCompany, targetRole) {
  if (!ANTHROPIC_KEY) {
    return originalSummary;
  }

  const keywords = [
    ...(jdKeywords?.requiredSkills || []),
    ...(jdKeywords?.keywords || [])
  ].slice(0, 6).join(", ");

  const systemPrompt =
    "Rewrite the resume summary to target a specific role. Keep same length. Return only the rewritten text. No quotes, no explanation.";

  const userMessage = `
Original summary:
"${originalSummary}"

Target role: ${targetRole} at ${targetCompany}
Key requirements: ${keywords}

Rewrite to:
1. Mention relevant skills naturally
2. Target this specific role
3. Keep same professional tone
4. Same approximate length
5. No generic phrases
  `.trim();

  const result = await callClaude(
    systemPrompt,
    userMessage,
    200
  );

  return String(result || "").trim() || originalSummary;
}

async function rewriteJobBullets(bullets, jdKeywords, jobCompany, jobTitle) {
  if (!Array.isArray(bullets) || bullets.length === 0) return bullets;
  if (!ANTHROPIC_KEY) return bullets;

  const keywords = [
    ...(jdKeywords?.requiredSkills || []),
    ...(jdKeywords?.keywords || []),
    ...(jdKeywords?.domainKeywords || [])
  ].slice(0, 8).join(", ");

  const responsibilities = (jdKeywords?.keyResponsibilities || [])
    .slice(0, 3)
    .join("; ");

  const systemPrompt =
    "Rewrite resume bullet points to better match a job description. Return a JSON array of strings. Same number of bullets. Each bullet same approximate length. No markdown formatting.";

  const userMessage = `
These are bullet points from a job at
${jobCompany} (${jobTitle}):

${bullets.map((bullet, index) => `${index + 1}. ${bullet}`).join("\n")}

Target job requires:
Keywords: ${keywords}
Responsibilities: ${responsibilities}

Rewrite each bullet to:
1. Include relevant keywords naturally
2. Quantify achievements where possible
3. Use strong action verbs
4. Keep the same core facts
5. Same approximate length

Return JSON array of ${bullets.length}
strings. Example:
["rewritten bullet 1",
 "rewritten bullet 2"]
  `.trim();

  try {
    const response = await callClaude(
      systemPrompt,
      userMessage,
      600
    );

    if (response) {
      const clean = String(response)
        .replace(/```json\n?/gi, "")
        .replace(/```\n?/g, "")
        .trim();
      const rewritten = JSON.parse(clean);

      if (Array.isArray(rewritten) && rewritten.length === bullets.length) {
        return rewritten;
      }
    }
  } catch (e) {
    console.error("[Bullets] Error:", e.message);
  }

  return bullets;
}

async function rewriteResumeBullets(parsed, jdKeywords, company, role) {
  if (!parsed?.experience?.length) {
    return parsed;
  }

  const result = JSON.parse(JSON.stringify(parsed));

  if (result.summary && ANTHROPIC_KEY) {
    result.summary = await rewriteSummary(
      result.summary,
      jdKeywords,
      company,
      role
    );
  }

  for (const job of result.experience) {
    if (!job?.bullets?.length) continue;

    const rewritten = await rewriteJobBullets(
      job.bullets.map((bullet) => bullet?.original || bullet),
      jdKeywords,
      job.company,
      job.title
    );

    rewritten.forEach((text, index) => {
      if (job.bullets[index]) {
        job.bullets[index].rewritten = text;
      }
    });
  }

  return result;
}

async function reconstructDocx(originalDocxPath, parsedOriginal, parsedRewritten, outputPath) {
  const PizZip = require("pizzip");
  const Docxtemplater = require("docxtemplater");
  void Docxtemplater;

  const content = fs.readFileSync(originalDocxPath);
  const zip = new PizZip(content);
  const docFile = zip.file("word/document.xml");
  if (!docFile) {
    throw new Error("word/document.xml not found in DOCX");
  }

  let docXml = docFile.asText();

  if (parsedOriginal?.experience) {
    for (let jobIdx = 0; jobIdx < parsedOriginal.experience.length; jobIdx += 1) {
      const origJob = parsedOriginal.experience[jobIdx];
      const rewritJob = parsedRewritten?.experience?.[jobIdx];
      if (!origJob?.bullets || !rewritJob?.bullets) continue;

      for (let bulletIdx = 0; bulletIdx < origJob.bullets.length; bulletIdx += 1) {
        const origBullet = origJob.bullets[bulletIdx];
        const rewritBullet = rewritJob.bullets[bulletIdx];
        if (!origBullet || !rewritBullet) continue;

        const originalText = String(origBullet.original || "");
        const rewrittenText = String(rewritBullet.rewritten || originalText);
        if (!originalText || !rewrittenText || originalText === rewrittenText) continue;

        const escapedOrig = escapeXml(originalText);
        const escapedNew = escapeXml(rewrittenText);

        docXml = docXml.replace(
          new RegExp(escapeRegex(escapedOrig), "g"),
          escapedNew
        );
      }
    }
  }

  if (
    parsedOriginal?.summary &&
    parsedRewritten?.summary &&
    parsedOriginal.summary !== parsedRewritten.summary
  ) {
    const escapedOrig = escapeXml(parsedOriginal.summary);
    const escapedNew = escapeXml(parsedRewritten.summary);
    docXml = docXml.replace(
      new RegExp(escapeRegex(escapedOrig), "g"),
      escapedNew
    );
  }

  zip.file("word/document.xml", docXml);
  const output = zip.generate({
    type: "nodebuffer",
    compression: "DEFLATE"
  });
  fs.writeFileSync(outputPath, output);
  return outputPath;
}

function buildTextFromParsed(parsed) {
  let text = "";

  if (parsed?.name) {
    text += `${parsed.name}\n`;
  }
  if (parsed?.contact) {
    text += `${parsed.contact}\n`;
  }
  if (parsed?.summary) {
    text += `SUMMARY\n${parsed.summary}\n\n`;
  }
  if (parsed?.experience?.length) {
    text += "EXPERIENCE\n";
    parsed.experience.forEach((job) => {
      text += `${job.title || ""}\n`;
      text += `${job.company || ""}\n`;
      text += `${job.dates || ""}\n`;
      (job.bullets || []).forEach((bullet) => {
        const content = bullet?.rewritten || bullet?.original || bullet;
        text += `â€¢ ${content}\n`;
      });
      text += "\n";
    });
  }
  if (parsed?.skills?.length) {
    text += `SKILLS\n${parsed.skills.join(", ")}\n\n`;
  }
  if (parsed?.education?.length) {
    text += "EDUCATION\n";
    parsed.education.forEach((entry) => {
      text += `${entry}\n`;
    });
  }

  return text;
}

async function customizeResume(chatId, jobDescription, company, role) {
  const session = sessions.get(chatId) || {};
  if (!session.resume?.docxPath) {
    await bot.sendMessage(
      chatId,
      "\u26A0\uFE0F No resume uploaded yet.\n\n" +
      "Please upload your resume:\n" +
      "Send resume file to this chat\n" +
      "Supported: PDF, DOCX, DOC, TXT"
    );
    return null;
  }

  const resume = session.resume;

  await bot.sendMessage(
    chatId,
    `âœï¸ Customizing resume for ${company || "this role"}...`
  );

  try {
    const parsedBase = resume.parsed || await parseResumeContent(resume.docxPath);
    const jdKeywords = await extractJdKeywords(jobDescription, role, company);
    const rewritten = await rewriteResumeBullets(
      parsedBase,
      jdKeywords,
      company,
      role
    );

    const safeName = String(company || "job")
      .replace(/[^a-zA-Z0-9]/g, "_")
      .toLowerCase();

    const outputPath = buildStoredFilePath(
      SERVER_GENERATED_DIR,
      `resume_${safeName}`,
      ".docx"
    );

    const isOriginalDocx = String(resume.docxPath).includes("_original.docx");
    if (isOriginalDocx) {
      await reconstructDocx(
        resume.docxPath,
        parsedBase,
        rewritten,
        outputPath
      );
    } else {
      const rewrittenText = buildTextFromParsed(rewritten);
      await buildDocxFromText(
        rewrittenText,
        outputPath,
        resume.originalName
      );
    }

    session.lastCustomizedResume = {
      path: outputPath,
      company,
      role,
      createdAt: Date.now()
    };
    sessions.set(chatId, session);
    return outputPath;
  } catch (err) {
    console.error("[Customize] Error:", err.message);
    await bot.sendMessage(
      chatId,
      "\u26A0\uFE0F Resume customization failed.\nUsing original resume instead."
    );
    return null;
  }
}

async function sendResumeToTelegram(chatId, filePath, company, role) {
  void role;
  if (!filePath || !fs.existsSync(filePath)) {
    await bot.sendMessage(chatId, "\u26A0\uFE0F Could not generate resume file.");
    return;
  }

  try {
    const safeName = String(company || "job").replace(/[^a-zA-Z0-9]/g, "_");
    const filename = `Resume_${safeName}.docx`;

    await bot.sendDocument(
      chatId,
      fs.createReadStream(filePath),
      {},
      {
        filename,
        contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      }
    );

    await bot.sendMessage(
      chatId,
      `\u2705 Resume customized for ${company || "this role"}!\n\n` +
      `\u{1F4C4} ${filename}\n\n` +
      "What was changed:\n" +
      "â€¢ Bullet points rewritten to match job requirements\n" +
      "â€¢ Keywords from JD added\n" +
      "â€¢ Summary targeted to role\n" +
      "â€¢ Format preserved exactly\n\n" +
      "Reply YES to submit application"
    );

    setTimeout(() => {
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch {}
    }, 60000);
  } catch (err) {
    console.error("[Telegram] Send resume:", err.message);
    await bot.sendMessage(
      chatId,
      "\u26A0\uFE0F Could not send resume file.\nPlease try again."
    );
  }
}

async function parseJobQuery(text) {
  if (ANTHROPIC_KEY) {
    const systemPrompt =
      "Extract job search parameters from user text. Return JSON only.";

    const userMessage = `
Extract from: "${text}"

Return JSON:
{
  "title": "job title or role",
  "location": "city or remote",
  "minSalary": 130000,
  "remote": true or false,
  "skills": ["python", "react"],
  "company": "specific company or null",
  "experience": "senior/mid/junior or null"
}

Examples:
"Python jobs SF 130k" â†’
{
  "title": "Python developer",
  "location": "San Francisco",
  "minSalary": 130000,
  "remote": false,
  "skills": ["python"],
  "company": null,
  "experience": null
}

"Remote React senior engineer 150k+" â†’
{
  "title": "React senior engineer",
  "location": "remote",
  "minSalary": 150000,
  "remote": true,
  "skills": ["react"],
  "company": null,
  "experience": "senior"
}
    `.trim();

    const response = await callClaude(systemPrompt, userMessage, 300);
    if (response) {
      try {
        const clean = String(response)
          .replace(/```json\n?/gi, "")
          .replace(/```\n?/g, "")
          .trim();
        return JSON.parse(clean);
      } catch (e) {
        console.error("[JobSearch] Parse error:", e.message);
      }
    }
  }

  return parseJobQueryFallback(text);
}

function parseJobQueryFallback(text) {
  const raw = String(text || "");
  const lower = raw.toLowerCase();

  const salaryMatch = raw.match(/\$?(\d{2,6})\s*k?\+?/i);
  const minSalary = salaryMatch
    ? parseInt(salaryMatch[1], 10) * (salaryMatch[1].length <= 3 ? 1000 : 1)
    : null;

  const locationMatch = raw.match(/\bin\s+([A-Za-z\s,]+?)(?:\s+\$|\s+\d|\s+remote|$)/i);
  const location = String(locationMatch?.[1] || "").trim();

  const remote = /remote/i.test(raw);

  const experience =
    /senior|sr\.|lead/i.test(raw)
      ? "senior"
      : /junior|jr\.|entry/i.test(raw)
        ? "junior"
        : /mid|middle/i.test(raw)
          ? "mid"
          : null;

  const cleanedTitle = lower
    .replace(/\$[\d,k+]+/gi, " ")
    .replace(/\b\d{2,6}k?\+?\b/gi, " ")
    .replace(/\bin\s+[a-z\s,]+$/i, " ")
    .replace(/\b(remote|senior|junior|mid|jobs?|roles?|positions?|find|search|look|for|me|show)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  return {
    title: cleanedTitle || "Software Engineer",
    location: remote ? "remote" : location,
    minSalary,
    remote,
    skills: [],
    company: null,
    experience
  };
}

async function searchJobs(query) {
  console.log("[JobSearch] Query:", JSON.stringify(query));

  let jobs = [];

  try {
    const linkedinJobs = await searchLinkedIn(query);
    jobs.push(...linkedinJobs);
  } catch (e) {
    console.error("[LinkedIn] Error:", e.message);
  }

  if (jobs.length < 5) {
    try {
      const indeedJobs = await searchIndeed(query);
      jobs.push(...indeedJobs);
    } catch (e) {
      console.error("[Indeed] Error:", e.message);
    }
  }

  if (jobs.length < 3) {
    try {
      const googleJobs = await searchGoogleJobs(query);
      jobs.push(...googleJobs);
    } catch (e) {
      console.error("[Google] Error:", e.message);
    }
  }

  const seen = new Set();
  jobs = jobs.filter((job) => {
    const key = `${String(job?.title || "")}-${String(job?.company || "")}`.toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  jobs = await scoreAndRankJobs(jobs, query);
  return jobs.slice(0, 10);
}

async function searchLinkedIn(query) {
  const {
    title = "",
    location = "",
    remote = false,
    experience = null
  } = query || {};

  const params = new URLSearchParams({
    keywords: title,
    location: remote ? "Remote" : (location || ""),
    f_TPR: "r86400"
  });
  if (remote) {
    params.set("f_WT", "2");
  }
  if (experience === "senior") {
    params.set("f_E", "4,5");
  } else if (experience === "junior") {
    params.set("f_E", "1,2");
  }

  const url = `https://www.linkedin.com/jobs/search/?${params.toString()}`;

  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Accept: "text/html",
        "Accept-Language": "en-US,en;q=0.9"
      },
      signal: AbortSignal.timeout(8000)
    });

    if (!response.ok) return [];
    const html = await response.text();
    return parseLinkedInJobs(html, url);
  } catch (e) {
    console.error("[LinkedIn] Fetch:", e.message);
    return [];
  }
}

function parseLinkedInJobs(html, sourceUrl) {
  const jobs = [];
  const cardRe = /<(?:div|article)[^>]+class="[^"]*base-card[^"]*"[\s\S]*?<\/(?:div|article)>/g;
  const titleRe = /class="base-search-card__title"[^>]*>\s*([^<]+)/i;
  const companyRe = /class="base-search-card__subtitle"[^>]*>[\s\S]*?<[^>]+>\s*([^<]+)/i;
  const locationRe = /class="job-search-card__location"[^>]*>\s*([^<]+)/i;
  const urlRe = /href="(https:\/\/www\.linkedin\.com\/jobs\/view\/[^"]+)"/i;

  let match;
  while ((match = cardRe.exec(String(html || ""))) !== null) {
    const card = match[0];
    const titleMatch = titleRe.exec(card);
    const companyMatch = companyRe.exec(card);
    const locationMatch = locationRe.exec(card);
    const urlMatch = urlRe.exec(card);

    if (titleMatch?.[1]) {
      jobs.push({
        title: String(titleMatch[1]).trim(),
        company: String(companyMatch?.[1] || "Unknown").trim(),
        location: String(locationMatch?.[1] || "").trim(),
        url: urlMatch?.[1] || sourceUrl,
        source: "LinkedIn",
        salary: null,
        matchScore: 0
      });
    }
  }

  return jobs.slice(0, 10);
}

async function searchIndeed(query) {
  const {
    title = "",
    location = "",
    remote = false,
    minSalary = null
  } = query || {};

  const params = new URLSearchParams({
    q: title,
    l: remote ? "Remote" : (location || ""),
    fromage: "3",
    sort: "date"
  });

  if (minSalary) {
    params.set("q", `${title} $${Math.floor(minSalary / 1000)}k`);
  }

  const url = `https://www.indeed.com/jobs?${params.toString()}`;

  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X)",
        Accept: "text/html",
        "Accept-Language": "en-US"
      },
      signal: AbortSignal.timeout(8000)
    });

    if (!response.ok) return [];
    const html = await response.text();
    return parseIndeedJobs(html);
  } catch (e) {
    console.error("[Indeed] Fetch:", e.message);
    return [];
  }
}

function parseIndeedJobs(html) {
  const jobs = [];
  const jsonMatch = String(html || "").match(
    /window\.mosaic\.providerData\["mosaic-provider-jobcards"\]\s*=\s*(\{[\s\S]+?\});\s*\n/
  );

  if (jsonMatch?.[1]) {
    try {
      const data = JSON.parse(jsonMatch[1]);
      const results = data?.metaData?.mosaicProviderJobCardsModel?.results || [];
      results.forEach((job) => {
        if (job?.title) {
          jobs.push({
            title: job.title,
            company: job.company || "",
            location: job.formattedLocation || "",
            url: `https://www.indeed.com/viewjob?jk=${job.jobkey}`,
            source: "Indeed",
            salary: job.salarySnippet?.text || null,
            matchScore: 0
          });
        }
      });
    } catch (e) {
      console.error("[Indeed] JSON parse:", e.message);
    }
  }

  return jobs.slice(0, 10);
}

async function searchGoogleJobs(query) {
  const {
    title = "",
    location = "",
    remote = false
  } = query || {};

  const searchQuery =
    `${title} jobs ${remote ? "remote" : location} ` +
    "site:greenhouse.io OR site:lever.co OR site:myworkdayjobs.com";

  const url =
    `https://www.google.com/search?q=${encodeURIComponent(searchQuery)}&num=10`;

  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64)",
        Accept: "text/html"
      },
      signal: AbortSignal.timeout(8000)
    });

    if (!response.ok) return [];
    const html = await response.text();
    return parseGoogleResults(html);
  } catch (e) {
    console.error("[Google] Fetch:", e.message);
    return [];
  }
}

function parseGoogleResults(html) {
  const jobs = [];
  const resultRe = /<a[^>]+href="([^"]+)"[^>]*>[\s\S]*?<h3[^>]*>([\s\S]*?)<\/h3>/g;

  let match;
  while ((match = resultRe.exec(String(html || ""))) !== null) {
    const rawUrl = String(match[1] || "");
    const title = String(match[2] || "")
      .replace(/<[^>]+>/g, "")
      .replace(/&amp;/g, "&")
      .trim();

    const parsedUrlMatch = rawUrl.match(/\/url\?q=([^&]+)/);
    const decodedUrl = parsedUrlMatch?.[1]
      ? decodeURIComponent(parsedUrlMatch[1])
      : rawUrl;

    const url = decodedUrl.startsWith("http")
      ? decodedUrl
      : `https://google.com${decodedUrl}`;

    if (
      url.includes("greenhouse.io") ||
      url.includes("lever.co") ||
      url.includes("myworkdayjobs") ||
      url.includes("ashbyhq") ||
      url.includes("jobs.") ||
      url.includes("/careers/")
    ) {
      const companyMatch =
        url.match(/\/\/(?:jobs\.|boards\.)?(?:lever\.co|greenhouse\.io)\/([^\/?#]+)/i) ||
        url.match(/([a-z0-9-]+)\.myworkdayjobs\.com/i);

      jobs.push({
        title: title.replace(/\s*[-|]\s*.+$/, "").trim(),
        company: companyMatch?.[1]
          ? companyMatch[1]
            .replace(/-/g, " ")
            .replace(/\b\w/g, (c) => c.toUpperCase())
          : "",
        location: "",
        url,
        source: "Google",
        salary: null,
        matchScore: 0
      });
    }
  }

  return jobs.slice(0, 8);
}

async function scoreAndRankJobs(jobs, query, profile) {
  void profile;
  if (!jobs?.length) return [];

  const scored = jobs.map((job) => {
    let score = 50;

    const titleLower = String(job.title || "").toLowerCase();
    const queryTitle = String(query?.title || "").toLowerCase();
    const queryWords = queryTitle.split(/\s+/).filter((w) => w.length > 2);

    queryWords.forEach((word) => {
      if (titleLower.includes(word)) {
        score += 10;
      }
    });

    if (query?.remote && /remote/i.test(String(job.location || ""))) {
      score += 15;
    }
    if (
      query?.location &&
      String(job.location || "").toLowerCase().includes(String(query.location).toLowerCase())
    ) {
      score += 10;
    }

    if (job.salary && query?.minSalary) {
      const salaryMatch = String(job.salary).match(/\$?([\d,]+)\s*k?/i);
      if (salaryMatch) {
        const amt = parseInt(salaryMatch[1].replace(/,/g, ""), 10) *
          (salaryMatch[1].length <= 3 ? 1000 : 1);
        if (amt >= query.minSalary) {
          score += 15;
        }
      }
    }

    if (query?.experience && titleLower.includes(String(query.experience).toLowerCase())) {
      score += 10;
    }

    if (query?.skills?.length > 0) {
      query.skills.forEach((skill) => {
        if (titleLower.includes(String(skill).toLowerCase())) {
          score += 8;
        }
      });
    }

    if (job.source === "LinkedIn") {
      score += 5;
    }

    return {
      ...job,
      matchScore: Math.min(99, score)
    };
  });

  return scored.sort((a, b) => b.matchScore - a.matchScore);
}

function formatJobResults(jobs, query) {
  if (!jobs?.length) {
    return (
      `No jobs found for "${query?.title || "this search"}" in ${query?.location || "any location"}.\n\n` +
      "Try:\n" +
      "â€¢ Different job title\n" +
      "â€¢ Broader location\n" +
      "â€¢ Remove salary filter"
    );
  }

  const queryDesc = [
    query?.title,
    query?.location || (query?.remote ? "Remote" : ""),
    query?.minSalary ? `$${Math.floor(query.minSalary / 1000)}k+` : ""
  ].filter(Boolean).join(" â€¢ ");

  let msg = `ðŸ” ${jobs.length} jobs found:\n${queryDesc}\n\n`;

  jobs.slice(0, 8).forEach((job, i) => {
    const stars = job.matchScore >= 90 ? "â­â­" : job.matchScore >= 75 ? "â­" : "";
    msg += `${i + 1}. ${stars} ${job.company} â€” ${job.title}\n`;

    if (job.salary) {
      msg += `   ðŸ’° ${job.salary}\n`;
    }
    if (job.location) {
      msg += `   ðŸ“ ${job.location}\n`;
    }
    msg += `   ${job.source}\n\n`;
  });

  msg +=
    "Reply with numbers to apply:\n" +
    "\"1\" â€” apply to first job\n" +
    "\"1 3 5\" â€” apply to multiple\n" +
    "\"ALL\" â€” apply to all\n" +
    "\"more\" â€” see more results";

  return msg;
}

function checkSearchCooldown(chatId) {
  const last = searchCooldowns.get(chatId) || 0;
  const now = Date.now();
  const cooldown = 30 * 1000;

  if (now - last < cooldown) {
    const remaining = Math.ceil((cooldown - (now - last)) / 1000);
    return {
      allowed: false,
      remaining
    };
  }

  searchCooldowns.set(chatId, now);
  return { allowed: true };
}

async function requestJobsFromExtension(chatId) {
  const session = sessions.get(chatId) || {};
  const ws = session.ws;

  if (!isWsOpen(ws)) {
    return null;
  }

  return new Promise((resolve) => {
    const resolver = (data) => {
      clearTimeout(timeout);
      const latest = sessions.get(chatId) || {};
      if (data && typeof data === "object") {
        cacheJobsSnapshot(chatId, data);
      }
      if (latest.pendingJobsRequest === resolver) {
        latest.pendingJobsRequest = null;
        sessions.set(chatId, latest);
      }
      resolve(data);
    };

    const timeout = setTimeout(() => {
      const latest = sessions.get(chatId) || {};
      if (latest.pendingJobsRequest === resolver) {
        latest.pendingJobsRequest = null;
        sessions.set(chatId, latest);
      }
      resolve(null);
    }, 5000);

    session.pendingJobsRequest = resolver;
    sessions.set(chatId, session);

    if (!sendWs(ws, { type: "REQUEST_JOBS" })) {
      clearTimeout(timeout);
      const latest = sessions.get(chatId) || {};
      if (latest.pendingJobsRequest === resolver) {
        latest.pendingJobsRequest = null;
        sessions.set(chatId, latest);
      }
      resolve(null);
    }
  });
}

function queueProfilePatch(session, patch, fieldMetaPatch = {}) {
  if (!patch || typeof patch !== "object") return;
  const existing = session.pendingProfilePatch && typeof session.pendingProfilePatch === "object"
    ? session.pendingProfilePatch
    : {};
  const existingFieldMeta = session.pendingProfileFieldMeta && typeof session.pendingProfileFieldMeta === "object"
    ? session.pendingProfileFieldMeta
    : {};
  session.pendingProfilePatch = {
    ...existing,
    ...patch
  };
  session.pendingProfileFieldMeta = {
    ...existingFieldMeta,
    ...(fieldMetaPatch && typeof fieldMetaPatch === "object" ? fieldMetaPatch : {})
  };
}

function flushPendingProfileSync(chatId) {
  const session = sessions.get(chatId) || {};
  const ws = session.ws;
  const patch = session.pendingProfilePatch && typeof session.pendingProfilePatch === "object"
    ? session.pendingProfilePatch
    : null;
  const fieldMeta = session.pendingProfileFieldMeta && typeof session.pendingProfileFieldMeta === "object"
    ? session.pendingProfileFieldMeta
    : {};

  if (!patch || Object.keys(patch).length === 0) {
    return false;
  }

  if (!isWsOpen(ws)) {
    return false;
  }

  const sent = sendWs(ws, {
    type: "UPDATE_PROFILE_BATCH",
    fields: patch,
    fieldMeta,
    profileUpdatedAt: Number(session.profileUpdatedAt || Date.now())
  });

  if (sent) {
    delete session.pendingProfilePatch;
    delete session.pendingProfileFieldMeta;
    sessions.set(chatId, session);
  }

  return sent;
}

function queueJobStatusUpdate(session, payload) {
  if (!payload?.id || !payload?.status) return;
  const current = Array.isArray(session.pendingJobUpdates)
    ? session.pendingJobUpdates
    : [];

  session.pendingJobUpdates = [
    ...current.filter((item) => String(item?.id || "") !== String(payload.id)),
    {
      id: String(payload.id),
      status: String(payload.status),
      queuedAt: Date.now()
    }
  ];
}

function flushPendingJobSync(chatId) {
  const session = sessions.get(chatId) || {};
  const ws = session.ws;
  const pending = Array.isArray(session.pendingJobUpdates)
    ? session.pendingJobUpdates
    : [];

  if (pending.length === 0 || !isWsOpen(ws)) {
    return false;
  }

  const remaining = [];
  for (const update of pending) {
    const sent = sendWs(ws, {
      type: "UPDATE_JOB_STATUS",
      payload: {
        id: update.id,
        status: update.status
      }
    });

    if (!sent) {
      remaining.push(update);
    }
  }

  if (remaining.length > 0) {
    session.pendingJobUpdates = remaining;
  } else {
    delete session.pendingJobUpdates;
  }
  sessions.set(chatId, session);
  return true;
}

function safeJsonClone(value, fallback) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return fallback;
  }
}

function parseSyncTimestamp(value) {
  if (!value) return 0;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  const parsed = Date.parse(String(value));
  return Number.isNaN(parsed) ? 0 : parsed;
}

function normalizeFieldMetaEntry(value, fallbackSavedAt = 0, defaultSource = "server_sync") {
  const raw = value && typeof value === "object" ? value : {};
  const source = String(raw.source || defaultSource || "server_sync").trim() || "server_sync";
  const confidence = String(raw.confidence || "high").trim() || "high";
  const learnedFrom = String(raw.learnedFrom || source).trim() || source;
  const savedAt = parseSyncTimestamp(raw.savedAt) || Number(fallbackSavedAt || 0) || 0;
  return {
    source,
    confidence,
    learnedFrom,
    savedAt
  };
}

function normalizeProfileFieldMeta(fieldMeta, profile, fallbackSavedAt = 0, defaultSource = "server_sync") {
  const safeProfile = profile && typeof profile === "object" ? profile : {};
  const safeMeta = fieldMeta && typeof fieldMeta === "object" ? fieldMeta : {};
  const keys = new Set([
    ...Object.keys(safeProfile),
    ...Object.keys(safeMeta)
  ]);
  const next = {};

  for (const key of keys) {
    next[key] = normalizeFieldMetaEntry(safeMeta[key], fallbackSavedAt, defaultSource);
  }

  return next;
}

function getFieldSavedAt(meta, fallbackSavedAt = 0) {
  return parseSyncTimestamp(meta?.savedAt) || Number(fallbackSavedAt || 0) || 0;
}

function buildFieldMetaPatch(fields, fieldMeta, options = {}) {
  const safeFields = fields && typeof fields === "object" ? fields : {};
  const safeMeta = fieldMeta && typeof fieldMeta === "object" ? fieldMeta : {};
  const savedAt = Number(options.savedAt || 0) || Date.now();
  const source = String(options.source || "server_sync").trim() || "server_sync";
  const next = {};

  for (const key of Object.keys(safeFields)) {
    next[key] = normalizeFieldMetaEntry(safeMeta[key], savedAt, source);
  }

  return next;
}

function mergeProfileRecords(baseProfile, baseFieldMeta, incomingProfile, incomingFieldMeta, options = {}) {
  const safeBaseProfile = baseProfile && typeof baseProfile === "object"
    ? safeJsonClone(baseProfile, {})
    : {};
  const safeIncomingProfile = incomingProfile && typeof incomingProfile === "object"
    ? incomingProfile
    : {};
  const baseUpdatedAt = Number(options.baseUpdatedAt || 0) || 0;
  const incomingUpdatedAt = Number(options.incomingUpdatedAt || 0) || 0;
  const mergedProfile = { ...safeBaseProfile };
  const mergedFieldMeta = normalizeProfileFieldMeta(
    baseFieldMeta,
    safeBaseProfile,
    baseUpdatedAt,
    options.baseSource || "server_sync"
  );
  const normalizedIncomingMeta = buildFieldMetaPatch(
    safeIncomingProfile,
    incomingFieldMeta,
    {
      savedAt: incomingUpdatedAt,
      source: options.incomingSource || "server_sync"
    }
  );

  for (const [key, value] of Object.entries(safeIncomingProfile)) {
    const currentSavedAt = getFieldSavedAt(mergedFieldMeta[key], baseUpdatedAt);
    const nextMeta = normalizedIncomingMeta[key];
    const nextSavedAt = getFieldSavedAt(nextMeta, incomingUpdatedAt);

    if (!Object.prototype.hasOwnProperty.call(mergedProfile, key) || nextSavedAt >= currentSavedAt) {
      mergedProfile[key] = safeJsonClone(value, value);
      mergedFieldMeta[key] = nextMeta;
    }
  }

  return {
    profile: mergedProfile,
    fieldMeta: mergedFieldMeta,
    updatedAt: Math.max(
      baseUpdatedAt,
      incomingUpdatedAt,
      ...Object.values(normalizedIncomingMeta).map((meta) => getFieldSavedAt(meta, incomingUpdatedAt))
    )
  };
}

function reconcilePendingProfilePatch({
  incomingProfile,
  incomingFieldMeta,
  incomingUpdatedAt,
  pendingPatch,
  pendingFieldMeta,
  finalProfile,
  finalFieldMeta
}) {
  const safeIncomingProfile = incomingProfile && typeof incomingProfile === "object"
    ? incomingProfile
    : {};
  const safePendingPatch = pendingPatch && typeof pendingPatch === "object"
    ? pendingPatch
    : {};
  const normalizedIncomingMeta = buildFieldMetaPatch(
    safeIncomingProfile,
    incomingFieldMeta,
    {
      savedAt: Number(incomingUpdatedAt || 0) || 0,
      source: "extension"
    }
  );
  const normalizedPendingMeta = buildFieldMetaPatch(
    safePendingPatch,
    pendingFieldMeta,
    {
      savedAt: 0,
      source: "server_sync"
    }
  );
  const remainingPatch = {};
  const remainingFieldMeta = {};

  for (const [key, pendingValue] of Object.entries(safePendingPatch)) {
    const pendingMeta = normalizedPendingMeta[key];
    const pendingSavedAt = getFieldSavedAt(pendingMeta, 0);
    const incomingHasPending = Object.prototype.hasOwnProperty.call(safeIncomingProfile, key) &&
      valuesEqualForSync(safeIncomingProfile[key], pendingValue) &&
      getFieldSavedAt(normalizedIncomingMeta[key], incomingUpdatedAt) >= pendingSavedAt;

    if (incomingHasPending) {
      continue;
    }

    const finalHasPending = Object.prototype.hasOwnProperty.call(finalProfile || {}, key) &&
      valuesEqualForSync(finalProfile[key], pendingValue) &&
      getFieldSavedAt(finalFieldMeta?.[key], 0) === pendingSavedAt;

    if (finalHasPending) {
      remainingPatch[key] = pendingValue;
      remainingFieldMeta[key] = pendingMeta;
    }
  }

  return {
    patch: remainingPatch,
    fieldMeta: remainingFieldMeta
  };
}

function valuesEqualForSync(left, right) {
  if (Array.isArray(left) || Array.isArray(right)) {
    return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
  }
  if (
    left && typeof left === "object" ||
    right && typeof right === "object"
  ) {
    return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
  }
  return left === right;
}

function profileIncludesPatch(profile, patch) {
  const safeProfile = profile && typeof profile === "object" ? profile : {};
  const safePatch = patch && typeof patch === "object" ? patch : {};
  for (const [key, value] of Object.entries(safePatch)) {
    if (!valuesEqualForSync(safeProfile[key], value)) {
      return false;
    }
  }
  return true;
}

function calculateApplicationStats(jobs = []) {
  const safeJobs = Array.isArray(jobs) ? jobs : [];
  const totalFieldsFilled = safeJobs.reduce((sum, job) => {
    return sum + (Number(job?.fieldsFilledCount || 0) || 0);
  }, 0);
  const hoursSaved = Math.round(((totalFieldsFilled * 15) / 3600) * 10) / 10;
  const totalApplied = safeJobs.length;

  if (totalApplied === 0) {
    return {
      totalApplied: 0,
      thisWeek: 0,
      interviewing: 0,
      responseRate: 0,
      totalFieldsFilled: 0,
      hoursSaved: 0
    };
  }

  const now = Date.now();
  const weekMs = 7 * 24 * 60 * 60 * 1000;
  const thisWeek = safeJobs.filter((job) => now - Number(job?.appliedAt || 0) <= weekMs).length;
  const interviewing = safeJobs.filter((job) => {
    return ["interviewing", "offer"].includes(String(job?.status || ""));
  }).length;
  const responded = safeJobs.filter((job) => {
    return ["interviewing", "offer", "rejected"].includes(String(job?.status || ""));
  }).length;
  const responseRate = totalApplied > 0
    ? Math.round((responded / totalApplied) * 100)
    : 0;

  return {
    totalApplied,
    thisWeek,
    interviewing,
    responseRate,
    totalFieldsFilled,
    hoursSaved
  };
}

function normalizeJobsSnapshot(source) {
  const jobs = Array.isArray(source?.jobs)
    ? safeJsonClone(source.jobs, [])
    : [];
  const stats = source?.stats && typeof source.stats === "object"
    ? {
        ...calculateApplicationStats(jobs),
        ...safeJsonClone(source.stats, {})
      }
    : calculateApplicationStats(jobs);

  return {
    jobs,
    stats,
    syncedAt: Number(source?.syncedAt || source?.updatedAt || 0) || null
  };
}

function applyPendingJobUpdatesToSnapshot(session, snapshot) {
  const pending = Array.isArray(session?.pendingJobUpdates)
    ? session.pendingJobUpdates
    : [];
  if (pending.length === 0) {
    return snapshot;
  }

  const byId = new Map(
    pending.map((item) => [String(item?.id || ""), String(item?.status || "")])
  );

  const jobs = (snapshot.jobs || []).map((job) => {
    const pendingStatus = byId.get(String(job?.id || ""));
    if (!pendingStatus) {
      return job;
    }
    return {
      ...job,
      status: pendingStatus
    };
  });

  return {
    jobs,
    stats: calculateApplicationStats(jobs),
    syncedAt: snapshot.syncedAt
  };
}

function cacheJobsSnapshot(chatId, payload) {
  const session = sessions.get(chatId) || {};
  const snapshot = applyPendingJobUpdatesToSnapshot(session, normalizeJobsSnapshot({
    jobs: payload?.jobs,
    stats: payload?.stats,
    syncedAt: payload?.syncedAt || Date.now()
  }));

  session.jobsSnapshot = snapshot;
  session.jobsSyncedAt = snapshot.syncedAt;
  sessions.set(chatId, session);
  return snapshot;
}

function patchCachedJobStatus(chatId, id, status) {
  const session = sessions.get(chatId) || {};
  const snapshot = normalizeJobsSnapshot(session.jobsSnapshot || {});
  const nextJobs = snapshot.jobs.map((job) => {
    if (String(job?.id || "") !== String(id || "")) {
      return job;
    }
    return {
      ...job,
      status
    };
  });

  session.jobsSnapshot = {
    jobs: nextJobs,
    stats: calculateApplicationStats(nextJobs),
    syncedAt: Date.now()
  };
  session.jobsSyncedAt = session.jobsSnapshot.syncedAt;
  sessions.set(chatId, session);
  return session.jobsSnapshot;
}

async function getJobsSnapshotForDashboard(chatId, options = {}) {
  const refresh = options.refresh !== false;
  const session = sessions.get(chatId) || {};

  if (refresh && isWsOpen(session.ws)) {
    const live = await requestJobsFromExtension(chatId);
    if (live && typeof live === "object") {
      return cacheJobsSnapshot(chatId, live);
    }
  }

  return applyPendingJobUpdatesToSnapshot(
    session,
    normalizeJobsSnapshot(session.jobsSnapshot || {})
  );
}

function buildResumeStatus(resume) {
  if (!resume?.docxPath) {
    return {
      hasResume: false,
      originalName: "",
      uploadedAt: null,
      parsedSummary: "No resume uploaded yet.",
      parsed: null
    };
  }

  return {
    hasResume: true,
    originalName: String(resume.originalName || "Resume"),
    uploadedAt: Number(resume.uploadedAt || 0) || null,
    parsedSummary: parsedSummary(resume.parsed),
    parsed: safeJsonClone(resume.parsed, null)
  };
}

function buildDashboardConnections(chatId, session) {
  return {
    telegram: Boolean(chatId),
    extension: isWsOpen(session?.ws),
    gmail: Boolean(getGoogleTokens(chatId)),
    resume: Boolean(session?.resume?.docxPath)
  };
}

function getDashboardProfilePayload(chatId) {
  const session = sessions.get(chatId) || {};
  const profile = session.profile && typeof session.profile === "object"
    ? safeJsonClone(session.profile, {})
    : {};
  const fieldMeta = session.profileFieldMeta && typeof session.profileFieldMeta === "object"
    ? safeJsonClone(session.profileFieldMeta, {})
    : {};
  const strength = calculateProfileStrength(profile);
  const fullName = [profile.firstName, profile.lastName]
    .filter(Boolean)
    .join(" ")
    .trim();

  return {
    chatId: String(chatId || ""),
    name: fullName || String(profile.fullName || "").trim() || "Applicant",
    profile,
    fieldMeta,
    strength,
    resume: buildResumeStatus(session.resume),
    connections: buildDashboardConnections(chatId, session),
    sync: {
      profileUpdatedAt: Number(session.profileUpdatedAt || 0) || null,
      jobsSyncedAt: Number(session.jobsSyncedAt || 0) || null,
      extensionSeenAt: Number(session.lastExtensionSeenAt || 0) || null
    }
  };
}

async function processResumeUpload({
  chatId,
  filePath,
  originalName,
  notifyTelegram = true
}) {
  const ext = path.extname(String(originalName || "")).toLowerCase();
  console.log("[Resume] Upload:", originalName, "for:", chatId);

  try {
    const docxResult = await convertToDocx(
      filePath,
      ext,
      originalName
    );

    if (!docxResult.success) {
      return {
        ok: false,
        status: 400,
        error: docxResult.error
      };
    }

    const parsed = await parseResumeContent(docxResult.docxPath);

    if (chatId) {
      const session = sessions.get(chatId) || {};
      session.resume = {
        originalName,
        docxPath: docxResult.docxPath,
        textContent: docxResult.text,
        parsed,
        uploadedAt: Date.now()
      };
      session.resumeUpdatedAt = Date.now();
      sessions.set(chatId, session);

      if (notifyTelegram) {
        await bot.sendMessage(
          chatId,
          "\u2705 Resume uploaded!\n\n" +
          `\u{1F4C4} ${originalName}\n` +
          "Detected sections:\n" +
          `${parsedSummary(parsed)}\n\n` +
          "Your resume will be customized for each job you apply to."
        );
      }
    }

    return {
      ok: true,
      parsed,
      parsedSummary: parsedSummary(parsed),
      resume: buildResumeStatus((sessions.get(chatId) || {}).resume)
    };
  } finally {
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }
}

async function updateJobStatusInExtension(chatId, id, status, extraPayload = null) {
  const session = sessions.get(chatId) || {};
  const ws = session.ws;

  if (!isWsOpen(ws)) {
    return null;
  }

  return new Promise((resolve) => {
    const resolver = (data) => {
      clearTimeout(timeout);
      const latest = sessions.get(chatId) || {};
      if (latest.pendingStatusUpdate === resolver) {
        latest.pendingStatusUpdate = null;
        sessions.set(chatId, latest);
      }
      resolve(data);
    };

    const timeout = setTimeout(() => {
      const latest = sessions.get(chatId) || {};
      if (latest.pendingStatusUpdate === resolver) {
        latest.pendingStatusUpdate = null;
        sessions.set(chatId, latest);
      }
      resolve(null);
    }, 5000);

    session.pendingStatusUpdate = resolver;
    sessions.set(chatId, session);

    const payload = {
      id,
      status,
      ...(extraPayload && typeof extraPayload === "object" ? extraPayload : {})
    };
    if (!sendWs(ws, { type: "UPDATE_JOB_STATUS", payload })) {
      clearTimeout(timeout);
      const latest = sessions.get(chatId) || {};
      if (latest.pendingStatusUpdate === resolver) {
        latest.pendingStatusUpdate = null;
        sessions.set(chatId, latest);
      }
      resolve(null);
    }
  });
}

function formatApplicationStatus(jobs, stats) {
  if (!jobs?.length) {
    return (
      "ðŸ“Š No applications yet.\n\n" +
      "Start applying:\n" +
      "â€¢ Open a job and type \"fill\"\n" +
      "â€¢ Or: \"Find Python jobs in SF\""
    );
  }

  const safeStats = stats && typeof stats === "object" ? stats : {};
  let msg = "ðŸ“Š Application Tracker\n\n";

  msg +=
    `Total: ${Number(safeStats.totalApplied || jobs.length)} applied\n` +
    `This week: ${Number(safeStats.thisWeek || 0)}\n` +
    `Interviewing: ${Number(safeStats.interviewing || 0)}\n` +
    `Response rate: ${Number(safeStats.responseRate || 0)}%\n\n`;

  const recent = [...(jobs || [])]
    .sort((a, b) => Number(b.appliedAt || 0) - Number(a.appliedAt || 0))
    .slice(0, 5);

  msg += "ðŸ“‹ Recent:\n";

  recent.forEach((job) => {
    const statusEmoji = {
      applied: "ðŸ“¤",
      interviewing: "ðŸŽ¯",
      offer: "ðŸŽ‰",
      rejected: "âŒ",
      archived: "ðŸ“¦"
    }[job.status] || "ðŸ“¤";

    const daysAgo = Math.floor(
      (Date.now() - Number(job.appliedAt || 0)) /
      (1000 * 60 * 60 * 24)
    );

    const when = daysAgo === 0
      ? "today"
      : daysAgo === 1
        ? "yesterday"
        : `${daysAgo}d ago`;

    msg +=
      `${statusEmoji} ${job.company} â€” ${job.role}\n` +
      `   ${when} â€¢ ${job.status}\n\n`;
  });

  if (jobs.length > 5) {
    msg += `+${jobs.length - 5} more\n\n`;
  }

  msg +=
    "Update status:\n" +
    "\"Adobe interviewing\"\n" +
    "\"Stripe rejected\"\n" +
    "\"Google offer\"";

  return msg;
}

function parseStatusUpdate(text) {
  const STATUSES = {
    interviewing: "interviewing",
    interview: "interviewing",
    rejected: "rejected",
    reject: "rejected",
    offer: "offer",
    offered: "offer",
    archived: "archived",
    archive: "archived",
    applied: "applied"
  };

  const input = String(text || "").trim();
  const lower = input.toLowerCase();

  for (const [keyword, status] of Object.entries(STATUSES)) {
    if (lower.includes(keyword)) {
      const company = input
        .replace(new RegExp(keyword, "gi"), "")
        .trim();
      if (company.length > 1) {
        return { company, status };
      }
    }
  }
  return null;
}

function calculateProfileStrength(fields) {
  if (!fields || typeof fields !== "object") {
    return { score: 0, missing: [], partial: [] };
  }

  const required = [
    "firstName", "lastName", "email", "phone",
    "locationCity", "locationState",
    "currentTitle", "currentCompany",
    "education",
    "experience"
  ];

  const important = [
    "skills",
    "workAuthUS",
    "workModePreference",
    "desiredSalary",
    "relocate",
    "linkedin",
    "availableStartDate"
  ];

  function isFilled(key, value) {
    if (key === "education" || key === "experience") {
      return Array.isArray(value) && value.length >= 1;
    }
    if (key === "skills") {
      return Array.isArray(value) && value.length >= 3;
    }
    if (typeof value === "boolean") return value;
    return String(value || "").trim().length > 0;
  }

  let score = 0;
  const missing = [];
  const partial = [];

  for (const key of required) {
    const val = fields[key];
    if (isFilled(key, val)) {
      score += 8;
    } else {
      missing.push(key);
    }
  }

  for (const key of important) {
    const val = fields[key];
    if (isFilled(key, val)) {
      score += 2;
    } else {
      partial.push(key);
    }
  }

  const finalScore = missing.length === 0 && partial.length === 0
    ? 100
    : Math.min(100, score);

  return {
    score: finalScore,
    missing,
    partial
  };
}

const FIELD_ALIASES = {
  phone: "phone",
  mobile: "phone",
  email: "email",
  name: "firstName",
  firstname: "firstName",
  lastname: "lastName",
  title: "currentTitle",
  jobtitle: "currentTitle",
  company: "currentCompany",
  employer: "currentCompany",
  salary: "salaryMin",
  minsalary: "salaryMin",
  maxsalary: "salaryMax",
  notice: "noticePeriod",
  available: "availableStartDate",
  start: "availableStartDate",
  remote: "remotePreference",
  workmode: "remotePreference",
  city: "locationCity",
  location: "locationCity",
  state: "locationState",
  country: "country",
  linkedin: "linkedin",
  github: "github",
  githuburl: "githubUrl",
  portfolio: "portfolio",
  website: "website",
  auth: "workAuthorization",
  visa: "visaStatus",
  sponsorship: "sponsorshipRequired",
  clearance: "securityClearance",
  travel: "willingToTravel",
  relocate: "willingToRelocate",
  size: "preferredCompanySize",
  hear: "hearAboutUs",
  gender: "eeoGender",
  race: "eeoRace",
  ethnicity: "eeoRace",
  veteran: "veteranStatus",
  disability: "disabilityStatus",
  pronouns: "pronouns",
  summary: "summary",
  experience: "yearsExperience",
  years: "yearsExperience"
};

const SETUP_QUESTIONS = [
  {
    id: "phone",
    ask:
      "ðŸ“± Phone number:\n" +
      "Example: (209) 555-1234\n" +
      "Used for application forms:",
    key: "phone",
    skip: (p = {}) => Boolean(p.phone)
  },
  {
    id: "linkedin",
    ask:
      "ðŸ’¼ LinkedIn profile URL:\n" +
      "Example: linkedin.com/in/yourname\n" +
      '(or "skip"):',
    key: "linkedin",
    skip: (p = {}) => Boolean(p.linkedin)
  },
  {
    id: "github",
    ask:
      "ðŸ’» GitHub profile URL:\n" +
      "Example: github.com/yourname\n" +
      '(or "skip"):',
    key: "github",
    skip: (p = {}) => Boolean(p.github || p.githubUrl)
  },
  {
    id: "portfolio",
    ask:
      "ðŸŒ Portfolio or website URL:\n" +
      '(or "skip"):',
    key: "portfolio",
    skip: (p = {}) => Boolean(p.portfolio || p.portfolioUrl || p.website)
  },
  {
    id: "noticePeriod",
    ask:
      "ðŸ“… Notice period:\n\n" +
      "1. Immediately available\n" +
      "2. 2 weeks\n" +
      "3. 1 month\n" +
      "4. 3 months\n\n" +
      "Reply with number or text:",
    options: {
      "1": "Immediately",
      "2": "2 weeks",
      "3": "1 month",
      "4": "3 months"
    },
    key: "noticePeriod",
    skip: (p = {}) => Boolean(p.noticePeriod)
  },
  {
    id: "languages",
    ask:
      "ðŸŒ Languages (comma-separated):\n" +
      "Example: English Native, Spanish Fluent\n" +
      '(or "skip"):',
    key: "languages",
    parser: (value) => String(value || "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => {
        const parts = item.split(/\s+/);
        if (parts.length >= 2) {
          const proficiency = parts.pop();
          return { language: parts.join(" "), proficiency };
        }
        return { language: item, proficiency: "Fluent" };
      }),
    skip: (p = {}) => Array.isArray(p.languages) && p.languages.length > 0
  },
  {
    id: "certifications",
    ask:
      "ðŸ“œ Certifications (comma-separated):\n" +
      "Example: AWS Solutions Architect, CKA\n" +
      '(or "skip"):',
    key: "certifications",
    parser: (value) => String(value || "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
      .map((name) => ({ name })),
    skip: (p = {}) => Array.isArray(p.certifications) && p.certifications.length > 0
  },
  {
    id: "securityClearance",
    ask:
      "ðŸ”’ Security clearance:\n\n" +
      "1. None\n" +
      "2. Secret\n" +
      "3. Top Secret\n" +
      "4. Other\n\n" +
      "Reply with number:",
    options: {
      "1": "None",
      "2": "Secret",
      "3": "Top Secret",
      "4": "Other"
    },
    key: "securityClearance",
    skip: (p = {}) => Boolean(p.securityClearance)
  },
  {
    id: "driversLicense",
    ask:
      "ðŸš— Driver's license status:\n\n" +
      "1. Yes\n" +
      "2. No\n" +
      "3. International\n\n" +
      "Reply with number:",
    options: {
      "1": "Yes",
      "2": "No",
      "3": "International"
    },
    key: "driversLicense",
    skip: (p = {}) => Boolean(p.driversLicense)
  },
  {
    id: "willingToTravel",
    ask:
      "âœˆï¸ Willing to travel for work?\n\n" +
      "1. Never\n" +
      "2. Up to 25%\n" +
      "3. Up to 50%\n" +
      "4. Any amount\n\n" +
      "Reply with number:",
    options: {
      "1": "Never",
      "2": "<25%",
      "3": "<50%",
      "4": "Any"
    },
    key: "willingToTravel",
    skip: (p = {}) => Boolean(p.willingToTravel)
  },
  {
    id: "preferredCompanySize",
    ask:
      "ðŸ— Preferred company size:\n\n" +
      "1. Startup (1-50)\n" +
      "2. Mid-size (50-500)\n" +
      "3. Large (500-5000)\n" +
      "4. Enterprise (5000+)\n" +
      "5. No preference\n\n" +
      "Reply with number:",
    options: {
      "1": "Startup",
      "2": "Mid-size",
      "3": "Large",
      "4": "Enterprise",
      "5": "Any"
    },
    key: "preferredCompanySize",
    skip: (p = {}) => Boolean(p.preferredCompanySize)
  },
  {
    id: "hearAboutUs",
    ask:
      "ðŸ“£ Default answer for\n" +
      '"How did you hear about us?"\n\n' +
      "1. LinkedIn\n" +
      "2. Indeed\n" +
      "3. Company website\n" +
      "4. Referral\n" +
      "5. Job board\n\n" +
      "Reply with number:",
    options: {
      "1": "LinkedIn",
      "2": "Indeed",
      "3": "Company website",
      "4": "Referral",
      "5": "Job board"
    },
    key: "hearAboutUs",
    skip: (p = {}) => Boolean(p.hearAboutUs)
  }
];

async function updateProfileField(chatId, key, value) {
  const fieldKey = String(key || "").trim();
  if (!fieldKey) return false;

  const session = sessions.get(chatId) || {};
  const savedAt = Date.now();
  const fieldMetaPatch = buildFieldMetaPatch(
    { [fieldKey]: value },
    null,
    {
      savedAt,
      source: "telegram"
    }
  );
  const merged = mergeProfileRecords(
    session.profile,
    session.profileFieldMeta,
    { [fieldKey]: value },
    fieldMetaPatch,
    {
      baseUpdatedAt: Number(session.profileUpdatedAt || 0),
      incomingUpdatedAt: savedAt,
      baseSource: "server_sync",
      incomingSource: "telegram"
    }
  );
  session.profile = merged.profile;
  session.profileFieldMeta = merged.fieldMeta;
  session.profileUpdatedAt = Math.max(Number(session.profileUpdatedAt || 0), merged.updatedAt, savedAt);
  queueProfilePatch(session, {
    [fieldKey]: value
  }, fieldMetaPatch);
  sessions.set(chatId, session);
  flushPendingProfileSync(chatId);

  return true;
}

async function updateProfileBatch(chatId, fields, options = {}) {
  const patch = fields && typeof fields === "object" ? fields : {};
  const entries = Object.entries(patch);
  if (entries.length === 0) return false;

  const session = sessions.get(chatId) || {};
  const savedAt = Date.now();
  const fieldMetaPatch = buildFieldMetaPatch(
    patch,
    options.fieldMeta,
    {
      savedAt,
      source: String(options.source || "telegram").trim() || "telegram"
    }
  );
  const merged = mergeProfileRecords(
    session.profile,
    session.profileFieldMeta,
    patch,
    fieldMetaPatch,
    {
      baseUpdatedAt: Number(session.profileUpdatedAt || 0),
      incomingUpdatedAt: savedAt,
      baseSource: "server_sync",
      incomingSource: String(options.source || "telegram").trim() || "telegram"
    }
  );
  session.profile = merged.profile;
  session.profileFieldMeta = merged.fieldMeta;
  session.profileUpdatedAt = Math.max(Number(session.profileUpdatedAt || 0), merged.updatedAt, savedAt);
  queueProfilePatch(session, patch, fieldMetaPatch);
  sessions.set(chatId, session);
  flushPendingProfileSync(chatId);

  return true;
}

function cloneForUndo(value) {
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (item && typeof item === "object") {
        try {
          return JSON.parse(JSON.stringify(item));
        } catch {
          return { ...item };
        }
      }
      return item;
    });
  }

  if (value && typeof value === "object") {
    try {
      return JSON.parse(JSON.stringify(value));
    } catch {
      return { ...value };
    }
  }

  return value;
}

function validateEditValue(key, value) {
  if (!value || !String(value).trim()) {
    return {
      ok: false,
      msg: "Value cannot be empty."
    };
  }

  const v = String(value).trim();

  if (key === "email") {
    const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
    if (!ok) {
      return {
        ok: false,
        msg: "Invalid email.\nTry: name@example.com"
      };
    }
  }

  if (key === "phone") {
    const digits = v.replace(/[^0-9]/g, "");
    if (digits.length < 7 || digits.length > 15) {
      return {
        ok: false,
        msg: "Invalid phone number.\nEnter 7-15 digits."
      };
    }
  }

  if (["linkedin", "github", "githubUrl", "portfolio", "website"].includes(key)) {
    const hasUrl = v.includes(".") && v.length > 5;
    if (!hasUrl) {
      return {
        ok: false,
        msg: "Invalid URL.\nExample: linkedin.com/in/name"
      };
    }
  }

  if (["salaryMin", "salaryMax", "desiredSalary"].includes(key)) {
    if (/competitive|negotiable|open/i.test(v)) {
      return {
        ok: true,
        normalized: v
      };
    }

    const cleaned = v.replace(/[$,\s]/g, "").toLowerCase();
    const num = cleaned.endsWith("k")
      ? parseFloat(cleaned) * 1000
      : parseFloat(cleaned);

    if (isNaN(num) || num <= 0) {
      return {
        ok: false,
        msg: "Invalid salary.\nTry: 150000 or 150k"
      };
    }

    return {
      ok: true,
      normalized: String(Math.round(num))
    };
  }

  if (key === "yearsExperience") {
    const n = parseInt(v, 10);
    if (isNaN(n) || n < 0 || n > 50) {
      return {
        ok: false,
        msg: "Enter years as a number.\nExample: 5"
      };
    }
  }

  return { ok: true };
}

async function handleRemoveArrayItem(chatId, type, target) {
  const session = sessions.get(chatId) || {};
  const profile = session.profile || {};

  const arrayKey = type === "language"
    ? "languages"
    : (type === "cert" || type === "certification")
      ? "certifications"
      : type === "reference"
        ? "references"
        : null;

  if (!arrayKey) {
    await bot.sendMessage(chatId, `Unknown type: ${type}`);
    return;
  }

  const arr = Array.isArray(profile[arrayKey]) ? [...profile[arrayKey]] : [];
  if (!arr.length) {
    await bot.sendMessage(chatId, `No ${arrayKey} saved yet.`);
    return;
  }

  let removed = null;
  let newArr = null;

  const idx = parseInt(target, 10);
  if (!isNaN(idx) && idx >= 1 && idx <= arr.length) {
    removed = arr[idx - 1];
    newArr = arr.filter((_, i) => i !== idx - 1);
  } else {
    const targetLower = String(target || "").toLowerCase();
    const matchIdx = arr.findIndex((item) => {
      const itemName = String(
        item?.language || item?.name || item?.title || ""
      ).toLowerCase();
      return itemName.includes(targetLower);
    });

    if (matchIdx === -1) {
      const listCommand = arrayKey === "certifications" ? "/certs" : `/${arrayKey}`;
      await bot.sendMessage(
        chatId,
        `Could not find "${target}" in your ${arrayKey}.\n\n` +
        "Use number or exact name.\n" +
        `Type ${listCommand} to see list.`
      );
      return;
    }

    removed = arr[matchIdx];
    newArr = arr.filter((_, i) => i !== matchIdx);
  }

  session.lastEdit = {
    key: arrayKey,
    previousValue: cloneForUndo(arr),
    newValue: cloneForUndo(newArr),
    timestamp: Date.now()
  };
  sessions.set(chatId, session);

  await updateProfileField(chatId, arrayKey, newArr);

  const removedName = removed?.language || removed?.name || removed?.title || "item";
  await bot.sendMessage(
    chatId,
    `✅ Removed: ${removedName}\n\n` +
    `${newArr.length} ${arrayKey} remaining.\n\n` +
    "Mistake? Type \"undo\" to restore."
  );
}

async function addCertification(chatId, cert) {
  const session = sessions.get(chatId) || {};
  const profile = session.profile || {};
  const certs = Array.isArray(profile.certifications)
    ? [...profile.certifications]
    : [];

  certs.push(cert);
  await updateProfileField(chatId, "certifications", certs);
}

async function runSetupStep(chatId) {
  const session = sessions.get(chatId) || {};
  const wizard = session.setupWizard;
  if (!wizard?.active) return;

  const profile = session.profile || {};
  let stepIdx = Number(wizard.step || 0);

  while (stepIdx < SETUP_QUESTIONS.length) {
    const q = SETUP_QUESTIONS[stepIdx];
    if (q.skip(profile)) {
      stepIdx += 1;
      continue;
    }
    break;
  }

  if (stepIdx >= SETUP_QUESTIONS.length) {
    await finishSetup(chatId);
    return;
  }

  const q = SETUP_QUESTIONS[stepIdx];
  wizard.step = stepIdx;
  wizard.currentKey = q.key;
  wizard.currentOptions = q.options || null;
  wizard.currentParser = q.parser || null;
  sessions.set(chatId, session);

  const remaining = SETUP_QUESTIONS
    .slice(stepIdx)
    .filter((item) => !item.skip(profile))
    .length;

  await bot.sendMessage(chatId, `(${remaining} remaining)\n\n${q.ask}`);
}

async function finishSetup(chatId) {
  const session = sessions.get(chatId) || {};
  const wizard = session.setupWizard;
  const updates = wizard?.updates && typeof wizard.updates === "object"
    ? wizard.updates
    : {};

  if (Object.keys(updates).length > 0) {
    await updateProfileBatch(chatId, updates);
  }

  session.setupWizard = null;
  sessions.set(chatId, session);

  await bot.sendMessage(
    chatId,
    "âœ… Setup complete!\n\n" +
    "Profile updated.\n" +
    "Synced to your extension.\n\n" +
    "/profile - view full profile\n" +
    "/addlanguage - add languages\n" +
    "/addcert - add certifications"
  );
}

async function sendGmail(chatId, to, subject, body) {
  const auth = await getAuthenticatedClient(chatId);
  if (!auth) {
    throw new Error("Gmail not connected. Use /connect first.");
  }

  const gmail = google.gmail({
    version: "v1",
    auth
  });

  const session = sessions.get(chatId) || {};
  const fromEmail = String(session.gmailEmail || "").trim();

  const emailLines = [
    `From: ${fromEmail || "me"}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    "Content-Type: text/plain; charset=utf-8",
    "",
    body
  ];
  const emailString = emailLines.join("\r\n");
  const encodedEmail = Buffer.from(emailString).toString("base64url");

  const result = await gmail.users.messages.send({
    userId: "me",
    requestBody: {
      raw: encodedEmail
    }
  });

  console.log("[Gmail] Sent:", subject, "to:", to);
  return result.data;
}

async function generateFollowUpEmail(application, profile, attempt = 1) {
  const profileObj = profile && typeof profile === "object" ? profile : {};
  const appObj = application && typeof application === "object" ? application : {};

  const name = [profileObj.firstName, profileObj.lastName]
    .filter(Boolean)
    .join(" ") || "Applicant";
  const phone = String(profileObj.phone || "").trim();
  const email = String(profileObj.email || "").trim();
  const linkedin = String(profileObj.linkedin || "").trim();

  const appliedDate = appObj.appliedAt
    ? new Date(Number(appObj.appliedAt)).toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric"
    })
    : "recently";

  const company = String(appObj.company || "the company");
  const role = String(appObj.role || "the position");
  const signature = [
    "Best regards,",
    name,
    phone,
    email,
    linkedin
  ].filter(Boolean).join("\n");

  if (!ANTHROPIC_KEY) {
    return {
      subject: `Following up â€” ${role} at ${company}`,
      body:
        "Hi Hiring Team,\n\n" +
        `I wanted to follow up on my application for the ${role} position at ${company}, submitted on ${appliedDate}.\n\n` +
        "I remain very interested in this opportunity and would love to discuss how I can contribute to your team.\n\n" +
        "Please let me know if you need any additional information.\n\n" +
        signature
    };
  }

  const systemPrompt =
    "Write professional follow-up emails for job applications. Return JSON with subject and body. No markdown. Professional tone.";

  const attemptContext = attempt === 1
    ? "first follow-up after no response"
    : `second follow-up, ${attempt - 1} previous follow-up was sent`;

  const userMessage = `
Write a ${attemptContext} email for:

Applicant: ${name}
Applied for: ${role} at ${company}
Applied on: ${appliedDate}
Signature: ${signature}

Rules:
1. Subject: clear and professional
2. Opening: not "I hope this finds you well"
3. Body: 3 short paragraphs max
4. Show genuine interest in THIS company
5. Do not beg or seem desperate
6. End with clear call to action
7. Signature: exactly as provided

Return JSON:
{
  "subject": "email subject line",
  "body": "full email body text"
}
  `.trim();

  try {
    const response = await callClaude(systemPrompt, userMessage, 400);
    if (response) {
      const clean = String(response)
        .replace(/```json\n?/gi, "")
        .replace(/```\n?/g, "")
        .trim();
      return JSON.parse(clean);
    }
  } catch (e) {
    console.error("[FollowUp] Generate error:", e.message);
  }

  return {
    subject: `Following up â€” ${role} at ${company}`,
    body:
      "Hi Hiring Team,\n\n" +
      `I wanted to follow up on my application for ${role} at ${company} submitted ${appliedDate}.\n\n` +
      "I remain very excited about this opportunity. Please let me know if you need anything from me.\n\n" +
      signature
  };
}

async function updateJobStatusFromServer(chatId, jobId, status, extraPayload = null) {
  const session = sessions.get(chatId) || {};
  if (!isWsOpen(session.ws)) return null;
  return updateJobStatusInExtension(chatId, jobId, status, extraPayload);
}

async function autoSendFollowUp(chatId, job, profile, attempt) {
  try {
    const email = await generateFollowUpEmail(job, profile, attempt);
    await sendGmail(
      chatId,
      String(job.hiringEmail || "").trim(),
      String(email.subject || "").trim(),
      String(email.body || "").trim()
    );

    await updateJobStatusFromServer(
      chatId,
      job.id,
      "applied",
      {
        followedUp: true,
        followUpCount: attempt,
        lastFollowUp: Date.now()
      }
    );

    await bot.sendMessage(
      chatId,
      "âœ… Follow-up sent!\n\n" +
      `ðŸ“§ To: ${job.hiringEmail}\n` +
      `ðŸ“‹ ${job.company} â€” ${job.role}\n` +
      `Subject: ${email.subject}\n\n` +
      "Watching for reply..."
    );
  } catch (err) {
    console.error("[FollowUp] Send error:", err.message);
    await bot.sendMessage(
      chatId,
      `âš ï¸ Could not send follow-up: ${err.message}`
    );
  }
}

async function runFollowUpScheduler(chatId) {
  const session = sessions.get(chatId) || {};
  if (!isWsOpen(session.ws)) return;

  const data = await requestJobsFromExtension(chatId);
  if (!data?.jobs?.length) return;

  const now = Date.now();
  const sevenDays = 7 * 24 * 60 * 60 * 1000;
  const fourteenDays = 14 * 24 * 60 * 60 * 1000;
  const profile = session.profile || {};
  const gmailConnected = isGoogleConnected(chatId);

  for (const job of data.jobs) {
    if (String(job?.status || "") !== "applied") continue;
    const appliedAt = Number(job?.appliedAt || 0);
    if (!appliedAt) continue;

    const daysSinceMs = now - appliedAt;
    const followedUp = Boolean(job?.followedUp);
    const followUpCount = Number(job?.followUpCount || 0);

    if (daysSinceMs >= sevenDays && !followedUp) {
      if (gmailConnected && job?.hiringEmail) {
        await autoSendFollowUp(chatId, job, profile, 1);
      } else {
        await bot.sendMessage(
          chatId,
          "â° Follow-up needed!\n\n" +
          `ðŸ“‹ ${job.company} â€” ${job.role}\n` +
          `Applied ${Math.floor(daysSinceMs / 86400000)} days ago\n\n` +
          (gmailConnected
            ? "Send follow-up email now?"
            : "Gmail not connected.\nUse /connect to enable\nauto follow-ups.\n\nManual follow-up text:") +
          "\n\nReply:\n" +
          `"followup ${job.company}" to send now\n` +
          `"skip ${job.company}" to skip`
        );
      }
      continue;
    }

    if (daysSinceMs >= fourteenDays && followedUp && followUpCount < 2) {
      await bot.sendMessage(
        chatId,
        `â° ${job.company} still no reply\n` +
        `${Math.floor(daysSinceMs / 86400000)} days since applying.\n\n` +
        "Send final follow-up or close?\n" +
        `"followup ${job.company}" â€” send\n` +
        `"close ${job.company}" â€” mark closed`
      );
    }
  }
}

function getEmailHeader(msg, name) {
  const headers = msg?.data?.payload?.headers || [];
  return headers.find((h) =>
    String(h?.name || "").toLowerCase() === String(name || "").toLowerCase()
  )?.value || "";
}

async function classifyEmailReply(from, subject, chatId, jobs) {
  const fromLower = String(from || "").toLowerCase();
  const subjectLower = String(subject || "").toLowerCase();

  let matchedJob = null;
  for (const job of Array.isArray(jobs) ? jobs : []) {
    const companyLower = String(job?.company || "").toLowerCase();
    if (!companyLower) continue;
    if (fromLower.includes(companyLower) || subjectLower.includes(companyLower)) {
      matchedJob = job;
      break;
    }
  }

  const raw = `${from}\n${subject}`;
  const isInterview = /interview|schedule|availability|call|meet|zoom|teams|google meet/i.test(raw);
  const isRejection = /unfortunately|regret|not moving|other candidates|not selected|position has been filled/i.test(raw);
  const isOffer = /offer|congratulations|pleased to|extend an offer|we would like to/i.test(raw);

  if (!matchedJob && !isInterview && !isRejection && !isOffer) {
    return {
      isJobRelated: false,
      requiresAction: false
    };
  }

  if (ANTHROPIC_KEY) {
    const systemPrompt = "Classify job application email. Return JSON only.";
    const userMessage = `
From: ${from}
Subject: ${subject}
Matched company: ${matchedJob?.company || "unknown"}

Classify:
{
  "type": "interview_invite|rejection|offer|info_request|confirmation|other",
  "isJobRelated": true/false,
  "requiresAction": true/false,
  "sentiment": "positive|negative|neutral",
  "suggestedAction": "schedule|reply|celebrate|close|none",
  "urgency": "high|medium|low"
}
    `.trim();

    try {
      const response = await callClaude(systemPrompt, userMessage, 200);
      if (response) {
        const clean = String(response)
          .replace(/```json\n?/gi, "")
          .replace(/```\n?/g, "")
          .trim();
        const classified = JSON.parse(clean);
        classified.matchedJob = matchedJob;
        return classified;
      }
    } catch (e) {
      console.error("[Classify] Error:", e.message);
    }
  }

  return {
    type: isInterview ? "interview_invite" : isRejection ? "rejection" : isOffer ? "offer" : "other",
    isJobRelated: Boolean(matchedJob),
    requiresAction: isInterview || isOffer,
    sentiment: isRejection ? "negative" : isOffer ? "positive" : "neutral",
    suggestedAction: isInterview ? "schedule" : isOffer ? "celebrate" : "none",
    urgency: isInterview ? "high" : "low",
    matchedJob
  };
}

async function notifyAboutReply(chatId, classified, from, subject) {
  const job = classified?.matchedJob;
  const companyFromEmail = String(from || "")
    .split("@")[1]
    ?.split(".")[0] || "Company";
  const company = String(job?.company || companyFromEmail || "Company");

  let msg = "";
  switch (classified?.type) {
    case "interview_invite":
      msg =
        "ðŸŽ¯ Interview invite!\n\n" +
        `From: ${from}\n` +
        `Subject: ${subject}\n` +
        `Company: ${company}\n\n` +
        "Reply:\n" +
        `"schedule ${company}" â€” share availability\n` +
        `"prep ${company}" â€” interview prep`;
      if (job?.id) {
        await updateJobStatusFromServer(chatId, job.id, "interviewing");
      }
      break;
    case "rejection":
      msg =
        "âŒ Application update\n\n" +
        `${company} has moved forward\n` +
        "with other candidates.\n\n" +
        `Subject: ${subject}\n\n` +
        "Marking as rejected.\n" +
        "Keep going! ðŸ’ª";
      if (job?.id) {
        await updateJobStatusFromServer(chatId, job.id, "rejected");
      }
      break;
    case "offer":
      msg =
        "ðŸŽ‰ OFFER RECEIVED!\n\n" +
        `${company} sent you an offer!\n` +
        `Subject: ${subject}\n\n` +
        "Reply:\n" +
        `"salary ${company}" â€” negotiation help\n` +
        `"accept ${company}" â€” draft acceptance`;
      if (job?.id) {
        await updateJobStatusFromServer(chatId, job.id, "offer");
      }
      break;
    default:
      msg =
        `ðŸ“¬ Reply from ${company}\n` +
        `Subject: ${subject}\n\n` +
        "Check your inbox for details.";
      break;
  }

  await bot.sendMessage(chatId, msg);
  if (classified?.type === "interview_invite") {
    setTimeout(async () => {
      await bot.sendMessage(
        chatId,
        "ðŸ’¡ Send thank you email after your interview?\n\n" +
        `Type "thank ${company}" when interview is done.`
      );
    }, 2000);
  }
}

async function checkInboxForReplies(chatId) {
  if (!isGoogleConnected(chatId)) return;
  const auth = await getAuthenticatedClient(chatId);
  if (!auth) return;

  try {
    const gmail = google.gmail({
      version: "v1",
      auth
    });
    const since = Math.floor((Date.now() - 86400000) / 1000);
    const response = await gmail.users.messages.list({
      userId: "me",
      q: `is:unread in:inbox after:${since}`,
      maxResults: 20
    });

    const messages = response?.data?.messages || [];
    if (!messages.length) return;

    const data = await requestJobsFromExtension(chatId);
    const jobs = Array.isArray(data?.jobs) ? data.jobs : [];

    for (const msgRef of messages) {
      try {
        const message = await gmail.users.messages.get({
          userId: "me",
          id: msgRef.id,
          format: "metadata",
          metadataHeaders: ["From", "Subject", "To"]
        });

        const from = getEmailHeader(message, "From");
        const subject = getEmailHeader(message, "Subject");
        const classified = await classifyEmailReply(from, subject, chatId, jobs);

        if (classified?.isJobRelated && classified?.requiresAction) {
          await gmail.users.messages.modify({
            userId: "me",
            id: msgRef.id,
            requestBody: {
              removeLabelIds: ["UNREAD"]
            }
          });
          await notifyAboutReply(chatId, classified, from, subject);
        }
      } catch (msgErr) {
        console.error("[Inbox] Message error:", msgErr.message);
      }
    }
  } catch (err) {
    console.error("[Inbox] Check error:", err.message);
  }
}

function findFreeSlots(busyTimes, start, end) {
  const slots = [];
  const current = new Date(start);
  current.setMinutes(0, 0, 0);
  if (current.getHours() >= 18) {
    current.setDate(current.getDate() + 1);
    current.setHours(9);
  } else if (current.getHours() < 9) {
    current.setHours(9);
  }

  while (current < end && slots.length < 6) {
    const day = current.getDay();
    if (day === 0 || day === 6) {
      current.setDate(current.getDate() + 1);
      current.setHours(9, 0, 0, 0);
      continue;
    }

    const hour = current.getHours();
    if (hour >= 18) {
      current.setDate(current.getDate() + 1);
      current.setHours(9, 0, 0, 0);
      continue;
    }

    const slotEnd = new Date(current.getTime() + 60 * 60 * 1000);
    const isBusy = (Array.isArray(busyTimes) ? busyTimes : []).some((busy) => {
      const bStart = new Date(busy.start);
      const bEnd = new Date(busy.end);
      return current < bEnd && slotEnd > bStart;
    });

    if (!isBusy) {
      slots.push({
        start: new Date(current),
        end: slotEnd,
        label:
          current.toLocaleDateString("en-US", {
            weekday: "short",
            month: "short",
            day: "numeric"
          }) +
          " " +
          current.toLocaleTimeString("en-US", {
            hour: "numeric",
            minute: "2-digit",
            hour12: true
          })
      });
    }

    current.setTime(current.getTime() + 2 * 60 * 60 * 1000);
  }

  return slots;
}

async function getAvailableSlots(chatId, daysAhead = 7) {
  const auth = await getAuthenticatedClient(chatId);
  if (!auth) return null;

  const calendar = google.calendar({
    version: "v3",
    auth
  });

  const now = new Date();
  const end = new Date(now.getTime() + Number(daysAhead || 7) * 24 * 60 * 60 * 1000);
  try {
    const freeBusy = await calendar.freebusy.query({
      requestBody: {
        timeMin: now.toISOString(),
        timeMax: end.toISOString(),
        items: [{ id: "primary" }]
      }
    });
    const busyTimes = freeBusy?.data?.calendars?.primary?.busy || [];
    return findFreeSlots(busyTimes, now, end);
  } catch (err) {
    console.error("[Calendar] FreeBusy error:", err.message);
    return null;
  }
}

async function createCalendarEvent(chatId, eventDetails) {
  const auth = await getAuthenticatedClient(chatId);
  if (!auth) return null;

  const calendar = google.calendar({
    version: "v3",
    auth
  });

  const {
    company,
    role,
    startTime,
    endTime,
    description = ""
  } = eventDetails || {};

  try {
    const event = await calendar.events.insert({
      calendarId: "primary",
      requestBody: {
        summary: `Interview: ${company} â€” ${role}`,
        description:
          "FormPilot Interview\n" +
          `Company: ${company}\n` +
          `Role: ${role}\n` +
          description,
        start: {
          dateTime: new Date(startTime).toISOString(),
          timeZone: "America/Los_Angeles"
        },
        end: {
          dateTime: new Date(endTime || (Number(startTime) + 3600000)).toISOString(),
          timeZone: "America/Los_Angeles"
        },
        reminders: {
          useDefault: false,
          overrides: [
            { method: "email", minutes: 24 * 60 },
            { method: "popup", minutes: 60 }
          ]
        }
      }
    });
    return event.data;
  } catch (err) {
    console.error("[Calendar] Create event:", err.message);
    return null;
  }
}

async function checkFollowUps(chatId) {
  const session = sessions.get(chatId) || {};
  if (!isWsOpen(session.ws)) return;

  const data = await requestJobsFromExtension(chatId);
  if (!data?.jobs?.length) return;

  const now = Date.now();
  const sevenDays = 7 * 24 * 60 * 60 * 1000;

  const needFollowUp = data.jobs
    .filter((job) =>
      String(job?.status || "") === "applied" &&
      (now - Number(job?.appliedAt || 0)) >= sevenDays
    )
    .sort((a, b) => Number(a.appliedAt || 0) - Number(b.appliedAt || 0))
    .slice(0, 3);

  if (needFollowUp.length === 0) return;

  let msg =
    "â° Follow-up reminder!\n\n" +
    "These applications have no response after 7+ days:\n\n";

  needFollowUp.forEach((job) => {
    const days = Math.floor(
      (now - Number(job.appliedAt || 0)) /
      (1000 * 60 * 60 * 24)
    );
    msg +=
      `â€¢ ${job.company} â€” ${job.role}\n` +
      `  Applied ${days} days ago\n\n`;
  });

  msg +=
    "Reply:\n" +
    "\"followup Adobe\" to mark followed\n" +
    "\"reject Adobe\" if no longer interested";

  await bot.sendMessage(chatId, msg);
}

async function sendWeeklyDigest(chatId) {
  const session = sessions.get(chatId) || {};
  if (!isWsOpen(session.ws)) return;

  const data = await requestJobsFromExtension(chatId);
  if (!data?.stats) return;

  const stats = data.stats || {};
  const jobs = Array.isArray(data.jobs) ? data.jobs : [];

  const offers = jobs.filter((job) => job.status === "offer").length;
  const interviews = jobs.filter((job) => job.status === "interviewing").length;

  let msg = "ðŸ“Š Weekly Job Search Summary\n\n";

  msg +=
    `Applied this week: ${Number(stats.thisWeek || 0)}\n` +
    `Total applications: ${Number(stats.totalApplied || jobs.length)}\n` +
    `Interviews: ${interviews}\n` +
    `Offers: ${offers}\n` +
    `Response rate: ${Number(stats.responseRate || 0)}%\n\n`;

  if (Number(stats.hoursSaved || 0) > 0) {
    msg += `â± Time saved: ${stats.hoursSaved} hours\n\n`;
  }

  if (interviews > 0) {
    msg += `ðŸŽ¯ You have ${interviews} active interview${interviews > 1 ? "s" : ""}!\n`;
  }

  if (Number(stats.thisWeek || 0) === 0) {
    msg +=
      "ðŸ’¡ Tip: Apply to 5 jobs this week to increase your chances.\n" +
      "Type \"find [role] in [city]\"";
  } else if (Number(stats.thisWeek || 0) < 5) {
    msg += "ðŸ’¡ Great start! Try to hit 5 applications this week.";
  } else {
    msg += "ðŸ”¥ Great week! Keep going!";
  }

  await bot.sendMessage(chatId, msg);
}

function setupTrackingSchedules(chatId) {
  const dayMs = 24 * 60 * 60 * 1000;
  const weekMs = 7 * 24 * 60 * 60 * 1000;
  const halfDayMs = 12 * 60 * 60 * 1000;
  const session = sessions.get(chatId) || {};

  if (session.followUpInterval) {
    clearInterval(session.followUpInterval);
  }
  if (session.weeklyInterval) {
    clearInterval(session.weeklyInterval);
  }
  if (session.followUpScheduler) {
    clearInterval(session.followUpScheduler);
  }

  const followUpInterval = setInterval(async () => {
    const sess = sessions.get(chatId) || {};
    if (isWsOpen(sess.ws)) {
      await checkFollowUps(chatId);
      sess.lastFollowUpCheck = Date.now();
      sessions.set(chatId, sess);
    } else {
      clearInterval(followUpInterval);
      const latest = sessions.get(chatId) || {};
      if (latest.followUpInterval === followUpInterval) {
        latest.followUpInterval = null;
        sessions.set(chatId, latest);
      }
    }
  }, dayMs);

  const weeklyInterval = setInterval(async () => {
    const sess = sessions.get(chatId) || {};
    if (isWsOpen(sess.ws)) {
      await sendWeeklyDigest(chatId);
    } else {
      clearInterval(weeklyInterval);
      const latest = sessions.get(chatId) || {};
      if (latest.weeklyInterval === weeklyInterval) {
        latest.weeklyInterval = null;
        sessions.set(chatId, latest);
      }
    }
  }, weekMs);

  const followUpScheduler = setInterval(async () => {
    const sess = sessions.get(chatId) || {};
    if (isWsOpen(sess.ws)) {
      await runFollowUpScheduler(chatId);
      await checkInboxForReplies(chatId);
      sess.lastFollowUpCheck = Date.now();
      sessions.set(chatId, sess);
    } else {
      clearInterval(followUpScheduler);
      const latest = sessions.get(chatId) || {};
      if (latest.followUpScheduler === followUpScheduler) {
        latest.followUpScheduler = null;
        sessions.set(chatId, latest);
      }
    }
  }, halfDayMs);

  session.followUpInterval = followUpInterval;
  session.weeklyInterval = weeklyInterval;
  session.followUpScheduler = followUpScheduler;
  sessions.set(chatId, session);

  const lastCheck = Number(session.lastFollowUpCheck || 0);
  if (Date.now() - lastCheck > dayMs) {
    session.lastFollowUpCheck = Date.now();
    sessions.set(chatId, session);
    setTimeout(() => {
      checkFollowUps(chatId).catch(() => {});
    }, 5000);
  }

  setTimeout(() => {
    runFollowUpScheduler(chatId).catch(() => {});
    checkInboxForReplies(chatId).catch(() => {});
  }, 30000);
}

async function sendApplicationsStatus(chatId) {
  const session = sessions.get(chatId) || {};
  const connected = isWsOpen(session?.ws);

  if (!connected) {
    await bot.sendMessage(
      chatId,
      "âš ï¸ Desktop not connected.\n\n" +
      "Open Chrome with FormPilot\n" +
      "then try /status again."
    );
    return;
  }

  await bot.sendMessage(chatId, "ðŸ“Š Loading your applications...");
  const data = await requestJobsFromExtension(chatId);

  if (!data) {
    await bot.sendMessage(
      chatId,
      "âš ï¸ Could not load applications.\n" +
      "Make sure FormPilot extension\n" +
      "is active in Chrome."
    );
    return;
  }

  const msg = formatApplicationStatus(data.jobs, data.stats);
  await bot.sendMessage(chatId, msg);
}

async function getRecentApplicationForCompany(chatId, companyName) {
  const session = sessions.get(chatId) || {};
  if (!isWsOpen(session.ws)) {
    return null;
  }

  try {
    const data = await requestJobsFromExtension(chatId);
    if (!data?.jobs?.length) return null;

    const lower = String(companyName || "").toLowerCase();
    return data.jobs.find((job) =>
      String(job.company || "").toLowerCase().includes(lower)
    ) || null;
  } catch {
    return null;
  }
}

async function askMockQuestion(chatId, session) {
  const prep = session?.interviewPrep;
  if (!prep) return;

  const questions = Array.isArray(prep.questions) ? prep.questions : [];
  const idx = Number(prep.mockQuestionIndex || 0);

  if (idx >= questions.length) {
    await bot.sendMessage(
      chatId,
      "\u2705 Mock interview complete!\n\n" +
      `Great practice for ${prep.company}!\n\n` +
      "Remember:\n" +
      "- Speak clearly and confidently\n" +
      "- Use specific examples\n" +
      "- Ask thoughtful questions\n\n" +
      "Good luck! \u{1F340}"
    );
    prep.mockInterviewActive = false;
    prep.awaitingAnswer = false;
    prep.currentQuestion = null;
    sessions.set(chatId, session);
    return;
  }

  const q = questions[idx];
  const typeEmoji = {
    system_design: "\u{1F3D7}",
    behavioral: "\u{1F4AC}",
    technical: "\u{1F4BB}",
    cultural: "\u{1F3E2}",
    situational: "\u{1F3AF}"
  }[q.type] || "\u2753";

  await bot.sendMessage(
    chatId,
    `Question ${idx + 1}/${questions.length} ${typeEmoji}\n\n` +
    `"${q.question}"\n\n` +
    `${q.framework ? `\u{1F4A1} Use ${q.framework} format\n\n` : ""}` +
    "Take your time and answer as you would in real interview:"
  );

  prep.awaitingAnswer = true;
  prep.currentQuestion = q;
  sessions.set(chatId, session);
}

async function getMockInterviewFeedback(question, answer, company, profile) {
  void profile;
  if (!ANTHROPIC_KEY) {
    return (
      "\u{1F4DD} Your answer has been noted.\n\n" +
      `\u{1F4A1} Remember: ${question?.tip || "Use a clear structure and include outcomes."}\n\n` +
      "Next question coming up..."
    );
  }

  const systemPrompt =
    "You are an interview coach. Give brief, actionable feedback. 3-4 sentences max. Be encouraging.";

  const userMessage = `
Interview question: "${question?.question || ""}"
Candidate answered: "${answer}"
Company: ${company}
Framework suggested: ${question?.framework || "none"}

Give feedback:
1. What was good (1 sentence)
2. What to improve (1 sentence)
3. Stronger version hint (1 sentence)

Keep it brief and encouraging.
  `.trim();

  const feedback = await callClaude(
    systemPrompt,
    userMessage,
    300
  );

  return (
    "\u{1F4DD} Feedback:\n\n" +
    `${feedback || question?.tip || "Strong effort. Be more specific about impact."}\n\n` +
    "---"
  );
}

async function startInterviewPrep(chatId, companyName) {
  const company = String(companyName || "").trim();
  if (!company) return;

  let session = sessions.get(chatId) || {};
  const profile = session.profile || {};

  await bot.sendMessage(
    chatId,
    `\u{1F3AF} Preparing interview prep for ${company}...`
  );

  const recentApp = await getRecentApplicationForCompany(chatId, company);
  const role = String(
    recentApp?.role ||
    profile.currentTitle ||
    "Software Engineer"
  );

  const [companyInfo, seedQuestions] = await Promise.all([
    getCompanyInfo(company),
    generateInterviewQuestions(company, role, null, profile, 5)
  ]);

  let finalQuestions = await generateInterviewQuestions(
    company,
    role,
    companyInfo,
    profile,
    5
  );

  if (!Array.isArray(finalQuestions) || finalQuestions.length === 0) {
    finalQuestions = Array.isArray(seedQuestions) && seedQuestions.length > 0
      ? seedQuestions
      : getDefaultQuestions(company, role, companyInfo?.interviewStyle);
  }

  session = sessions.get(chatId) || {};
  session.interviewPrep = {
    company,
    role,
    companyInfo,
    questions: finalQuestions,
    mockInterviewActive: false,
    mockQuestionIndex: 0,
    awaitingAnswer: false,
    currentQuestion: null
  };
  sessions.set(chatId, session);

  const prepMessage = formatInterviewPrep(
    company,
    role,
    companyInfo,
    finalQuestions
  );

  await bot.sendMessage(chatId, prepMessage);
}

async function applyToNextJob(chatId, session) {
  const queue = Array.isArray(session?.applyQueue) ? session.applyQueue : [];
  const index = Number(session?.applyQueueIndex || 0);

  if (index >= queue.length) {
    await bot.sendMessage(
      chatId,
      `âœ… Applied to all ${queue.length} jobs!\n\n` +
      "Check your email for confirmations.\n" +
      "Type \"status\" to see application tracker."
    );
    const updated = sessions.get(chatId) || session || {};
    updated.applyQueue = [];
    updated.applyQueueIndex = 0;
    updated.applyQueuePaused = false;
    sessions.set(chatId, updated);
    return;
  }

  const job = queue[index];
  const ws = sessions.get(chatId)?.ws;

  if (!isWsOpen(ws)) {
    await bot.sendMessage(
      chatId,
      "âš ï¸ Desktop disconnected.\n" +
      "Open Chrome with FormPilot\n" +
      "then type \"continue\" to resume."
    );
    const paused = sessions.get(chatId) || session || {};
    paused.applyQueuePaused = true;
    sessions.set(chatId, paused);
    return;
  }

  await bot.sendMessage(
    chatId,
    `ðŸ“‹ Applying to job ${index + 1}/${queue.length}:\n` +
    `${job.company} â€” ${job.title}\n` +
    `${job.url}`
  );

  sendWs(ws, {
    type: "OPEN_AND_FILL",
    url: job.url,
    mode: "smart",
    jobContext: {
      company: job.company,
      title: job.title,
      source: job.source
    }
  });

  const updated = sessions.get(chatId) || session || {};
  updated.applyQueueIndex = index + 1;
  sessions.set(chatId, updated);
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
    let askMsg = "âš ï¸ Some sections need your info:\n\n";

    if (missing.some((item) => item.includes("Work"))) {
      askMsg += "ðŸ“‹ Work Experience:\n";
      askMsg += "Reply with your most recent job:\n";
      askMsg += "\"Work: Company, Title, StartYear, EndYear\"\n";
      askMsg += "Example: \"Work: Google, Engineer, 2020, 2023\"\n\n";
    }

    if (missing.some((item) => item.includes("Education"))) {
      askMsg += "ðŸŽ“ Education:\n";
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

function cleanupExpiredAuthTokens() {
  const now = Date.now();
  for (const [token, entry] of authTokens.entries()) {
    if (!entry || now > Number(entry.expiresAt || 0)) {
      authTokens.delete(token);
    }
  }
}

const runtimeCleanupInterval = setInterval(() => {
  cleanupExpiredCodes();
  cleanupExpiredAuthTokens();
}, 60 * 1000);

runtimeCleanupInterval.unref?.();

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

bot.onText(/\/code/, async (msg) => {
  const chatId = String(msg.chat.id);
  const session = sessions.get(chatId) || {};

  if (!session.pairCode) {
    session.pairCode = crypto
      .randomBytes(3)
      .toString("hex")
      .toUpperCase();
    sessions.set(chatId, session);
  }

  await bot.sendMessage(
    chatId,
    "\ud83d\udd11 Dashboard Login Code:\n\n" +
    `${session.pairCode}\n\n` +
    "Go to your dashboard and\n" +
    "enter this code to sign in.\n\n" +
    "Code stays valid until you regenerate it."
  );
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
          const incomingProfile = msg.profile && typeof msg.profile === "object"
            ? msg.profile
            : {};
          const incomingUpdatedAt = parseSyncTimestamp(msg.profileUpdatedAt);
          const incomingFieldMeta = msg.fieldMeta && typeof msg.fieldMeta === "object"
            ? msg.fieldMeta
            : {};
          const pendingProfilePatch = prev.pendingProfilePatch && typeof prev.pendingProfilePatch === "object"
            ? prev.pendingProfilePatch
            : {};
          const pendingProfileFieldMeta = prev.pendingProfileFieldMeta && typeof prev.pendingProfileFieldMeta === "object"
            ? prev.pendingProfileFieldMeta
            : {};
          const mergedIncoming = mergeProfileRecords(
            prev.profile,
            prev.profileFieldMeta,
            incomingProfile,
            incomingFieldMeta,
            {
              baseUpdatedAt: Number(prev.profileUpdatedAt || 0),
              incomingUpdatedAt,
              baseSource: "server_sync",
              incomingSource: "extension"
            }
          );
          const mergedProfile = mergeProfileRecords(
            mergedIncoming.profile,
            mergedIncoming.fieldMeta,
            pendingProfilePatch,
            pendingProfileFieldMeta,
            {
              baseUpdatedAt: mergedIncoming.updatedAt,
              incomingUpdatedAt: Math.max(
                ...Object.values(buildFieldMetaPatch(pendingProfilePatch, pendingProfileFieldMeta, {
                  savedAt: Number(prev.profileUpdatedAt || 0),
                  source: "server_sync"
                })).map((meta) => getFieldSavedAt(meta, 0)),
                0
              ),
              baseSource: "server_sync",
              incomingSource: "server_sync"
            }
          );
          const remainingPending = reconcilePendingProfilePatch({
            incomingProfile,
            incomingFieldMeta,
            incomingUpdatedAt,
            pendingPatch: pendingProfilePatch,
            pendingFieldMeta: pendingProfileFieldMeta,
            finalProfile: mergedProfile.profile,
            finalFieldMeta: mergedProfile.fieldMeta
          });
          const nextSession = {
            ...prev,
            ws,
            profile: mergedProfile.profile,
            profileFieldMeta: mergedProfile.fieldMeta,
            connectedAt: new Date().toISOString(),
            lastExtensionSeenAt: Date.now(),
            profileUpdatedAt: Math.max(
              Number(prev.profileUpdatedAt || 0),
              incomingUpdatedAt || 0,
              mergedIncoming.updatedAt,
              mergedProfile.updatedAt,
              Date.now()
            )
          };
          if (Object.keys(remainingPending.patch).length > 0) {
            nextSession.pendingProfilePatch = remainingPending.patch;
            nextSession.pendingProfileFieldMeta = remainingPending.fieldMeta;
          } else {
            delete nextSession.pendingProfilePatch;
            delete nextSession.pendingProfileFieldMeta;
          }
          sessions.set(sessionChatId, nextSession);

          sendWs(ws, { type: "PAIRED", chatId: sessionChatId });
          flushPendingProfileSync(sessionChatId);
          flushPendingJobSync(sessionChatId);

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
          setupTrackingSchedules(sessionChatId);
          break;
        }

        case "RECONNECT": {
          const { chatId } = msg;
          if (chatId) {
            sessionChatId = String(chatId);
            const prev = sessions.get(sessionChatId) || {};
            sessions.set(sessionChatId, {
              ...prev,
              ws,
              connectedAt: new Date().toISOString(),
              lastExtensionSeenAt: Date.now()
            });
            ws.send(JSON.stringify({ type: "RECONNECTED" }));
            flushPendingProfileSync(sessionChatId);
            flushPendingJobSync(sessionChatId);
            console.log("[Reconnect]", sessionChatId);
            setupTrackingSchedules(sessionChatId);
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
          session.lastExtensionSeenAt = Date.now();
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
            `âœï¸ Cover letter written for ${companyName || "this role"}:\n\n` +
            `${quotedPreview}\n\n` +
            "Cover letter has been filled in.\n" +
            "Reply:\n" +
            "â€¢ YES to submit as-is\n" +
            "â€¢ \"edit cover letter [instruction]\" to change it\n" +
            "â€¢ \"regenerate\" for a new version"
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

          if (session.resume?.docxPath && jobDescription) {
            customizeResume(
              sessionChatId,
              jobDescription,
              companyName,
              pageTitle
            ).then((filePath) => {
              if (filePath) {
                sendResumeToTelegram(
                  sessionChatId,
                  filePath,
                  companyName,
                  pageTitle
                );
              }
            }).catch((err) => {
              console.error("[Resume] Auto-customize:", err.message);
            });
          }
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
            `âœ… ${fieldLabel} â†’ ${displayVal}\n\n` +
            `Tell me what else to change\n` +
            `or reply YES to submit`
          );
          if (
            /status/i.test(String(fieldLabel || "")) &&
            /interview/i.test(String(actual || value || ""))
          ) {
            setTimeout(async () => {
              await bot.sendMessage(
                sessionChatId,
                "ðŸ’¡ Send thank you email after your interview?\n\n" +
                "Type \"thank [company]\" when interview is done."
              );
            }, 2000);
          }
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
            `âš ï¸ Could not update "${fieldLabel}"\n` +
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
          const sess = sessions.get(sessionChatId) || {};
          if (
            sess.applyQueue?.length > 0 &&
            (sess.applyQueueIndex || 0) < sess.applyQueue.length
          ) {
            await new Promise((r) => setTimeout(r, 3000));
            await applyToNextJob(sessionChatId, sess);
          }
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
          const incomingProfile = msg.profile && typeof msg.profile === "object"
            ? msg.profile
            : {};
          const incomingUpdatedAt = parseSyncTimestamp(msg.profileUpdatedAt);
          const incomingFieldMeta = msg.fieldMeta && typeof msg.fieldMeta === "object"
            ? msg.fieldMeta
            : {};
          const pendingPatch = session.pendingProfilePatch && typeof session.pendingProfilePatch === "object"
            ? session.pendingProfilePatch
            : {};
          const pendingFieldMeta = session.pendingProfileFieldMeta && typeof session.pendingProfileFieldMeta === "object"
            ? session.pendingProfileFieldMeta
            : {};
          const mergedIncoming = mergeProfileRecords(
            session.profile,
            session.profileFieldMeta,
            incomingProfile,
            incomingFieldMeta,
            {
              baseUpdatedAt: Number(session.profileUpdatedAt || 0),
              incomingUpdatedAt,
              baseSource: "server_sync",
              incomingSource: "extension"
            }
          );
          const mergedProfile = mergeProfileRecords(
            mergedIncoming.profile,
            mergedIncoming.fieldMeta,
            pendingPatch,
            pendingFieldMeta,
            {
              baseUpdatedAt: mergedIncoming.updatedAt,
              incomingUpdatedAt: Math.max(
                ...Object.values(buildFieldMetaPatch(pendingPatch, pendingFieldMeta, {
                  savedAt: Number(session.profileUpdatedAt || 0),
                  source: "server_sync"
                })).map((meta) => getFieldSavedAt(meta, 0)),
                0
              ),
              baseSource: "server_sync",
              incomingSource: "server_sync"
            }
          );
          const remainingPending = reconcilePendingProfilePatch({
            incomingProfile,
            incomingFieldMeta,
            incomingUpdatedAt,
            pendingPatch,
            pendingFieldMeta,
            finalProfile: mergedProfile.profile,
            finalFieldMeta: mergedProfile.fieldMeta
          });

          session.profile = mergedProfile.profile;
          session.profileFieldMeta = mergedProfile.fieldMeta;
          session.profileUpdatedAt = Math.max(
            Number(session.profileUpdatedAt || 0),
            incomingUpdatedAt || 0,
            mergedIncoming.updatedAt,
            mergedProfile.updatedAt,
            Date.now()
          );
          if (Object.keys(remainingPending.patch).length > 0) {
            session.pendingProfilePatch = remainingPending.patch;
            session.pendingProfileFieldMeta = remainingPending.fieldMeta;
          } else {
            delete session.pendingProfilePatch;
            delete session.pendingProfileFieldMeta;
          }
          sessions.set(sessionChatId, session);
          if (Object.keys(remainingPending.patch).length > 0) {
            flushPendingProfileSync(sessionChatId);
          }
          break;
        }

        case "JOBS_DATA": {
          if (!sessionChatId) break;
          cacheJobsSnapshot(sessionChatId, msg.payload || {});
          const session = sessions.get(sessionChatId) || {};
          if (typeof session.pendingJobsRequest === "function") {
            session.pendingJobsRequest(msg.payload);
            session.pendingJobsRequest = null;
            sessions.set(sessionChatId, session);
          }
          break;
        }

        case "JOB_STATUS_UPDATED": {
          if (!sessionChatId) break;
          if (msg?.payload?.id && msg?.payload?.status) {
            patchCachedJobStatus(
              sessionChatId,
              msg.payload.id,
              msg.payload.status
            );
          }
          const session = sessions.get(sessionChatId) || {};
          if (typeof session.pendingStatusUpdate === "function") {
            session.pendingStatusUpdate(msg.payload);
            session.pendingStatusUpdate = null;
            sessions.set(sessionChatId, session);
          }
          if (/interview/i.test(String(msg?.payload?.status || ""))) {
            setTimeout(async () => {
              await bot.sendMessage(
                sessionChatId,
                "ðŸ’¡ Send thank you email after your interview?\n\n" +
                "Type \"thank [company]\" when interview is done."
              );
            }, 2000);
          }
          break;
        }

        case "PROFILE_FIELD_SAVED": {
          if (msg.ok) {
            console.log("[Profile] Saved to extension:", msg.key);
          } else {
            console.error("[Profile] Save failed:", msg.error);
          }
          break;
        }

        case "PROFILE_BATCH_SAVED": {
          if (msg.ok) {
            console.log("[Profile] Batch saved to extension:", msg.count);
          } else {
            console.error("[Profile] Batch save failed:", msg.error);
          }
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
    if (session.followUpInterval) {
      clearInterval(session.followUpInterval);
      session.followUpInterval = null;
    }
    if (session.weeklyInterval) {
      clearInterval(session.weeklyInterval);
      session.weeklyInterval = null;
    }
    if (session.followUpScheduler) {
      clearInterval(session.followUpScheduler);
      session.followUpScheduler = null;
    }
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
  await sendApplicationsStatus(chatId);
});

bot.onText(/\/apps/, async (msg) => {
  const chatId = String(msg.chat.id);
  await sendApplicationsStatus(chatId);
});

bot.onText(/\/interview(?:\s+(.+))?/, async (msg) => {
  const chatId = String(msg.chat.id);
  const company = String(msg.text || "")
    .replace("/interview", "")
    .trim();

  if (!company) {
    await bot.sendMessage(
      chatId,
      "\u{1F3AF} Interview Prep\n\n" +
      "Usage:\n" +
      "/interview Adobe\n" +
      "/interview Google tomorrow\n\n" +
      "Or just type:\n" +
      "\"Interview at Stripe tomorrow\"\n" +
      "\"Prep for Meta interview\""
    );
    return;
  }

  await startInterviewPrep(chatId, company);
});

bot.onText(/\/search(.*)/, async (msg) => {
  const chatId = String(msg.chat.id);
  const query = String(msg.text || "")
    .replace("/search", "")
    .trim();

  if (!query) {
    await bot.sendMessage(
      chatId,
      "Search for jobs:\n\n" +
      "/search Python engineer SF 130k\n" +
      "/search Remote React senior\n" +
      "/search Data scientist NYC\n\n" +
      "Or just type naturally:\n" +
      "\"Find me ML jobs in Seattle\""
    );
    return;
  }

  const cooldown = checkSearchCooldown(chatId);
  if (!cooldown.allowed) {
    await bot.sendMessage(
      chatId,
      `Please wait ${cooldown.remaining}s before searching again.`
    );
    return;
  }

  const jobQuery = await parseJobQuery(query);
  await bot.sendMessage(chatId, `ðŸ” Searching: ${query}...`);

  const jobs = await searchJobs(jobQuery);
  const session = sessions.get(chatId) || {};
  session.jobSearchResults = jobs;
  session.jobSearchQuery = jobQuery;
  session.awaitingJobSelection = true;
  sessions.set(chatId, session);

  await bot.sendMessage(chatId, formatJobResults(jobs, jobQuery));
});

bot.onText(/\/connect/, async (msg) => {
  const chatId = String(msg.chat.id);

  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
    await bot.sendMessage(
      chatId,
      "âš ï¸ Google OAuth not configured.\n" +
      "Admin needs to add:\n" +
      "GOOGLE_CLIENT_ID\n" +
      "GOOGLE_CLIENT_SECRET\n" +
      "to Railway environment variables."
    );
    return;
  }

  const session = sessions.get(chatId) || {};
  const gmailConnected = isGoogleConnected(chatId);
  let statusMsg = "ðŸ”— Connected Apps:\n\n";

  if (gmailConnected) {
    statusMsg +=
      `âœ… Gmail: ${session.gmailEmail || "connected"}\n` +
      "âœ… Calendar: connected\n\n" +
      "All features active!\n\n" +
      "To reconnect: tap link below";
  } else {
    statusMsg +=
      "âŒ Gmail: not connected\n" +
      "âŒ Calendar: not connected\n\n" +
      "Connect to enable:\n" +
      "â€¢ Auto follow-up emails\n" +
      "â€¢ Interview invite detection\n" +
      "â€¢ Calendar event creation\n" +
      "â€¢ Availability sharing";
  }

  const authUrl = getAuthUrl(chatId);
  if (!authUrl) {
    await bot.sendMessage(
      chatId,
      "âš ï¸ OAuth client unavailable. Check Google environment variables."
    );
    return;
  }

  statusMsg += `\n\nðŸ”— Connect Google:\n${authUrl}`;
  await bot.sendMessage(chatId, statusMsg, {
    disable_web_page_preview: true
  });
});

bot.onText(/\/help/, async (msg) => {
  const chatId = String(msg.chat.id);
  await bot.sendMessage(
    chatId,
    "FormPilot Commands\n\n" +
    "/fill - Fill the current form\n" +
    "/status - See all applications\n" +
    "/profile - Your profile\n" +
    "/start - Get pairing code\n" +
    "/code - Web dashboard login code\n\n" +
    "Profile:\n" +
    "/profile — view profile + score\n" +
    "/setup — fill missing fields\n" +
    "/addlanguage Spanish Fluent\n" +
    "/addcert AWS 2023\n" +
    "/addreference — add reference\n" +
    "\"edit phone 2095551234\"\n" +
    "\"edit linkedin yoururl\"\n" +
    "\"edit notice 2 weeks\"\n\n" +
    "Profile editing:\n" +
    "/edit phone 2095551234\n" +
    "/edit email me@example.com\n" +
    "/languages — view + manage\n" +
    "/certs — view + manage\n" +
    "/references — view + manage\n" +
    "\"remove language Spanish\"\n" +
    "\"remove cert 1\"\n" +
    "\"undo\" — revert last change\n\n" +
    "Tracking:\n" +
    "/status — see all applications\n" +
    "\"Adobe interviewing\" — update status\n" +
    "\"Adobe rejected\" — mark rejected\n" +
    "\"Adobe offer\" — mark offer received\n\n" +
    "Job Search:\n" +
    "/search [query] - find jobs\n" +
    "\"find python jobs SF\" - natural\n" +
    "Reply 1,2,3 or ALL to apply\n\n" +
    "Interview Prep:\n" +
    "/interview [company] - get prep\n" +
    "\"Interview at Adobe\" - natural\n" +
    "\"more questions\" - get more\n" +
    "\"salary info\" - comp research\n" +
    "Reply YES - start mock interview\n\n" +
    "Resume:\n" +
    "/resume - check uploaded resume\n" +
    "Send PDF/DOCX - upload resume\n" +
    "Auto-customized for each job\n\n" +
    "Email & Calendar:\n" +
    "/connect — link Gmail + Calendar\n" +
    "\"followup Adobe\" — send follow-up\n" +
    "\"thank Adobe\" — thank you email\n" +
    "\"schedule Adobe\" — share availability\n" +
    "Auto follow-ups after 7 days\n" +
    "Interview invites auto-detected\n\n" +
    "Just type naturally:\n" +
    "\"fill\" - fill the form\n" +
    "\"linkedin is [url]\" - save field\n" +
    "Share a job URL - opens on desktop"
  );
});

bot.onText(/\/resume/, async (msg) => {
  const chatId = String(msg.chat.id);
  const session = sessions.get(chatId) || {};

  if (!session.resume) {
    await bot.sendMessage(
      chatId,
      "\u{1F4C4} Resume Manager\n\n" +
      "No resume uploaded yet.\n\n" +
      "Send your resume file here:\n" +
      "Supported: PDF, DOCX, DOC, TXT\n\n" +
      "Your resume will be:\n" +
      "â€¢ Converted to DOCX format\n" +
      "â€¢ Customized for each job\n" +
      "â€¢ Sent back after each fill"
    );
    return;
  }

  const resume = session.resume;
  const uploadedDays = Math.floor(
    (Date.now() - Number(resume.uploadedAt || Date.now())) /
    (1000 * 60 * 60 * 24)
  );

  await bot.sendMessage(
    chatId,
    "\u{1F4C4} Resume on file:\n\n" +
    `File: ${resume.originalName}\n` +
    `Uploaded: ${uploadedDays === 0 ? "today" : `${uploadedDays} days ago`}\n` +
    `${parsedSummary(resume.parsed)}\n\n` +
    "Send a new file to replace it."
  );
});

bot.onText(/\/profile/, async (msg) => {
  const chatId = String(msg.chat.id);
  const session = sessions.get(chatId) || {};
  const f = session.profile || {};
  const strength = calculateProfileStrength(f);
  const score = Number(strength.score || 0);
  const bar = "â–ˆ".repeat(Math.round(score / 10)) + "â–‘".repeat(10 - Math.round(score / 10));

  let text = `ðŸ‘¤ Profile\n${bar} ${score}%\n\n`;

  const name = [f.firstName, f.lastName].filter(Boolean).join(" ").trim();
  text += name ? `âœ… ${name}\n` : "âŒ Name missing\n";
  text += f.email ? `âœ… ${f.email}\n` : "âŒ Email missing\n";
  text += f.phone ? `âœ… ${f.phone}\n` : "âš ï¸ Phone missing\n";

  if (f.currentTitle) {
    text += `âœ… ${f.currentTitle}${f.currentCompany ? ` at ${f.currentCompany}` : ""}\n`;
  } else if (f.currentCompany) {
    text += `âœ… Company: ${f.currentCompany}\n`;
  } else {
    text += "âš ï¸ Professional details missing\n";
  }

  if (f.workAuthorization || f.workAuthUS) {
    text += `âœ… Work auth: ${f.workAuthorization || f.workAuthUS}\n`;
  } else {
    text += "âš ï¸ Work auth missing\n";
  }

  const min = f.salaryMin || f.desiredSalaryMin || f.desiredSalary || "";
  const max = f.salaryMax || f.desiredSalaryMax || "";
  if (min) {
    text += `âœ… Salary: $${min}${max ? `-$${max}` : "+"}\n`;
  } else {
    text += "âš ï¸ Salary range missing\n";
  }

  if (f.noticePeriod) text += `âœ… Notice: ${f.noticePeriod}\n`;
  if (f.remotePreference || f.workModePreference) {
    text += `âœ… ${f.remotePreference || f.workModePreference}\n`;
  }

  text += f.linkedin ? "âœ… LinkedIn\n" : "âš ï¸ LinkedIn missing\n";
  if (f.github || f.githubUrl) text += "âœ… GitHub\n";
  if (f.portfolio || f.portfolioUrl || f.website) text += "âœ… Portfolio\n";

  if (f.resumeFileName) {
    text += `âœ… Resume: ${f.resumeFileName}\n`;
  } else {
    text += "âš ï¸ No resume uploaded\n";
  }

  const expCount = Array.isArray(f.workExperience) ? f.workExperience.length : 0;
  if (expCount > 0) {
    text += `âœ… ${expCount} work experience entr${expCount > 1 ? "ies" : "y"}\n`;
  }

  const eduCount = Array.isArray(f.education) ? f.education.length : 0;
  if (eduCount > 0) {
    text += `âœ… ${eduCount} education entr${eduCount > 1 ? "ies" : "y"}\n`;
  }

  const langCount = Array.isArray(f.languages) ? f.languages.length : 0;
  if (langCount > 0) {
    text += `âœ… ${langCount} language${langCount > 1 ? "s" : ""}\n`;
  }

  const certCount = Array.isArray(f.certifications) ? f.certifications.length : 0;
  if (certCount > 0) {
    text += `âœ… ${certCount} certification${certCount > 1 ? "s" : ""}\n`;
  }

  text += "\n";
  text +=
    "Edit your profile:\n" +
    'â€¢ Telegram: "edit [field] [value]"\n' +
    "â€¢ Extension: Settings -> Profile\n\n" +
    "Quick edits:\n" +
    '"edit phone 2095551234"\n' +
    '"edit linkedin linkedin.com/in/..."\n' +
    '"edit notice 2 weeks"\n\n' +
    "/setup - fill missing fields\n" +
    "/addlanguage - add language\n" +
    "/addcert - add certification";

  await bot.sendMessage(chatId, text);
});

bot.onText(/\/setup/, async (msg) => {
  const chatId = String(msg.chat.id);
  const session = sessions.get(chatId) || {};
  const profile = session.profile || {};

  const unanswered = SETUP_QUESTIONS.filter((q) => !q.skip(profile));
  if (unanswered.length === 0) {
    await bot.sendMessage(
      chatId,
      "âœ… Your profile is already complete!\n\n" +
      "Use /profile to view it.\n" +
      "Use \"edit [field] [value]\" to update anything."
    );
    return;
  }

  session.setupWizard = {
    active: true,
    step: 0,
    updates: {}
  };
  sessions.set(chatId, session);

  await bot.sendMessage(
    chatId,
    "âš™ï¸ Profile Setup\n\n" +
    `${unanswered.length} fields to complete.\n` +
    "Reply \"skip\" to skip any field.\n" +
    "Reply \"done\" to finish early.\n\n" +
    "Let's go! ðŸš€"
  );

  await runSetupStep(chatId);
});

bot.onText(/\/addlanguage(.*)/, async (msg) => {
  const chatId = String(msg.chat.id);
  const input = String(msg.text || "").replace(/\/addlanguage/i, "").trim();
  const session = sessions.get(chatId) || {};

  if (!input) {
    await bot.sendMessage(
      chatId,
      "ðŸŒ Add Language\n\n" +
      "Format:\n" +
      "/addlanguage [Language] [Level]\n\n" +
      "Examples:\n" +
      "/addlanguage Spanish Fluent\n" +
      "/addlanguage Hindi Native\n" +
      "/addlanguage French Conversational\n\n" +
      "Levels: Native, Fluent, Advanced, Conversational, Basic"
    );
    return;
  }

  const levels = new Set(["native", "fluent", "advanced", "conversational", "basic", "intermediate", "professional"]);
  const parts = input.split(/\s+/);
  let proficiency = "Fluent";
  if (parts.length > 1 && levels.has(String(parts[parts.length - 1] || "").toLowerCase())) {
    proficiency = parts.pop();
  }
  const language = parts.join(" ").trim();

  if (!language) {
    await bot.sendMessage(
      chatId,
      "Please provide language name.\n" +
      "Example: /addlanguage Spanish Fluent"
    );
    return;
  }

  const profile = session.profile || {};
  const languages = Array.isArray(profile.languages) ? [...profile.languages] : [];
  const filtered = languages.filter(
    (item) => String(item?.language || "").toLowerCase() !== language.toLowerCase()
  );
  filtered.push({ language, proficiency });

  await updateProfileField(chatId, "languages", filtered);

  await bot.sendMessage(
    chatId,
    "âœ… Language added!\n\n" +
    `${language}: ${proficiency}\n\n` +
    "All languages:\n" +
    filtered.map((item) => `â€¢ ${item.language}: ${item.proficiency}`).join("\n")
  );
});

bot.onText(/\/addcert(.*)/, async (msg) => {
  const chatId = String(msg.chat.id);
  const input = String(msg.text || "").replace(/\/addcert/i, "").trim();
  const session = sessions.get(chatId) || {};

  if (!input) {
    session.awaitingCert = {
      step: "name",
      data: {}
    };
    sessions.set(chatId, session);
    await bot.sendMessage(
      chatId,
      "ðŸ“œ Add Certification\n\n" +
      "Certification name:\n" +
      "Example: \"AWS Solutions Architect\""
    );
    return;
  }

  const yearMatch = input.match(/\b(\d{4})\b/);
  const year = yearMatch ? yearMatch[1] : "";
  const name = input.replace(/\b\d{4}\b/, "").trim();

  await addCertification(chatId, {
    name,
    issuer: "",
    year,
    expires: "",
    url: ""
  });

  await bot.sendMessage(
    chatId,
    `âœ… Certification added!\n${name}${year ? ` (${year})` : ""}`
  );
});

bot.onText(/\/addreference/, async (msg) => {
  const chatId = String(msg.chat.id);
  const session = sessions.get(chatId) || {};

  session.awaitingRef = {
    step: "name",
    data: {}
  };
  sessions.set(chatId, session);

  await bot.sendMessage(
    chatId,
    "ðŸ“ž Add Reference\n\n" +
    "Reference's full name:\n" +
    '(or "cancel" to stop)'
  );
});

bot.onText(/\/languages/, async (msg) => {
  const chatId = String(msg.chat.id);
  const session = sessions.get(chatId) || {};
  const profile = session.profile || {};
  const languages = Array.isArray(profile.languages) ? profile.languages : [];

  if (!languages.length) {
    await bot.sendMessage(
      chatId,
      "🌍 No languages saved yet.\n\n" +
      "Add one:\n" +
      "/addlanguage Spanish Fluent"
    );
    return;
  }

  let text =
    "🌍 Your Languages:\n\n";

  languages.forEach((item, i) => {
    text += `${i + 1}. ${item.language}: ${item.proficiency}\n`;
  });

  text +=
    "\nTo remove:\n" +
    "\"remove language 1\"\n" +
    "\"remove language Spanish\"\n\n" +
    "To add:\n" +
    "/addlanguage French Conversational";

  await bot.sendMessage(chatId, text);
});

bot.onText(/\/certs/, async (msg) => {
  const chatId = String(msg.chat.id);
  const session = sessions.get(chatId) || {};
  const profile = session.profile || {};
  const certs = Array.isArray(profile.certifications) ? profile.certifications : [];

  if (!certs.length) {
    await bot.sendMessage(
      chatId,
      "📜 No certifications saved yet.\n\n" +
      "Add one:\n" +
      "/addcert AWS Solutions Architect 2023"
    );
    return;
  }

  let text =
    "📜 Your Certifications:\n\n";

  certs.forEach((c, i) => {
    text += `${i + 1}. ${c.name}`;
    if (c.issuer) {
      text += ` — ${c.issuer}`;
    }
    if (c.year) {
      text += ` (${c.year})`;
    }
    text += "\n";
  });

  text +=
    "\nTo remove:\n" +
    "\"remove cert 1\"\n" +
    "\"remove cert AWS\"\n\n" +
    "To add:\n" +
    "/addcert";

  await bot.sendMessage(chatId, text);
});

bot.onText(/\/references/, async (msg) => {
  const chatId = String(msg.chat.id);
  const session = sessions.get(chatId) || {};
  const profile = session.profile || {};
  const refs = Array.isArray(profile.references) ? profile.references : [];

  if (!refs.length) {
    await bot.sendMessage(
      chatId,
      "📞 No references saved yet.\n\n" +
      "Add one:\n" +
      "/addreference"
    );
    return;
  }

  let text =
    "📞 Your References:\n\n";

  refs.forEach((r, i) => {
    text += `${i + 1}. ${r.name}`;
    if (r.title) {
      text += ` — ${r.title}`;
    }
    if (r.company) {
      text += ` at ${r.company}`;
    }
    if (r.email) {
      text += `\n   📧 ${r.email}`;
    }
    text += "\n\n";
  });

  text +=
    "To remove:\n" +
    "\"remove reference 1\"\n" +
    "\"remove reference Sarah\"\n\n" +
    "To add:\n" +
    "/addreference";

  await bot.sendMessage(chatId, text);
});

bot.onText(/\/edit(?:\s+(.+))?/, async (msg) => {
  const chatId = String(msg.chat.id);
  const args = String(msg.text || "")
    .replace(/^\/edit\s*/i, "")
    .trim();

  if (!args) {
    await bot.sendMessage(
      chatId,
      "✏️ Edit Profile Field\n\n" +
      "Format:\n" +
      "/edit [field] [value]\n\n" +
      "Examples:\n" +
      "/edit phone 2095551234\n" +
      "/edit email me@example.com\n" +
      "/edit linkedin linkedin.com/in/me\n" +
      "/edit title \"Senior Engineer\"\n" +
      "/edit company Google\n" +
      "/edit notice 2 weeks\n" +
      "/edit salary 150000\n" +
      "/edit remote \"Remote only\"\n\n" +
      "All fields:\n" +
      "phone, email, name, lastname,\n" +
      "title, company, city, state,\n" +
      "linkedin, github, portfolio,\n" +
      "notice, salary, remote,\n" +
      "auth, visa, clearance"
    );
    return;
  }

  const spaceIdx = args.indexOf(" ");
  if (spaceIdx === -1) {
    await bot.sendMessage(
      chatId,
      "Please provide both field and value.\n" +
      "Example: /edit phone 2095551234"
    );
    return;
  }

  const fieldAlias = args
    .substring(0, spaceIdx)
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  const value = args.substring(spaceIdx + 1).trim();
  const key = FIELD_ALIASES[fieldAlias];

  if (!key) {
    await bot.sendMessage(
      chatId,
      `⚠️ Unknown field: "${fieldAlias}"\n` +
      "Type /edit for field list."
    );
    return;
  }

  const validation = validateEditValue(key, value);
  if (!validation.ok) {
    await bot.sendMessage(chatId, `⚠️ ${validation.msg}`);
    return;
  }

  const finalValue = validation.normalized || value;
  const session = sessions.get(chatId) || {};
  const oldValue = cloneForUndo(session.profile?.[key]);

  session.lastEdit = {
    key,
    previousValue: oldValue,
    newValue: cloneForUndo(finalValue),
    timestamp: Date.now()
  };
  sessions.set(chatId, session);

  await updateProfileField(chatId, key, finalValue);

  await bot.sendMessage(
    chatId,
    "✅ Updated!\n" +
    `${key}: ${finalValue}\n\n` +
    "Synced to extension.\n" +
    "Type \"undo\" to revert."
  );
});

bot.on("document", async (msg) => {
  const chatId = String(msg.chat.id);
  const doc = msg.document;
  if (!doc) return;

  const filename = String(doc.file_name || "resume");
  const ext = path.extname(filename).toLowerCase();
  const allowed = [".pdf", ".docx", ".doc", ".txt", ".odt"];
  if (!allowed.includes(ext)) {
    await bot.sendMessage(
      chatId,
      `\u26A0\uFE0F Unsupported format: ${ext}\n` +
      "Please send: PDF, DOCX, DOC, TXT"
    );
    return;
  }

  await bot.sendMessage(chatId, `\u{1F4C4} Receiving ${filename}...`);

  try {
    const fileInfo = await bot.getFile(doc.file_id);
    const fileUrl = `https://api.telegram.org/file/bot${BOT_TOKEN}/${fileInfo.file_path}`;
    const tempPath = buildStoredFilePath(
      SERVER_UPLOAD_DIR,
      "resume_upload",
      ext
    );

    const response = await fetch(fileUrl);
    if (!response.ok) {
      throw new Error(`Telegram download failed (${response.status})`);
    }
    const buffer = await response.arrayBuffer();
    fs.writeFileSync(tempPath, Buffer.from(buffer));

    const docxResult = await convertToDocx(
      tempPath,
      ext,
      filename
    );

    if (!docxResult.success) {
      if (fs.existsSync(tempPath)) {
        fs.unlinkSync(tempPath);
      }
      await bot.sendMessage(
        chatId,
        `\u26A0\uFE0F Could not process ${filename}.\n` +
        `Error: ${docxResult.error}`
      );
      return;
    }

    const parsed = await parseResumeContent(docxResult.docxPath);
    const session = sessions.get(chatId) || {};
    session.resume = {
      originalName: filename,
      docxPath: docxResult.docxPath,
      textContent: docxResult.text,
      parsed,
      uploadedAt: Date.now()
    };
    sessions.set(chatId, session);

    try {
      if (fs.existsSync(tempPath)) {
        fs.unlinkSync(tempPath);
      }
    } catch {}

    await bot.sendMessage(
      chatId,
      "\u2705 Resume saved!\n\n" +
      `\u{1F4C4} ${filename}\n` +
      `${parsedSummary(parsed)}\n\n` +
      "Your resume will be automatically\n" +
      "customized for each job you apply to.\n\n" +
      "Fill a job now:\n" +
      "â€¢ Open job application\n" +
      "â€¢ Type \"fill\"\n" +
      "â€¢ Or send a job URL"
    );
  } catch (err) {
    console.error("[Resume] Telegram upload:", err.message);
    await bot.sendMessage(
      chatId,
      "\u26A0\uFE0F Failed to process resume.\nPlease try again."
    );
  }
});

bot.on("message", async (msg) => {
  const chatId = String(msg.chat.id);
  const text = String(msg.text || "");
  if (!text || text.startsWith("/")) return;

  let session = sessions.get(chatId) || {};
  const trimmed = text.trim();

  if (session.setupWizard?.active) {
    const wizard = session.setupWizard;

    if (/^done$/i.test(trimmed)) {
      await finishSetup(chatId);
      return;
    }

    if (/^skip$/i.test(trimmed)) {
      wizard.step = Number(wizard.step || 0) + 1;
      sessions.set(chatId, session);
      await runSetupStep(chatId);
      return;
    }

    if (wizard.currentKey) {
      let answer = trimmed;
      if (wizard.currentOptions && wizard.currentOptions[answer]) {
        answer = wizard.currentOptions[answer];
      }
      if (typeof wizard.currentParser === "function") {
        answer = wizard.currentParser(answer);
      }

      wizard.updates = wizard.updates || {};
      wizard.updates[wizard.currentKey] = answer;

      session.profile = session.profile || {};
      session.profile[wizard.currentKey] = answer;

      wizard.step = Number(wizard.step || 0) + 1;
      sessions.set(chatId, session);

      await bot.sendMessage(chatId, `✅ ${Array.isArray(answer) ? "Saved" : String(answer)}`);
      await runSetupStep(chatId);
      return;
    }
  }

  if (session.awaitingCert) {
    const certState = session.awaitingCert;
    if (/^(skip|done|cancel)$/i.test(trimmed)) {
      session.awaitingCert = null;
      sessions.set(chatId, session);
      await bot.sendMessage(chatId, "Certification wizard cancelled.");
      return;
    }

    if (certState.step === "name") {
      certState.data = { name: trimmed };
      certState.step = "issuer";
      sessions.set(chatId, session);
      await bot.sendMessage(
        chatId,
        "Issuer/organization:\n" +
        "Example: \"Amazon\", \"Google\"\n" +
        "(or \"skip\")"
      );
      return;
    }

    if (certState.step === "issuer") {
      certState.data.issuer = /^skip$/i.test(trimmed) ? "" : trimmed;
      certState.step = "year";
      sessions.set(chatId, session);
      await bot.sendMessage(
        chatId,
        "Year earned:\n" +
        "Example: 2023\n" +
        "(or \"skip\")"
      );
      return;
    }

    if (certState.step === "year") {
      certState.data.year = /^skip$/i.test(trimmed) ? "" : trimmed;
      certState.data.expires = "";
      certState.data.url = "";

      await addCertification(chatId, certState.data);

      session.awaitingCert = null;
      sessions.set(chatId, session);

      await bot.sendMessage(chatId, `✅ Certification saved!\n${certState.data.name}`);
      return;
    }
  }

  if (session.awaitingRef) {
    const refState = session.awaitingRef;

    if (/^cancel$/i.test(trimmed)) {
      session.awaitingRef = null;
      sessions.set(chatId, session);
      await bot.sendMessage(chatId, "Reference wizard cancelled.");
      return;
    }

    const isSkip = /^skip$/i.test(trimmed);
    const REF_STEPS = [
      {
        key: "name",
        next: "title",
        ask: "Their job title:\nExample: \"Engineering Manager\""
      },
      {
        key: "title",
        next: "company",
        ask: "Their company:"
      },
      {
        key: "company",
        next: "email",
        ask: "Their email:\n(or \"skip\")"
      },
      {
        key: "email",
        next: "phone",
        ask: "Their phone:\n(or \"skip\")"
      },
      {
        key: "phone",
        next: "done",
        ask: null
      }
    ];

    const currentStep = REF_STEPS.find((step) => step.key === refState.step);
    if (!currentStep) {
      session.awaitingRef = null;
      sessions.set(chatId, session);
      return;
    }

    refState.data[currentStep.key] = isSkip ? "" : trimmed;

    if (currentStep.next === "done") {
      const profile = session.profile || {};
      const refs = Array.isArray(profile.references) ? [...profile.references] : [];
      refs.push(refState.data);
      await updateProfileField(chatId, "references", refs);

      session.awaitingRef = null;
      sessions.set(chatId, session);

      await bot.sendMessage(
        chatId,
        "✅ Reference saved!\n" +
        `${refState.data.name}\n` +
        `${refState.data.title || ""} at ${refState.data.company || ""}`
      );
      return;
    }

    refState.step = currentStep.next;
    sessions.set(chatId, session);
    const nextStep = REF_STEPS.find((step) => step.key === currentStep.next);
    await bot.sendMessage(chatId, nextStep?.ask || "Continue...");
    return;
  }

  if (/^continue$/i.test(trimmed)) {
    const sess = sessions.get(chatId) || {};
    if (sess.applyQueuePaused && sess.applyQueue?.length > 0) {
      sess.applyQueuePaused = false;
      sessions.set(chatId, sess);
      await applyToNextJob(chatId, sess);
    }
    return;
  }

  if (
    session.pendingSchedule?.step === "select_slots"
  ) {
    const pending = session.pendingSchedule;
    const slots = Array.isArray(pending.slots) ? pending.slots : [];
    let selectedSlots = [];

    if (/^all$/i.test(trimmed)) {
      selectedSlots = slots;
    } else {
      const nums = trimmed
        .split(/[\s,]+/)
        .map((n) => parseInt(n, 10))
        .filter((n) => !isNaN(n) && n > 0);
      selectedSlots = nums
        .filter((n) => n <= slots.length)
        .map((n) => slots[n - 1]);
    }

    if (!selectedSlots.length) {
      await bot.sendMessage(chatId, "Please reply with slot numbers.");
      return;
    }

    const availMsg = selectedSlots.map((slot) => `â€¢ ${slot.label}`).join("\n");
    const replyEmail =
      "Hi,\n\n" +
      "Thank you for reaching out!\n" +
      "I'm available for an interview at the following times:\n\n" +
      `${availMsg}\n\n` +
      "Please let me know which works best for you.\n\n" +
      "Looking forward to speaking!";

    session.pendingSchedule.step = "confirm_send";
    session.pendingSchedule.replyEmail = replyEmail;
    session.pendingSchedule.selectedSlots = selectedSlots;
    sessions.set(chatId, session);

    await bot.sendMessage(
      chatId,
      "ðŸ“§ Availability email ready:\n\n" +
      `${replyEmail}\n\n` +
      `Send this to ${pending.company}? (YES/edit)`
    );
    return;
  }

  if (
    session.pendingSchedule?.step === "confirm_send" &&
    /^yes$/i.test(trimmed)
  ) {
    const pending = session.pendingSchedule;
    const firstSlot = pending?.selectedSlots?.[0];

    if (firstSlot) {
      const event = await createCalendarEvent(chatId, {
        company: pending.company,
        role: "Interview",
        startTime: firstSlot.start.getTime(),
        endTime: firstSlot.end.getTime()
      });

      if (event) {
        await bot.sendMessage(
          chatId,
          "ðŸ“… Interview added to calendar!\n" +
          `${pending.company}\n` +
          `${firstSlot.label}\n\n` +
          "Reminder set for 1 hour before."
        );
      }
    }

    session.pendingSchedule = null;
    sessions.set(chatId, session);

    await bot.sendMessage(
      chatId,
      `âœ… Availability sent to ${pending.company}!\n\n` +
      `Type "prep ${pending.company}" when interview is confirmed.`
    );
    return;
  }

  if (
    session.pendingFollowUp?.step === "confirm" &&
    /^yes$/i.test(trimmed)
  ) {
    const pending = session.pendingFollowUp;
    if (isGoogleConnected(chatId) && pending?.job?.hiringEmail) {
      await sendGmail(
        chatId,
        pending.job.hiringEmail,
        pending.email.subject,
        pending.email.body
      );
      await bot.sendMessage(
        chatId,
        `âœ… Follow-up sent to ${pending.job.company}!\n\n` +
        "Watching for their reply..."
      );
    } else {
      await bot.sendMessage(
        chatId,
        "âœ… Email copied!\n\n" +
        `Send it to ${pending?.job?.company || "the company"} manually.\n\n` +
        "To enable auto-send: /connect"
      );
    }

    if (pending?.job?.id) {
      await updateJobStatusFromServer(
        chatId,
        pending.job.id,
        "applied",
        {
          followedUp: true,
          followUpCount: Number(pending?.job?.followUpCount || 0) + 1,
          lastFollowUp: Date.now()
        }
      );
    }

    session.pendingFollowUp = null;
    sessions.set(chatId, session);
    return;
  }

  if (session.pendingThankYou && /^yes$/i.test(trimmed)) {
    const pending = session.pendingThankYou;
    if (isGoogleConnected(chatId) && pending?.to) {
      await sendGmail(
        chatId,
        pending.to,
        pending.subject,
        pending.body
      );
      await bot.sendMessage(
        chatId,
        `âœ… Thank you email sent to ${pending.company}!`
      );
    } else {
      await bot.sendMessage(
        chatId,
        "âœ… Thank you email ready.\n" +
        "Please copy and send manually.\n" +
        "Use /connect to enable auto-send."
      );
    }
    session.pendingThankYou = null;
    sessions.set(chatId, session);
    return;
  }

  if (
    !(session?.interviewPrep?.mockInterviewActive &&
      session?.interviewPrep?.awaitingAnswer)
  ) {
    if (/^undo$/i.test(trimmed)) {
      const undoSession = sessions.get(chatId) || {};
      const lastEdit = undoSession.lastEdit;

      if (!lastEdit) {
        await bot.sendMessage(
          chatId,
          "Nothing to undo.\n\n" +
          "Undo is available right after\n" +
          "an edit or remove command."
        );
        return;
      }

      const age = Date.now() - Number(lastEdit.timestamp || 0);
      if (age > 5 * 60 * 1000) {
        undoSession.lastEdit = null;
        sessions.set(chatId, undoSession);
        await bot.sendMessage(
          chatId,
          "Undo expired.\n" +
          "Only available within 5 minutes\n" +
          "of making a change."
        );
        return;
      }

      const { key, previousValue } = lastEdit;
      if (previousValue === undefined || previousValue === null) {
        await bot.sendMessage(
          chatId,
          "Cannot undo - field did not\n" +
          "exist before this change."
        );
        return;
      }

      await updateProfileField(chatId, key, previousValue);

      const freshSession = sessions.get(chatId) || undoSession;
      freshSession.lastEdit = null;
      sessions.set(chatId, freshSession);

      const displayVal = Array.isArray(previousValue)
        ? `${previousValue.length} items`
        : String(previousValue);

      await bot.sendMessage(
        chatId,
        "↩️ Undone!\n\n" +
        `${key} restored to:\n` +
        `${displayVal}\n\n` +
        "Synced to extension."
      );
      return;
    }

    const removeMatch = text.match(
      /^remove\s+(language|cert|certification|reference)s?\s+(.+)$/i
    );
    if (removeMatch) {
      const type = String(removeMatch[1] || "").toLowerCase();
      const target = String(removeMatch[2] || "").trim();
      await handleRemoveArrayItem(chatId, type, target);
      return;
    }

    const editFieldMatch = text.match(/^edit\s+(\S+)\s+(.+)$/i);
    if (editFieldMatch && !/^edit\s+cover\s*letter\s+(.+)/i.test(trimmed)) {
      const alias = String(editFieldMatch[1] || "")
        .toLowerCase()
        .replace(/[^a-z]/g, "");
      const value = String(editFieldMatch[2] || "").trim();
      const key = FIELD_ALIASES[alias];

      if (!key) {
        await bot.sendMessage(
          chatId,
          `⚠️ Unknown field: "${editFieldMatch[1]}"\n\n` +
          "Common fields:\n" +
          "edit phone 2095551234\n" +
          "edit linkedin linkedin.com/in/...\n" +
          "edit notice 2 weeks\n" +
          "edit salary 150000\n" +
          "edit title Senior Engineer\n" +
          "edit company Google\n" +
          "edit remote Remote only"
        );
        return;
      }

      const validation = validateEditValue(key, value);
      if (!validation.ok) {
        await bot.sendMessage(chatId, `⚠️ ${validation.msg}`);
        return;
      }

      const finalValue = validation.normalized || value;
      const editSession = sessions.get(chatId) || {};
      const oldValue = cloneForUndo(editSession.profile?.[key]);
      editSession.lastEdit = {
        key,
        previousValue: oldValue,
        newValue: cloneForUndo(finalValue),
        timestamp: Date.now()
      };
      sessions.set(chatId, editSession);

      await updateProfileField(chatId, key, finalValue);
      await bot.sendMessage(
        chatId,
        "✅ Updated!\n" +
        `${key}: ${finalValue}\n\n` +
        "Synced to your extension.\n" +
        "Type \"undo\" to revert."
      );
      return;
    }
  }

  if (session.awaitingJobSelection) {
    const lowered = trimmed.toLowerCase();

    if (lowered === "more") {
      const allJobs = session.jobSearchResults || [];
      if (allJobs.length <= 8) {
        await bot.sendMessage(chatId, "No more results. Try a different search.");
      } else {
        const more = allJobs.slice(8, 13);
        let msgText = "More results:\n\n";
        more.forEach((job, i) => {
          msgText +=
            `${i + 9}. ${job.company} â€” ${job.title}\n` +
            `   ${job.location || ""}\n\n`;
        });
        await bot.sendMessage(chatId, msgText);
      }
      return;
    }

    let selectedIndices = [];
    if (lowered === "all") {
      const max = Math.min(5, (session.jobSearchResults?.length || 0));
      selectedIndices = Array.from({ length: max }, (_, i) => i);
    } else {
      const nums = lowered
        .split(/[\s,]+/)
        .map((n) => parseInt(n, 10))
        .filter((n) => !isNaN(n) && n > 0);
      selectedIndices = nums.map((n) => n - 1);
    }

    if (selectedIndices.length > 5) {
      await bot.sendMessage(chatId, "Maximum 5 jobs per batch.\nSelecting first 5.");
      selectedIndices = selectedIndices.slice(0, 5);
    }

    if (selectedIndices.length > 0) {
      const jobs = session.jobSearchResults || [];
      const selected = selectedIndices
        .filter((i) => i < jobs.length)
        .map((i) => jobs[i]);

      if (selected.length === 0) {
        await bot.sendMessage(chatId, "Invalid selection. Reply with job numbers.");
        return;
      }

      session.awaitingJobSelection = false;
      session.applyQueue = selected;
      session.applyQueueIndex = 0;
      session.applyQueuePaused = false;
      sessions.set(chatId, session);

      await bot.sendMessage(
        chatId,
        `âœ… Applying to ${selected.length} job${selected.length > 1 ? "s" : ""}:\n` +
        selected.map((j, i) => `${i + 1}. ${j.company} â€” ${j.title}`).join("\n") +
        "\n\nStarting now..."
      );

      await applyToNextJob(chatId, session);
      return;
    }
  }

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
      "âœ… Saved work experience.\nType \"fill\" to retry the form."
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
      "âœ… Saved education.\nType \"fill\" to retry the form."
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
    await bot.sendMessage(chatId, "âœï¸ Rewriting cover letter...");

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
        `âœ… Cover letter updated:\n\n${quotedPreview}\n\n` +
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

  if (
    session?.interviewPrep?.mockInterviewActive &&
    session?.interviewPrep?.awaitingAnswer
  ) {
    if (/^stop$/i.test(trimmed)) {
      session.interviewPrep.mockInterviewActive = false;
      session.interviewPrep.awaitingAnswer = false;
      session.interviewPrep.currentQuestion = null;
      sessions.set(chatId, session);
      await bot.sendMessage(
        chatId,
        "Mock interview stopped.\n" +
        `Good luck with ${session.interviewPrep.company}! \u{1F340}`
      );
      return;
    }

    const currentQ = session.interviewPrep.currentQuestion || {};
    session.interviewPrep.awaitingAnswer = false;
    sessions.set(chatId, session);

    await bot.sendMessage(chatId, "Analyzing your answer...");

    const feedback = await getMockInterviewFeedback(
      currentQ,
      text,
      session.interviewPrep.company,
      session.profile || {}
    );

    await bot.sendMessage(chatId, feedback);

    session.interviewPrep.mockQuestionIndex =
      Number(session.interviewPrep.mockQuestionIndex || 0) + 1;
    sessions.set(chatId, session);

    await new Promise((r) => setTimeout(r, 2000));
    await askMockQuestion(chatId, session);
    return;
  }

  if (
    /^yes$/i.test(trimmed) &&
    session.interviewPrep &&
    !session.interviewPrep.mockInterviewActive &&
    !session.awaitingSubmitConfirm
  ) {
    session.interviewPrep.mockInterviewActive = true;
    session.interviewPrep.mockQuestionIndex = 0;
    session.interviewPrep.awaitingAnswer = false;
    session.interviewPrep.currentQuestion = null;
    sessions.set(chatId, session);

    await bot.sendMessage(
      chatId,
      "\u{1F3A4} Mock Interview Started!\n\n" +
      "I'll ask you questions one by one.\n" +
      "Answer as you would in a real interview.\n" +
      "I'll give feedback after each.\n\n" +
      "Type \"stop\" to end mock interview.\n" +
      "Ready? Here's question 1:"
    );

    await askMockQuestion(chatId, session);
    return;
  }

  if (/^more questions$/i.test(trimmed) && session.interviewPrep) {
    const prep = session.interviewPrep;
    const moreQs = await generateInterviewQuestions(
      prep.company,
      prep.role,
      prep.companyInfo,
      session.profile || {},
      5
    );

    prep.questions = [
      ...(Array.isArray(prep.questions) ? prep.questions : []),
      ...(Array.isArray(moreQs) ? moreQs : [])
    ];
    sessions.set(chatId, session);

    let msgText = "5 more questions:\n\n";
    moreQs.forEach((q, i) => {
      msgText +=
        `${i + 1}. "${q.question}"\n` +
        `\u{1F4A1} ${q.tip}\n\n`;
    });

    await bot.sendMessage(chatId, msgText);
    return;
  }

  if (/^salary\s*info$/i.test(trimmed) && session.interviewPrep) {
    const prep = session.interviewPrep;
    const salaryInfo = await getSalaryInfo(
      prep.role,
      prep.company,
      session.profile?.location ||
      session.profile?.locationCity ||
      ""
    );
    await bot.sendMessage(chatId, salaryInfo);
    return;
  }

  const aboutMatch = text.match(/^about\s+(.+)$/i);
  if (aboutMatch && session.interviewPrep) {
    const companyInfo = session.interviewPrep.companyInfo;
    if (!companyInfo) {
      await bot.sendMessage(
        chatId,
        "No company info loaded. Start with \"interview at [company]\""
      );
      return;
    }

    let msgText =
      `\u{1F3E2} About ${companyInfo.name || aboutMatch[1]}:\n\n`;

    msgText += `${companyInfo.description || "No details available."}\n\n`;

    if (companyInfo.industry) {
      msgText += `Industry: ${companyInfo.industry}\n`;
    }
    if (companyInfo.size) {
      msgText += `Size: ${companyInfo.size}\n`;
    }
    if (companyInfo.glassdoorRating) {
      msgText += `Glassdoor: ${companyInfo.glassdoorRating}/5\n`;
    }
    if (companyInfo.culture) {
      msgText += `\nCulture:\n${companyInfo.culture}\n`;
    }
    if (companyInfo.recentNews) {
      msgText += `\nRecent:\n${companyInfo.recentNews}\n`;
    }
    if (companyInfo.tips?.length) {
      msgText += "\nInterview tips:\n";
      companyInfo.tips.forEach((tip) => {
        msgText += `- ${tip}\n`;
      });
    }

    await bot.sendMessage(chatId, msgText);
    return;
  }

  const prepMatch = text.match(/^prep\s+(.+)/i);
  if (prepMatch) {
    await startInterviewPrep(chatId, prepMatch[1].trim());
    return;
  }

  const scheduleMatch = text.match(/^schedule\s+(.+)/i);
  if (scheduleMatch) {
    const company = scheduleMatch[1].trim();

    if (!isGoogleConnected(chatId)) {
      const manualSlots = [];
      const now = new Date();
      for (let i = 1; i <= 10 && manualSlots.length < 3; i += 1) {
        const day = new Date(now.getTime() + i * 24 * 60 * 60 * 1000);
        const dow = day.getDay();
        if (dow === 0 || dow === 6) continue;
        day.setHours(10, 0, 0, 0);
        manualSlots.push(
          day.toLocaleDateString("en-US", {
            weekday: "short",
            month: "short",
            day: "numeric"
          }) + " 10:00 AM"
        );
      }
      await bot.sendMessage(
        chatId,
        "âš ï¸ Calendar not connected.\nUse /connect to link Google.\n\n" +
        "You can share these sample slots manually:\n" +
        manualSlots.map((slot) => `â€¢ ${slot}`).join("\n")
      );
      return;
    }

    await bot.sendMessage(
      chatId,
      `ðŸ“… Checking your availability for ${company} interview...`
    );

    const slots = await getAvailableSlots(chatId, 7);
    if (!slots?.length) {
      await bot.sendMessage(
        chatId,
        "No free slots found next week.\nCheck your Google Calendar."
      );
      return;
    }

    session.pendingSchedule = {
      company,
      slots,
      step: "select_slots"
    };
    sessions.set(chatId, session);

    let msgText = `ðŸ“… Your availability for ${company} interview:\n\n`;
    slots.forEach((slot, i) => {
      msgText += `${i + 1}. ${slot.label}\n`;
    });
    msgText +=
      "\nReply with slot numbers to offer recruiter:\n" +
      "\"1 3 5\" â€” offer these slots\n" +
      "\"ALL\" â€” offer all slots";
    await bot.sendMessage(chatId, msgText);
    return;
  }

  const followupMatch = text.match(/^followup\s+(.+)/i);
  if (followupMatch) {
    if (!isWsOpen(session?.ws)) {
      await bot.sendMessage(chatId, "âš ï¸ Desktop not connected.\nOpen Chrome with FormPilot.");
      return;
    }
    const company = followupMatch[1].trim();
    const profile = session.profile || {};
    const data = await requestJobsFromExtension(chatId);
    const job = data?.jobs?.find((item) =>
      String(item.company || "").toLowerCase().includes(company.toLowerCase())
    );

    if (!job) {
      await bot.sendMessage(
        chatId,
        `No application found for "${company}".\n` +
        "Check /status for your apps."
      );
      return;
    }

    await bot.sendMessage(chatId, `âœï¸ Writing follow-up for ${job.company}...`);
    const followUpCount = Number(job.followUpCount || 0);
    const email = await generateFollowUpEmail(job, profile, followUpCount + 1);

    session.pendingFollowUp = {
      job,
      email,
      step: "confirm"
    };
    sessions.set(chatId, session);

    await bot.sendMessage(
      chatId,
      `ðŸ“§ Follow-up for ${job.company}:\n\n` +
      `Subject: ${email.subject}\n\n` +
      `${email.body}\n\n` +
      (isGoogleConnected(chatId)
        ? "Send via Gmail? (YES/edit)"
        : "Copy this email and send manually.\nUse /connect to enable auto-send.")
    );
    return;
  }

  const skipMatch = text.match(/^skip\s+(.+)/i);
  if (skipMatch) {
    await bot.sendMessage(chatId, `Skipped follow-up for ${skipMatch[1].trim()}.`);
    return;
  }

  const closeMatch = text.match(/^close\s+(.+)/i);
  if (closeMatch) {
    if (!isWsOpen(session?.ws)) {
      await bot.sendMessage(chatId, "âš ï¸ Desktop not connected.\nOpen Chrome with FormPilot.");
      return;
    }
    const company = closeMatch[1].trim();
    const data = await requestJobsFromExtension(chatId);
    const job = data?.jobs?.find((item) =>
      String(item.company || "").toLowerCase().includes(company.toLowerCase())
    );
    if (!job) {
      await bot.sendMessage(chatId, `No application found for "${company}".`);
      return;
    }
    const update = await updateJobStatusFromServer(chatId, job.id, "archived");
    if (!update?.ok) {
      await bot.sendMessage(chatId, "âš ï¸ Could not close this application right now.");
      return;
    }
    await bot.sendMessage(chatId, `ðŸ“¦ Marked ${job.company} as archived.`);
    return;
  }

  const thankMatch = text.match(/^thank(?:\s+you)?\s+(.+)/i);
  if (thankMatch) {
    if (!isWsOpen(session?.ws)) {
      await bot.sendMessage(chatId, "âš ï¸ Desktop not connected.\nOpen Chrome with FormPilot.");
      return;
    }
    const company = thankMatch[1].trim();
    const profile = session.profile || {};
    const data = await requestJobsFromExtension(chatId);
    const job = data?.jobs?.find((item) =>
      String(item.company || "").toLowerCase().includes(company.toLowerCase())
    );

    const name = [
      profile.firstName,
      profile.lastName
    ].filter(Boolean).join(" ") || "";

    const subject =
      `Thank you â€” Interview for ${job?.role || "the position"} at ${company}`;
    const body =
      "Hi Hiring Team,\n\n" +
      `Thank you for taking the time to speak with me today about the ${job?.role || "position"} at ${company}.\n\n` +
      "I enjoyed learning more about the role and the team. I remain very excited about this opportunity.\n\n" +
      "Please don't hesitate to reach out if you need any additional information.\n\n" +
      `Best regards,\n${name}`;

    await bot.sendMessage(
      chatId,
      "ðŸ“§ Thank you email:\n\n" +
      `Subject: ${subject}\n\n` +
      `${body}\n\n` +
      (isGoogleConnected(chatId) ? "Send via Gmail? (YES)" : "Copy and send manually.")
    );

    session.pendingThankYou = {
      company,
      subject,
      body,
      jobId: job?.id,
      to: String(job?.hiringEmail || "").trim()
    };
    sessions.set(chatId, session);
    return;
  }

  const urlMatch = text.match(/https?:\/\/[^\s]+/);
  const isUrl = Boolean(urlMatch);
  const interviewIntent = detectInterviewIntent(text);
  if (interviewIntent && !isUrl) {
    await startInterviewPrep(chatId, interviewIntent.company);
    return;
  }

  const jobQuery = await detectJobSearchIntent(text);
  const statusUpdate = parseStatusUpdate(text);

  if (statusUpdate && !jobQuery && !isUrl) {
    const statusSession = sessions.get(chatId) || {};
    if (!isWsOpen(statusSession.ws)) {
      await bot.sendMessage(
        chatId,
        "âš ï¸ Desktop not connected.\n" +
        "Open Chrome with FormPilot."
      );
      return;
    }

    const data = await requestJobsFromExtension(chatId);
    if (!data?.jobs?.length) {
      await bot.sendMessage(chatId, "No applications found to update.");
      return;
    }

    const companyLower = statusUpdate.company.toLowerCase();
    const match = data.jobs.find((job) =>
      String(job.company || "").toLowerCase().includes(companyLower)
    );

    if (!match) {
      await bot.sendMessage(
        chatId,
        `No application found for "${statusUpdate.company}".\n\n` +
        "Type /status to see all apps."
      );
      return;
    }

    const update = await updateJobStatusFromServer(
      chatId,
      match.id,
      statusUpdate.status
    );
    if (!update?.ok) {
      await bot.sendMessage(chatId, "âš ï¸ Could not update status right now.");
      return;
    }

    const emoji = {
      interviewing: "ðŸŽ¯",
      rejected: "âŒ",
      offer: "ðŸŽ‰",
      archived: "ðŸ“¦",
      applied: "ðŸ“¤"
    }[statusUpdate.status] || "âœ…";

    await bot.sendMessage(
      chatId,
      `${emoji} Updated!\n\n` +
      `${match.company} â€” ${match.role}\n` +
      `Status: ${statusUpdate.status}`
    );
    if (statusUpdate.status === "interviewing") {
      setTimeout(async () => {
        await bot.sendMessage(
          chatId,
          "ðŸ’¡ Send thank you email after your interview?\n\n" +
          `Type "thank ${match.company}" when interview is done.`
        );
      }, 2000);
    }
    return;
  }

  if (jobQuery) {
    const cooldown = checkSearchCooldown(chatId);
    if (!cooldown.allowed) {
      await bot.sendMessage(
        chatId,
        `Please wait ${cooldown.remaining}s before searching again.`
      );
      return;
    }

    const sessionForSearch = sessions.get(chatId) || {};
    await bot.sendMessage(
      chatId,
      `ðŸ” Searching for ${jobQuery.title || "matching"} jobs` +
      `${jobQuery.location ? ` in ${jobQuery.location}` : ""}...`
    );

    const jobs = await searchJobs(jobQuery);

    sessionForSearch.jobSearchResults = jobs;
    sessionForSearch.jobSearchQuery = jobQuery;
    sessionForSearch.awaitingJobSelection = true;
    sessions.set(chatId, sessionForSearch);

    const message = formatJobResults(jobs, jobQuery);
    await bot.sendMessage(chatId, message);
    return;
  }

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

app.post("/api/auth/verify", async (req, res) => {
  const pairCode = String(req.body?.pairCode || "").trim();
  if (!pairCode) {
    return res.status(400).json({
      error: "Pairing code required"
    });
  }

  let foundChatId = null;
  for (const [chatId, session] of sessions.entries()) {
    const currentCode = String(
      session?.pairCode || session?.code || ""
    ).toUpperCase();
    if (currentCode && currentCode === pairCode.toUpperCase()) {
      foundChatId = chatId;
      break;
    }
  }

  if (!foundChatId) {
    return res.status(401).json({
      error: "Invalid pairing code. Type /code in Telegram to get yours."
    });
  }

  const token = generateDashboardToken(foundChatId);
  res.json({
    token,
    chatId: foundChatId
  });
});

app.get("/api/dashboard/overview", requireDashboardAuth, async (req, res) => {
  const profileData = getDashboardProfilePayload(req.chatId);
  const jobsSnapshot = await getJobsSnapshotForDashboard(req.chatId);

  res.json({
    user: {
      chatId: profileData.chatId,
      name: profileData.name,
      email: String(profileData.profile?.email || "")
    },
    stats: jobsSnapshot.stats,
    recentApplications: jobsSnapshot.jobs.slice(0, 5),
    profileStrength: profileData.strength,
    connections: profileData.connections,
    resume: profileData.resume,
    sync: {
      ...profileData.sync,
      jobsSyncedAt: jobsSnapshot.syncedAt
    }
  });
});

app.get("/api/dashboard/applications", requireDashboardAuth, async (req, res) => {
  const jobsSnapshot = await getJobsSnapshotForDashboard(req.chatId);
  const session = sessions.get(req.chatId) || {};

  res.json({
    jobs: jobsSnapshot.jobs,
    stats: jobsSnapshot.stats,
    syncedAt: jobsSnapshot.syncedAt,
    extensionConnected: isWsOpen(session.ws)
  });
});

app.patch("/api/dashboard/applications/:id", requireDashboardAuth, async (req, res) => {
  const id = String(req.params?.id || "").trim();
  const status = String(req.body?.status || "").trim();

  if (!id || !status) {
    return res.status(400).json({
      error: "Application id and status are required"
    });
  }

  const session = sessions.get(req.chatId) || {};
  if (!isWsOpen(session.ws)) {
    queueJobStatusUpdate(session, { id, status });
    sessions.set(req.chatId, session);
    const jobsSnapshot = patchCachedJobStatus(req.chatId, id, status);
    return res.json({
      ok: true,
      queued: true,
      jobs: jobsSnapshot.jobs,
      stats: jobsSnapshot.stats,
      syncedAt: jobsSnapshot.syncedAt,
      message: "Extension is offline. Status change queued and will sync on reconnect."
    });
  }

  const result = await updateJobStatusInExtension(req.chatId, id, status);
  if (!result?.ok) {
    return res.status(500).json({
      error: "Could not update application status"
    });
  }

  const jobsSnapshot = await getJobsSnapshotForDashboard(req.chatId);
  res.json({
    ok: true,
    queued: false,
    jobs: jobsSnapshot.jobs,
    stats: jobsSnapshot.stats,
    syncedAt: jobsSnapshot.syncedAt
  });
});

app.get("/api/dashboard/profile", requireDashboardAuth, async (req, res) => {
  res.json(getDashboardProfilePayload(req.chatId));
});

app.put("/api/dashboard/profile", requireDashboardAuth, async (req, res) => {
  const patch = req.body?.profile && typeof req.body.profile === "object"
    ? req.body.profile
    : req.body;

  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    return res.status(400).json({
      error: "Profile payload must be an object"
    });
  }

  await updateProfileBatch(req.chatId, patch, {
    source: "dashboard"
  });
  res.json(getDashboardProfilePayload(req.chatId));
});

app.get("/api/dashboard/resume", requireDashboardAuth, async (req, res) => {
  const session = sessions.get(req.chatId) || {};
  res.json({
    resume: buildResumeStatus(session.resume),
    extensionConnected: isWsOpen(session.ws)
  });
});

app.post("/api/dashboard/resume", requireDashboardAuth, upload.single("resume"), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        error: "No file uploaded"
      });
    }

    const result = await processResumeUpload({
      chatId: req.chatId,
      filePath: req.file.path,
      originalName: req.file.originalname,
      notifyTelegram: false
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({
        error: result.error || "Could not process resume"
      });
    }

    res.json({
      ok: true,
      parsedSummary: result.parsedSummary,
      resume: result.resume
    });
  } catch (err) {
    console.error("[Resume] Dashboard upload error:", err.message);
    res.status(500).json({
      error: err.message
    });
  }
});

app.get("/api/dashboard/settings", requireDashboardAuth, async (req, res) => {
  const session = sessions.get(req.chatId) || {};
  const jobsSnapshot = normalizeJobsSnapshot(session.jobsSnapshot || {});

  res.json({
    pairCode: String(session.pairCode || ""),
    googleAuthUrl: getAuthUrl(req.chatId),
    connections: {
      ...buildDashboardConnections(req.chatId, session),
      dashboard: true
    },
    sync: {
      profileUpdatedAt: Number(session.profileUpdatedAt || 0) || null,
      resumeUpdatedAt: Number(session.resumeUpdatedAt || 0) || null,
      googleConnectedAt: Number(session.googleConnectedAt || 0) || null,
      jobsSyncedAt: jobsSnapshot.syncedAt
    }
  });
});

app.post("/upload-resume", upload.single("resume"), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        error: "No file uploaded"
      });
    }

    const chatId = String(req.body?.chatId || "");
    const result = await processResumeUpload({
      chatId,
      filePath: req.file.path,
      originalName: req.file.originalname,
      notifyTelegram: true
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({
        error: result.error
      });
    }

    res.json({
      success: true,
      parsed: result.parsedSummary,
      resume: result.resume
    });
  } catch (err) {
    console.error("[Resume] Upload error:", err.message);
    res.status(500).json({
      error: err.message
    });
  }
});

app.get("/auth/google/callback", async (req, res) => {
  const { code, state, error } = req.query || {};
  const chatId = String(state || "");

  if (error) {
    if (chatId) {
      await bot.sendMessage(
        chatId,
        "âŒ Google connection failed.\nPlease try /connect again."
      );
    }
    return res.send(`
      <html><body>
      <h2>Connection failed</h2>
      <p>${String(error)}</p>
      <p>Close this window and try again in Telegram.</p>
      </body></html>
    `);
  }

  if (!code || !chatId) {
    return res.status(400).send("Missing code or state");
  }

  try {
    const oauth2Client = createOAuthClient();
    if (!oauth2Client) {
      throw new Error("Google OAuth is not configured");
    }

    const tokenResponse = await oauth2Client.getToken(String(code));
    const tokens = tokenResponse?.tokens || null;
    if (!tokens) {
      throw new Error("No tokens returned by Google");
    }
    saveGoogleTokens(chatId, tokens);

    oauth2Client.setCredentials(tokens);
    const gmail = google.gmail({
      version: "v1",
      auth: oauth2Client
    });

    const profile = await gmail.users.getProfile({
      userId: "me"
    });
    const email = String(profile?.data?.emailAddress || "");

    const session = sessions.get(chatId) || {};
    session.gmailEmail = email;
    sessions.set(chatId, session);

    await bot.sendMessage(
      chatId,
      "âœ… Gmail connected!\n\n" +
      `ðŸ“§ ${email}\n\n` +
      "FormPilot can now:\n" +
      "â€¢ Send follow-up emails\n" +
      "â€¢ Detect interview invites\n" +
      "â€¢ Auto-reply with availability\n" +
      "â€¢ Book calendar events\n\n" +
      "Follow-ups will send automatically\n" +
      "7 days after each application."
    );

    res.send(`
      <html>
      <head>
        <style>
          body {
            font-family: Arial, sans-serif;
            display: flex;
            justify-content: center;
            align-items: center;
            height: 100vh;
            margin: 0;
            background: #f0f0f0;
          }
          .card {
            background: white;
            padding: 40px;
            border-radius: 12px;
            text-align: center;
            max-width: 400px;
          }
          .check {
            font-size: 60px;
            margin-bottom: 20px;
          }
          h2 { color: #333; }
          p { color: #666; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="check">âœ…</div>
          <h2>Gmail Connected!</h2>
          <p>${email}</p>
          <p>You can close this window and return to Telegram.</p>
        </div>
      </body>
      </html>
    `);
  } catch (err) {
    console.error("[OAuth] Error:", err.message);
    if (chatId) {
      await bot.sendMessage(
        chatId,
        `âŒ OAuth failed: ${err.message}\nPlease try /connect again.`
      );
    }
    res.status(500).send(`Authentication failed: ${err.message}`);
  }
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

let shuttingDown = false;

function flushRuntimeStateAndExit(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  try {
    runtimeStatePersistence.flush();
  } catch (err) {
    console.error('[StateStore] Flush failed:', err.message);
  }

  if (signal) {
    process.exit(0);
  }
}

process.on('beforeExit', () => {
  flushRuntimeStateAndExit();
});

process.on('exit', () => {
  flushRuntimeStateAndExit();
});

process.on('SIGINT', () => {
  flushRuntimeStateAndExit('SIGINT');
});

process.on('SIGTERM', () => {
  flushRuntimeStateAndExit('SIGTERM');
});

process.on('SIGUSR2', () => {
  flushRuntimeStateAndExit('SIGUSR2');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(
    `[Server] Listening on port ${PORT}`);
});


