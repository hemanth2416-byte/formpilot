/**
 * aiClient.js — Multi-provider AI client for FormPilot.
 * Supported providers: claude | openai | gemini | ollama | none
 * NEVER import from content scripts — API keys must stay in background.
 * All responses normalised to: { answer, confidence, reasoning } | null
 */

async function callClaude(prompt, apiKey) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: "claude-haiku-4-5-20251001", max_tokens: 256, messages: [{ role: "user", content: prompt }] })
  });
  if (!r.ok) throw new Error(`Claude API ${r.status}`);
  const d = await r.json();
  return d?.content?.[0]?.text ?? null;
}

async function callOpenAI(prompt, apiKey) {
  const r = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Authorization": `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ model: "gpt-4o-mini", max_tokens: 256, messages: [{ role: "user", content: prompt }] })
  });
  if (!r.ok) throw new Error(`OpenAI API ${r.status}`);
  const d = await r.json();
  return d?.choices?.[0]?.message?.content ?? null;
}

async function callGemini(prompt, apiKey) {
  const models = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-1.5-flash"];
  const errors = [];

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const r = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 256 } })
    });

    if (r.ok) {
      const d = await r.json();
      const parts = d?.candidates?.[0]?.content?.parts || [];
      const text = parts
        .map((p) => (typeof p?.text === "string" ? p.text : ""))
        .join("")
        .trim();
      if (text) return text;
      const blockReason = d?.promptFeedback?.blockReason;
      if (blockReason) throw new Error(`Gemini blocked prompt: ${blockReason}`);
      return null;
    }

    let detail = "";
    try {
      const d = await r.json();
      detail = d?.error?.message || "";
    } catch {
      try {
        detail = await r.text();
      } catch {
        detail = "";
      }
    }

    errors.push(`${model}: ${r.status}${detail ? ` ${detail}` : ""}`);
    // If auth or permission is wrong, no need to try additional models.
    if (r.status === 401 || r.status === 403) break;
  }

  throw new Error(`Gemini API failed (${errors.join(" | ")})`);
}

async function callOllama(prompt, baseUrl, model) {
  const r = await fetch(`${baseUrl.replace(/\/$/, "")}/api/generate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, prompt, stream: false })
  });
  if (!r.ok) throw new Error(`Ollama ${r.status}`);
  const d = await r.json();
  return d?.response ?? null;
}

function parseAIResponse(raw) {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");
  const tryParse = (s) => {
    try {
      const p = JSON.parse(s);
      if (typeof p === "object" && p !== null) {
        return { answer: p.answer ?? null, confidence: typeof p.confidence === "number" ? p.confidence : 0.5, reasoning: String(p.reasoning || "") };
      }
    } catch { return null; }
    return null;
  };
  const parsed =
    tryParse(cleaned) ||
    (() => {
      const m = cleaned.match(/\{[\s\S]*\}/);
      return m ? tryParse(m[0]) : null;
    })();

  // Chat-style prompts may return plain text instead of JSON.
  // Treat that as a valid answer so callers (AI_CHAT) still work.
  if (parsed) return parsed;
  if (cleaned) {
    return { answer: cleaned, confidence: 0.7, reasoning: "plain-text fallback" };
  }
  return null;
}

async function _rawCall(prompt, settings) {
  switch (settings.aiProvider) {
    case "claude":  return callClaude(prompt, settings.apiKey || "");
    case "openai":  return callOpenAI(prompt, settings.apiKey || "");
    case "gemini":  return callGemini(prompt, settings.apiKey || "");
    case "ollama":  return callOllama(prompt, settings.ollamaUrl || "http://localhost:11434", settings.ollamaModel || "llama3");
    default: return null;
  }
}

export async function callAI(prompt, settings) {
  if (!settings?.aiProvider || settings.aiProvider === "none") return null;
  try { return parseAIResponse(await _rawCall(prompt, settings)); }
  catch (err) { console.error("[FormPilot AI]", err.message); return null; }
}

export async function enhanceResumeWithAI(text, settings) {
  if (!settings?.aiProvider || settings.aiProvider === "none") return null;
  const prompt = `Extract structured data from this resume. Return ONLY valid JSON:\n{"firstName":"","lastName":"","email":"","phone":"","currentTitle":"","currentCompany":"","city":"","state":"","linkedin":"","github":"","website":"","yearsExperience":"","highestDegree":"","university":"","skills":[]}\n\nResume text:\n${text.slice(0, 3000)}`;
  try {
    const raw = await _rawCall(prompt, settings);
    if (!raw) return null;
    const cleaned = raw.trim().replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");
    try { return JSON.parse(cleaned); } catch { const m = cleaned.match(/\{[\s\S]*\}/); return m ? JSON.parse(m[0]) : null; }
  } catch (err) { console.error("[FormPilot AI resume]", err.message); return null; }
}

export async function testAIConnection(settings) {
  if (!settings?.aiProvider || settings.aiProvider === "none") return { ok: false, error: "No provider configured" };
  try {
    // Connection test should verify provider reachability/auth first,
    // not strict response parsing.
    await _rawCall("Reply with OK", settings);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || "Unknown connection error" };
  }
}
