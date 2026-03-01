// Load .env file if it exists (local dev only).
// Railway injects variables directly via environment.
try {
  require("dotenv").config();
} catch (e) {
  console.log("[Config] No dotenv, using system env vars");
}

// Read configuration only after dotenv load attempt.
const PORT = process.env.PORT || 3000;
const SERVER_URL = process.env.SERVER_URL || "";

function firstNonEmptyEnv(keys) {
  for (const key of keys) {
    const raw = process.env[key];
    if (typeof raw === "string" && raw.trim()) {
      return { key, value: raw.trim() };
    }
  }
  return { key: "", value: "" };
}

const tokenKeys = [
  "BOT_TOKEN",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_TOKEN",
  "TG_BOT_TOKEN",
  "FORMPILOT_BOT_TOKEN",
  "TOKEN"
];

let { key: BOT_TOKEN_SOURCE, value: BOT_TOKEN } = firstNonEmptyEnv(tokenKeys);
if (!BOT_TOKEN) {
  const discovered = Object.entries(process.env).find(([k, v]) => {
    const name = String(k || "").toLowerCase();
    return /bot.*token|telegram.*token|tg.*token/.test(name) && String(v || "").trim();
  });
  if (discovered) {
    BOT_TOKEN_SOURCE = discovered[0];
    BOT_TOKEN = String(discovered[1]).trim();
  }
}

// Remove accidental wrapping quotes from copied secrets.
BOT_TOKEN = BOT_TOKEN.replace(/^['"]|['"]$/g, "");

console.log("[Config] PORT:", PORT);
console.log("[Config] BOT_TOKEN length:", BOT_TOKEN.length);
console.log("[Config] BOT_TOKEN source:", BOT_TOKEN_SOURCE || "(not found)");
if (SERVER_URL) {
  console.log("[Config] SERVER_URL:", SERVER_URL);
}

if (!BOT_TOKEN) {
  console.error("[FATAL] Telegram bot token missing");
  console.error("Checked keys:", tokenKeys.join(", "));
  console.error(
    "Env keys:",
    Object.keys(process.env)
      .filter((k) => !k.toLowerCase().includes("npm"))
      .join(", ")
  );
  process.exit(1);
}

const express = require("express");
const { WebSocketServer } = require("ws");
const TelegramBot = require("node-telegram-bot-api");
const http = require("http");

const app = express();
app.use(express.json());

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

// Create bot with confirmed token.
const bot = new TelegramBot(BOT_TOKEN, { polling: true });
console.log("[Bot] Starting with token:", `${BOT_TOKEN.substring(0, 15)}...`);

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

async function askField(chatId, field, profile) {
  const label = field?.label || field?.key || "this field";
  const questions = {
    linkedin: "What is your LinkedIn URL?",
    github: "What is your GitHub URL?",
    portfolio: "Do you have a portfolio URL?",
    hearAboutUs: "How did you hear about this role?",
    fieldOfStudy: "What did you study in college?",
    desiredSalary: "What is your salary expectation?",
    availableStartDate: "When can you start?",
    noticePeriod: "What is your notice period?"
  };
  const question = questions[field?.key] || `What is your ${label}?`;
  pendingQuestions.set(chatId, { field, askedAt: Date.now(), profile: profile || {} });
  await bot.sendMessage(chatId, question);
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
          const cId = String(msg.chatId || "").trim();
          if (!cId) return;
          sessionChatId = cId;
          const session = sessions.get(cId) || {};
          session.ws = ws;
          session.connectedAt = new Date().toISOString();
          sessions.set(cId, session);
          sendWs(ws, { type: "RECONNECTED" });
          break;
        }

        case "FILL_COMPLETE": {
          if (!sessionChatId) return;

          const filled = Array.isArray(msg.filled) ? msg.filled : [];
          const skipped = Array.isArray(msg.skipped) ? msg.skipped : [];
          const aiCount = Number(msg.aiCount || 0);
          const resumeUploaded = Boolean(msg.resumeUploaded);
          const pageTitle = String(msg.pageTitle || "").trim();

          let text = "";
          if (pageTitle) {
            text += `${pageTitle}\n\n`;
          }

          if (filled.length > 0) {
            const mins = Math.max(1, Math.round(filled.length * 0.4));
            text +=
              `Filled ${filled.length} fields\n` +
              `${Math.max(0, filled.length - aiCount)} from profile\n` +
              `${aiCount} by AI\n`;
            if (resumeUploaded) {
              text += "Resume uploaded\n";
            }
            text += `Saved about ${mins} minutes\n`;
          } else {
            text += "No fields filled\n";
          }

          const answerable = skipped.filter((f) => {
            const reason = String(f?.reason || "").toLowerCase();
            return reason === "not_in_profile";
          });

          if (answerable.length > 0) {
            text += "\nStill need:\n";
            answerable.slice(0, 3).forEach((f) => {
              text += `- ${f?.label || f?.key || "field"}\n`;
            });
            await bot.sendMessage(sessionChatId, text);
            await askField(
              sessionChatId,
              answerable[0],
              (sessions.get(sessionChatId) || {}).profile
            );
            return;
          }

          if (filled.length > 0) {
            text += "\nForm complete. Review and click Submit.";
          }

          await bot.sendMessage(sessionChatId, text);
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
  const session = sessions.get(chatId);
  if (!isWsOpen(session?.ws)) {
    await bot.sendMessage(chatId, "Desktop not connected. Open Chrome with FormPilot.");
    return;
  }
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

  const session = sessions.get(chatId);

  if (pendingQuestions.has(chatId)) {
    const { field } = pendingQuestions.get(chatId);
    pendingQuestions.delete(chatId);
    if (isWsOpen(session?.ws)) {
      sendWs(session.ws, {
        type: "SAVE_AND_FILL",
        key: field.key || field.fieldKey,
        value: text
      });
      await bot.sendMessage(chatId, "Got it. Filling now...");
    } else {
      await bot.sendMessage(chatId, "Desktop not connected.");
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
      sendWs(session.ws, {
        type: "SAVE_AND_FILL",
        key,
        value: fieldUpdate[2].trim()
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

app.get("/", (req, res) => {
  res.json({
    status: "ok",
    service: "FormPilot Server",
    sessions: sessions.size,
    botActive: !!bot,
    uptime: Math.floor(process.uptime())
  });
});

app.get("/ping", (req, res) => {
  res.json({ ok: true, ts: Date.now() });
});

server.listen(PORT, () => {
  console.log(`[Server] Running on port ${PORT}`);
  console.log("[Bot] @FormPilotAssistBot active");
});
