/**
 * coverLetter.js
 * Pure helpers for cover-letter prompt generation and page context extraction.
 */

const MAX_PAGE_TEXT = 2000;
const MAX_EXP_ITEMS = 3;
const MAX_SKILLS = 8;

function safeStr(v) {
  return String(v ?? "").trim();
}

function firstNonEmpty(...vals) {
  for (const v of vals) {
    const s = safeStr(v);
    if (s) return s;
  }
  return "";
}

function summarizeExperience(experience) {
  if (!Array.isArray(experience) || experience.length === 0) return "No specific experience entries provided.";
  const parts = [];
  for (const item of experience.slice(0, MAX_EXP_ITEMS)) {
    const title = firstNonEmpty(item?.title, item?.role, "Role");
    const company = firstNonEmpty(item?.company, item?.employer, "Company");
    const years = firstNonEmpty(item?.years, item?.dateRange);
    const summary = safeStr(item?.summary).slice(0, 220);
    parts.push(`- ${title} at ${company}${years ? ` (${years})` : ""}${summary ? `: ${summary}` : ""}`);
  }
  return parts.join("\n");
}

function topSkills(skills) {
  if (!Array.isArray(skills) || skills.length === 0) return "No skills listed.";
  return skills.slice(0, MAX_SKILLS).map((s) => safeStr(s)).filter(Boolean).join(", ") || "No skills listed.";
}

export function buildCoverLetterPrompt(profile = {}, jobContext = {}) {
  profile = profile || {};
  jobContext = jobContext || {};
  const firstName = safeStr(profile.firstName);
  const lastName = safeStr(profile.lastName);
  const fullName = [firstName, lastName].filter(Boolean).join(" ").trim() || "Candidate";
  const currentTitle = safeStr(profile.currentTitle) || "professional";
  const currentCompany = safeStr(profile.currentCompany) || "current company";
  const yearsExperience = safeStr(profile.yearsExperience) || "several";
  const company = safeStr(jobContext.company) || "the company";
  const role = safeStr(jobContext.role) || "this role";
  const pageText = safeStr(jobContext.pageText).slice(0, MAX_PAGE_TEXT);

  const prompt =
`Write a tailored cover letter in English for a job application.

Applicant profile:
- Name: ${fullName}
- Current title: ${currentTitle}
- Current company: ${currentCompany}
- Years of experience: ${yearsExperience}
- Skills: ${topSkills(profile.skills)}
- Experience highlights:
${summarizeExperience(profile.experience)}

Job context:
- Company: ${company}
- Role: ${role}
- Job description excerpt:
${pageText || "No job description text available."}

Output requirements:
1) Exactly 3 paragraphs, under 300 words total.
2) Paragraph 1: why this role and company.
3) Paragraph 2: most relevant experience from the profile above.
4) Paragraph 3: strong close with enthusiasm and fit.
5) Tone: professional but human.
6) Do not start with "Dear Sir/Madam".
7) Use "Dear Hiring Manager" as the greeting when no contact name is provided.
8) Include concrete numbers/outcomes from experience summaries when available.
9) Return only the final cover letter text.`;

  return prompt.slice(0, 6000);
}

export function extractJobContext() {
  try {
    const title = safeStr(document?.title);
    const h1 = safeStr(document?.querySelector?.("h1")?.innerText || document?.querySelector?.("h1")?.textContent);
    const bodyText = safeStr(document?.body?.innerText).slice(0, MAX_PAGE_TEXT);

    let company = "";
    const companyPatterns = [
      /^Jobs at\s+(.+)$/i,
      /^(.+?)\s*-\s*Careers$/i,
      /^Apply to\s+(.+)$/i,
      /^(.+?)\s*\|\s*Apply$/i
    ];
    for (const re of companyPatterns) {
      const m = title.match(re);
      if (m?.[1]) {
        company = safeStr(m[1]);
        break;
      }
    }

    const role = h1 || title || "";
    return {
      company: company || "",
      role: safeStr(role),
      pageText: bodyText || ""
    };
  } catch {
    return { company: "", role: "", pageText: "" };
  }
}

export function buildFallbackCoverLetter(profile = {}, jobContext = {}) {
  profile = profile || {};
  jobContext = jobContext || {};
  const firstName = safeStr(profile.firstName) || "Applicant";
  const lastName = safeStr(profile.lastName) || "";
  const fullName = `${firstName}${lastName ? ` ${lastName}` : ""}`.trim();
  const role = safeStr(jobContext.role) || "this position";
  const company = safeStr(jobContext.company) || "your company";
  const yearsExperience = safeStr(profile.yearsExperience) || "several";
  const currentTitle = safeStr(profile.currentTitle) || "professional";
  const skills = Array.isArray(profile.skills)
    ? profile.skills.map((s) => safeStr(s)).filter(Boolean).slice(0, 3)
    : [];
  const top3Skills = skills.length ? skills.join(", ") : "relevant skills and practical experience";

  const latest = Array.isArray(profile.experience) ? profile.experience[0] : null;
  const latestCompany = firstNonEmpty(latest?.company, latest?.employer, profile.currentCompany, "my current company");
  const latestSummaryRaw = safeStr(latest?.summary).slice(0, 150);
  const latestSummary = latestSummaryRaw || "I delivered measurable results and improved outcomes for my team.";

  return `Dear Hiring Manager,

I am excited to apply for the ${role} position at ${company}. With ${yearsExperience} years of experience as a ${currentTitle}, I bring ${top3Skills} to help your team succeed.

In my most recent role at ${latestCompany}, ${latestSummary}

I would welcome the opportunity to discuss how my background aligns with your needs. Thank you for your consideration.

Sincerely,
${fullName}`;
}
