import { BG_ACTIONS } from "./constants.js";

const aiCache = new Map();

function safeText(value) {
  return String(value ?? "").trim();
}

function buildCacheKey(field = {}) {
  return safeText(
    field.labelText ||
    field.label ||
    field.key ||
    field.placeholder ||
    field.name ||
    field.fieldId ||
    field.id
  ).toLowerCase();
}

function buildProfileContext(profile) {
  const f = profile?.fields && typeof profile.fields === "object"
    ? profile.fields
    : (profile || {});

  const lines = [];

  const first = safeText(f.firstName);
  const last = safeText(f.lastName);
  const full = safeText(f.fullName);
  if (full) {
    lines.push(`Name: ${full}`);
  } else if (first || last) {
    lines.push(`Name: ${`${first} ${last}`.trim()}`);
  }
  if (safeText(f.email)) lines.push(`Email: ${safeText(f.email)}`);
  if (safeText(f.currentTitle)) lines.push(`Current role: ${safeText(f.currentTitle)}`);
  if (safeText(f.currentCompany)) lines.push(`Current company: ${safeText(f.currentCompany)}`);
  if (safeText(f.yearsExperience)) lines.push(`Years of experience: ${safeText(f.yearsExperience)}`);
  if (safeText(f.desiredSalary)) lines.push(`Target salary: ${safeText(f.desiredSalary)}`);
  if (safeText(f.workAuthUS)) lines.push(`Work authorization: ${safeText(f.workAuthUS)}`);
  if (safeText(f.workModePreference)) lines.push(`Work preference: ${safeText(f.workModePreference)}`);
  if (safeText(f.relocate)) lines.push(`Open to relocation: ${safeText(f.relocate)}`);
  if (safeText(f.linkedin)) lines.push(`LinkedIn: ${safeText(f.linkedin)}`);

  if (Array.isArray(f.skills) && f.skills.length > 0) {
    const list = f.skills.map((s) => safeText(s)).filter(Boolean).slice(0, 20);
    if (list.length > 0) lines.push(`Skills: ${list.join(", ")}`);
  }

  if (Array.isArray(f.experience) && f.experience.length > 0) {
    f.experience.slice(0, 3).forEach((exp, i) => {
      lines.push(`Experience ${i + 1}:`);
      if (safeText(exp?.title)) lines.push(`  Title: ${safeText(exp.title)}`);
      if (safeText(exp?.company)) lines.push(`  Company: ${safeText(exp.company)}`);
      if (safeText(exp?.startDate) || safeText(exp?.endDate)) {
        lines.push(`  Period: ${safeText(exp?.startDate) || ""} - ${safeText(exp?.endDate) || "Present"}`);
      }
      if (safeText(exp?.description)) {
        lines.push(`  Description: ${safeText(exp.description).slice(0, 300)}`);
      } else if (safeText(exp?.summary)) {
        lines.push(`  Description: ${safeText(exp.summary).slice(0, 300)}`);
      }
    });
  }

  if (Array.isArray(f.education) && f.education.length > 0) {
    f.education.slice(0, 2).forEach((edu, i) => {
      lines.push(`Education ${i + 1}:`);
      if (safeText(edu?.degree)) lines.push(`  Degree: ${safeText(edu.degree)}`);
      if (safeText(edu?.school)) lines.push(`  School: ${safeText(edu.school)}`);
      if (safeText(edu?.graduationYear)) lines.push(`  Graduated: ${safeText(edu.graduationYear)}`);
    });
  }

  return lines.join("\n");
}

function buildFieldPrompt(field, profileContext, jobContext) {
  const fieldLabel = safeText(
    field?.labelText ||
    field?.label ||
    field?.placeholder ||
    field?.name ||
    field?.key ||
    field?.fieldId ||
    "Unknown field"
  );

  const fieldType = safeText(field?.type || "text");
  const rawMaxLen = Number(field?.maxLength ?? 0);
  const maxLength = Number.isFinite(rawMaxLen) && rawMaxLen > 0 ? rawMaxLen : 500;
  const isTextarea = fieldType === "textarea" || maxLength > 200;
  const optionList = Array.isArray(field?.options)
    ? field.options.map((o) => safeText(o)).filter(Boolean).slice(0, 20)
    : [];

  const jobTitle = safeText(jobContext?.title || jobContext?.role);
  const jobCompany = safeText(jobContext?.company);
  const jobDescription = safeText(jobContext?.description || jobContext?.pageText).slice(0, 400);

  const jobSection = jobTitle || jobCompany || jobDescription
    ? [
      "JOB BEING APPLIED TO:",
      `Title: ${jobTitle || "Unknown"}`,
      `Company: ${jobCompany || "Unknown"}`,
      jobDescription ? `Description: ${jobDescription}` : ""
    ].filter(Boolean).join("\n")
    : "";

  const optionsSection = optionList.length > 0
    ? `\nField options:\n${optionList.map((opt, idx) => `${idx + 1}. ${opt}`).join("\n")}`
    : "";

  return `You are helping fill a job application form field. Answer ONLY with the field value - no explanation, no preamble, no quotes.

CANDIDATE PROFILE:
${profileContext || "No profile context available."}
${jobSection ? `\n${jobSection}` : ""}

FIELD TO FILL:
Label: "${fieldLabel}"
Type: ${isTextarea ? "long text (textarea)" : "short text (input/select)"}
Max length: ${maxLength} characters${optionsSection}

RULES:
- Answer only with the value to fill
- ${isTextarea ? "Write 2-4 sentences, professional tone" : "Keep it short - under 100 characters"}
- Use first person ("I", "my", "I have")
- Be specific using the candidate's actual experience - do not be generic
- If you cannot answer from the profile, return exactly: __SKIP__
- Never make up facts not in the profile
- For salary fields: return just the number or range, e.g. "130000" or "120000-150000"
- For yes/no fields: return "Yes" or "No"
- For "how did you hear": return "LinkedIn" unless profile specifies otherwise

ANSWER:`;
}

function sanitizeAnswer(answer) {
  const text = safeText(answer);
  if (!text) return null;
  if (text === "__SKIP__") return null;
  if (text.startsWith("{") || text.startsWith("[")) return null;
  return text;
}

export async function resolveWithAI(field, profile, jobContext) {
  const cacheKey = buildCacheKey(field);
  if (cacheKey && aiCache.has(cacheKey)) {
    return aiCache.get(cacheKey);
  }

  const prompt = buildFieldPrompt(field, buildProfileContext(profile), jobContext);

  try {
    const res = await chrome.runtime.sendMessage({
      type: "FP_BG",
      action: BG_ACTIONS.AI_COMPLETE,
      payload: { prompt }
    });
    const confidence = Number(res?.result?.confidence ?? 0.7);
    if (Number.isFinite(confidence) && confidence < 0.5) {
      return null;
    }
    const answer = sanitizeAnswer(res?.result?.answer);
    if (answer && cacheKey) {
      aiCache.set(cacheKey, answer);
    }
    return answer;
  } catch {
    return null;
  }
}

export function clearAICache() {
  aiCache.clear();
}
