/**
 * aiClient.test.js
 * Tests for src/shared/aiClient.js
 * No real API calls — fetch is mocked.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { callAI, enhanceResumeWithAI, testAIConnection } from "../../src/shared/aiClient.js";

function mockFetch(text, status = 200) {
  const claude  = { content: [{ text }] };
  const openai  = { choices: [{ message: { content: text } }] };
  const gemini  = { candidates: [{ content: { parts: [{ text }] } }] };
  const ollama  = { response: text };

  global.fetch = vi.fn(async (url) => ({
    ok: status === 200,
    status,
    json: async () => {
      if (url.includes("anthropic"))   return claude;
      if (url.includes("openai"))      return openai;
      if (url.includes("googleapis"))  return gemini;
      if (url.includes("localhost"))   return ollama;
      return {};
    }
  }));
}

beforeEach(() => { vi.clearAllMocks(); });
afterEach(()  => { vi.restoreAllMocks(); });

// ── callAI ────────────────────────────────────────────────────────────────────

describe("callAI", () => {
  it("returns null when provider is 'none'", async () => {
    const r = await callAI("test", { aiProvider: "none" });
    expect(r).toBeNull();
  });

  it("returns null when settings are missing", async () => {
    const r = await callAI("test", null);
    expect(r).toBeNull();
  });

  it("parses a valid JSON response from Claude", async () => {
    mockFetch('{"answer":"Yes","confidence":0.9,"reasoning":"profile shows work auth"}');
    const r = await callAI("Are you authorized?", { aiProvider: "claude", apiKey: "sk-test" });
    expect(r).not.toBeNull();
    expect(r.answer).toBe("Yes");
    expect(r.confidence).toBe(0.9);
  });

  it("parses a valid JSON response from OpenAI", async () => {
    mockFetch('{"answer":"Remote","confidence":0.8,"reasoning":"preference set"}');
    const r = await callAI("Work preference?", { aiProvider: "openai", apiKey: "sk-test" });
    expect(r?.answer).toBe("Remote");
  });

  it("parses JSON inside markdown fences", async () => {
    mockFetch('```json\n{"answer":"5","confidence":0.7,"reasoning":"experience field"}\n```');
    const r = await callAI("Years of experience?", { aiProvider: "claude", apiKey: "sk-test" });
    expect(r?.answer).toBe("5");
  });

  it("returns null on API error (non-200)", async () => {
    mockFetch("", 401);
    const r = await callAI("test", { aiProvider: "claude", apiKey: "bad" });
    expect(r).toBeNull();
  });

  it("calls Gemini with x-goog-api-key header", async () => {
    mockFetch('{"answer":"ok","confidence":1,"reasoning":"test"}');
    await callAI("q?", { aiProvider: "gemini", apiKey: "GEMINI_KEY" });
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining("googleapis"),
      expect.objectContaining({
        headers: expect.objectContaining({ "x-goog-api-key": "GEMINI_KEY" })
      })
    );
  });

  it("calls Ollama at configured URL", async () => {
    mockFetch('{"answer":"ok","confidence":1,"reasoning":"test"}');
    await callAI("q?", { aiProvider: "ollama", ollamaUrl: "http://localhost:11434", ollamaModel: "llama3" });
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining("localhost:11434"),
      expect.any(Object)
    );
  });
});

// ── enhanceResumeWithAI ───────────────────────────────────────────────────────

describe("enhanceResumeWithAI", () => {
  it("returns null when provider is 'none'", async () => {
    const r = await enhanceResumeWithAI("resume text", { aiProvider: "none" });
    expect(r).toBeNull();
  });

  it("returns parsed object on success", async () => {
    mockFetch('{"firstName":"Jane","lastName":"Smith","email":"jane@example.com"}');
    const r = await enhanceResumeWithAI("Jane Smith\njane@example.com", { aiProvider: "claude", apiKey: "sk-test" });
    expect(r?.firstName).toBe("Jane");
    expect(r?.email).toBe("jane@example.com");
  });

  it("truncates resume text to 3000 chars", async () => {
    mockFetch('{"firstName":"Test"}');
    const longText = "x".repeat(5000);
    await enhanceResumeWithAI(longText, { aiProvider: "claude", apiKey: "sk-test" });
    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    const prompt = body.messages?.[0]?.content || body.contents?.[0]?.parts?.[0]?.text || body.prompt || "";
    expect(prompt.length).toBeLessThan(4500); // prompt overhead + 3000 chars
  });
});

// ── testAIConnection ──────────────────────────────────────────────────────────

describe("testAIConnection", () => {
  it("returns ok:false when provider is 'none'", async () => {
    const r = await testAIConnection({ aiProvider: "none" });
    expect(r.ok).toBe(false);
  });

  it("returns ok:true when AI call succeeds", async () => {
    mockFetch('{"answer":"OK","confidence":1,"reasoning":"test"}');
    const r = await testAIConnection({ aiProvider: "claude", apiKey: "sk-test" });
    expect(r.ok).toBe(true);
  });

  it("returns ok:false when AI call fails", async () => {
    mockFetch("", 500);
    const r = await testAIConnection({ aiProvider: "openai", apiKey: "bad" });
    expect(r.ok).toBe(false);
  });
});
