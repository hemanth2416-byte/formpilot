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
const CLAUDE_API_KEY = process.env.CLAUDE_API_KEY ||
  process.env.ANTHROPIC_API_KEY || '';
const CLAUDE_MODEL = process.env.CLAUDE_MODEL ||
  'claude-3-5-haiku-latest';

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

function buildPageSummary(payload = {}) {
  if (payload.reportText) {
    return String(payload.reportText).trim();
  }
  const filled = normalizeFilledFields(payload.filled || []);
  const skipped = normalizeSkippedFields(payload.skipped || []);
  const companyName = String(payload.companyName || "").trim();
  const pageTitle = String(payload.pageTitle || "").trim();
  const pageNumber = Number(payload.pageNumber || 0);
  const autoAdvancing = Boolean(payload.autoAdvancing || payload.autoAdvanced);

  let text = "";
  if (companyName) {
    text += `\uD83D\uDCCB ${companyName}\n`;
  } else if (pageTitle) {
    text += `\uD83D\uDCCB ${pageTitle}\n`;
  }
  if (pageNumber > 1) {
    text += `Page ${pageNumber}\n`;
  }
  text += "\n";

  if (filled.length > 0) {
    filled.forEach((field) => {
      const val = String(field.value || "").slice(0, 30);
      text += `\u2705 ${field.label}: ${val}\n`;
    });
  } else {
    text += "No fields were filled on this page.\n";
  }

  if (autoAdvancing) {
    text += "\n\u23ED Moving to next page...\n";
  }
  if (skipped.length > 0) {
    const pending = skipped.slice(0, 3).map((field) => field.label).join(", ");
    text += `\nNeed input: ${pending}`;
  }
  return text.trim();
}

async function callAI(prompt) {
  if (!CLAUDE_API_KEY) return "";
  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": CLAUDE_API_KEY,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json"
      },
      body: JSON.stringify({
        model: CLAUDE_MODEL,
        max_tokens: 120,
        temperature: 0.2,
        messages: [{ role: "user", content: String(prompt || "") }]
      })
    });
    if (!response.ok) return "";
    const data = await response.json();
    const out = Array.isArray(data?.content)
      ? data.content
        .map((part) => String(part?.text || "").trim())
        .filter(Boolean)
        .join(" ")
      : "";
    return out.trim();
  } catch (err) {
    console.warn("[AI] question generation failed:", err?.message || err);
    return "";
  }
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
For yes/no fields, add (Yes/No).
For dropdowns, list 2-3 key options.

Examples:
- "Adobe is asking if you've worked there before. Have you? (Yes/No)"
- "How did you hear about this role at Stripe? Options: LinkedIn, Job Board, Referral, Other"
- "What salary are you expecting for this role at Google?"

Return ONLY the question, nothing else.
  `.trim();

  const response = await callAI(prompt);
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
    msg += `- ${f.label}: ${val}\n`;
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
  sessions.set(chatId, session);

  const summaryText = buildPageSummary({
    ...msg,
    companyName,
    filled,
    skipped
  });
  if (summaryText) {
    await bot.sendMessage(chatId, summaryText);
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
    sendWs(session.ws, {
      type: "UPDATE_FIELD",
      instruction: text
    });
    await bot.sendMessage(chatId,
      "Updating... reply YES when ready");
    return;
  }

  if (pendingQuestions.has(chatId)) {
    const pending = pendingQuestions.get(chatId);
    pendingQuestions.delete(chatId);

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
      sendWs(session.ws, { type: "OPEN_AND_FILL", url });
      await bot.sendMessage(chatId, "Opening on desktop. Filling automatically.");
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
