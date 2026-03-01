/**
 * Regex/heuristic resume parser used by onboarding + dashboard parse flow.
 * Returns stable keys for top-level profile fields and structured sections.
 */

const ROLE_KEYWORDS = [
  "engineer", "manager", "designer", "analyst", "architect",
  "scientist", "specialist", "consultant", "director", "lead",
  "executive", "officer", "vp", "cto", "ceo", "developer"
];

export function parseResumeText(text) {
  if (!text || typeof text !== "string") return _emptyResult();

  const raw = String(text).replace(/\r/g, "\n");
  const lines = raw
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const { city, state } = _extractHomeLocation(lines);
  const linkedin = _extractLinkedIn(raw);
  const github = _extractGitHub(raw);
  const website = _extractWebsite(raw, { linkedin, github });

  const parsed = {
    ..._emptyResult(),
    email: raw.match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/)?.[0] ?? "",
    phone: _extractPhone(raw),
    linkedin,
    github,
    website,
    currentTitle: _extractTitle(raw),
    currentCompany: _extractCompany(raw),
    city,
    state,
    locationCity: city,
    locationState: state
  };

  const name = _extractName(lines, raw);
  if (name) {
    const parts = name.split(/\s+/);
    parsed.firstName = parts[0] || "";
    parsed.lastName = parts.slice(1).join(" ");
  }

  parsed.skills = _extractSkills(raw, lines);
  parsed.education = _extractEducation(lines);
  parsed.experience = _extractExperience(lines);
  parsed.yearsExperience = _estimateYearsExperience(parsed.experience);
  parsed.highestDegree = parsed.education[0]?.degree || "";
  parsed.university = parsed.education[0]?.school || "";

  if (parsed.experience.length > 0) {
    parsed.currentTitle = parsed.experience[0].title || parsed.currentTitle;
    parsed.currentCompany = parsed.experience[0].company || parsed.currentCompany;
  }

  return parsed;
}

export async function extractTextFromPDF(file) {
  const root = typeof window !== "undefined" ? window : undefined;
  const pdfjs = root?.["pdfjs-dist/build/pdf"] || root?.pdfjsLib;
  if (!pdfjs) {
    console.error("[FP] PDF.js not loaded");
    throw new Error("PDF reader unavailable");
  }

  try {
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjs.getDocument({ data: arrayBuffer }).promise;
    let text = "";
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const pageText = content.items.map((item) => item.str).join(" ");
      text += `${pageText}\n`;
    }
    return text;
  } catch (err) {
    console.error("[FP] PDF parse error:", err);
    throw err;
  }
}

function _emptyResult() {
  return {
    email: "",
    phone: "",
    linkedin: "",
    github: "",
    website: "",
    firstName: "",
    lastName: "",
    currentTitle: "",
    currentCompany: "",
    city: "",
    state: "",
    locationCity: "",
    locationState: "",
    yearsExperience: "",
    highestDegree: "",
    university: "",
    skills: [],
    education: [],
    experience: []
  };
}

function _extractPhone(text) {
  const m = text.match(
    /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b|\b\d{10}\b/
  );
  return m?.[0] || "";
}

function _extractLinkedIn(text) {
  const m =
    text.match(/https?:\/\/(?:www\.)?linkedin\.com\/in\/[\w-]+/i) ||
    text.match(/linkedin\.com\/in\/[\w-]+/i);
  return m?.[0] || "";
}

function _extractGitHub(text) {
  const m =
    text.match(/https?:\/\/(?:www\.)?github\.com\/[\w-]+/i) ||
    text.match(/github\.com\/[\w-]+/i);
  return m?.[0] || "";
}

function _extractWebsite(text, skip = {}) {
  const urls = text.match(/https?:\/\/[^\s)]+/gi) || [];
  for (const url of urls) {
    const u = url.replace(/[),.;]+$/, "");
    if (
      !u.toLowerCase().includes("linkedin.com/in/") &&
      !u.toLowerCase().includes("github.com/") &&
      u !== skip.linkedin &&
      u !== skip.github
    ) {
      return u;
    }
  }
  const labeled = text.match(/(?:portfolio|website)\s*:?\s*(https?:\/\/[^\s)]+)/i);
  return labeled?.[1] || "";
}

function _extractTitle(text) {
  const match = text.match(
    /\b(?:Senior|Junior|Lead|Staff|Principal|Associate)?\s*(?:Software|Product|Data|UX|UI|Frontend|Backend|Full.?Stack|DevOps|Platform|Machine\s?Learning|ML|QA|Test)?\s*(?:Engineer|Developer|Designer|Manager|Analyst|Architect|Scientist|Specialist|Director|Consultant)\b/i
  );
  return match?.[0]?.trim() || "";
}

function _extractCompany(text) {
  const byAt = text.match(/\bat\s+([A-Z][A-Za-z0-9\s&.,-]{1,80})(?:\s*[|\n]|$)/);
  if (byAt?.[1]) {
    const cleaned = _sanitizeCompany(byAt[1]);
    if (cleaned) return cleaned;
  }
  const byRole = text.match(/\b(?:Engineer|Developer|Manager|Designer)\s+[-|@]\s+([A-Z][A-Za-z0-9\s&.,-]{1,80})/);
  return _sanitizeCompany(byRole?.[1] || "");
}

function _extractCityState(text) {
  const m = text.match(/([A-Z][A-Za-z.\s]+),\s*([A-Z]{2})\b/);
  return { city: m?.[1]?.trim() || "", state: m?.[2] || "" };
}

function _extractHomeLocation(lines) {
  const headLines = Array.isArray(lines) ? lines.slice(0, 15) : [];
  if (headLines.length === 0) return { city: "", state: "" };

  const contactSection = [];
  for (const rawLine of headLines) {
    const line = String(rawLine || "").trim();
    if (!line) continue;
    if (_isExperienceHeader(line)) break;
    if (_looksLikeExperienceEntry(line)) break;
    contactSection.push(line);
  }

  for (const line of contactSection) {
    const loc = _extractCityState(line);
    if (loc.city && loc.state) {
      return loc;
    }
  }
  return { city: "", state: "" };
}

function _isExperienceHeader(line) {
  return /^(professional experience|work experience|employment|experience)\b[:\-]?$/i.test(
    String(line || "").trim()
  );
}

function _looksLikeExperienceEntry(line) {
  const text = String(line || "").trim();
  if (!text) return false;
  const loc = _extractCityState(text);
  if (!loc.city || !loc.state) return false;

  if (_hasDateRange(text)) return true;
  if (/\b(?:present|current)\b/i.test(text) && /\b\d{4}\b/.test(text)) return true;
  if (/[–—-]/.test(text) && /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/i.test(text) && /\b\d{4}\b/.test(text)) {
    return true;
  }
  return false;
}

function _extractName(lines, raw = "") {
  const suffixRe = /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/i;
  const tokenRe = /^[A-Z][A-Za-z]*(?:[-'][A-Za-z]+)*$/;
  const tokenUpperRe = /^[A-Z]+(?:[-'][A-Z]+)*$/;

  for (const rawLine of lines.slice(0, 10)) {
    const line = String(rawLine || "").trim();
    if (!line) continue;
    if (/@|\||â€¢|http|\.com|\d/i.test(line)) continue;

    const words = line.split(/\s+/).filter(Boolean);
    if (words.length < 2 || words.length > 4) continue;

    let valid = true;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const isLast = i === words.length - 1;
      if (isLast && suffixRe.test(w)) continue;
      if (!tokenRe.test(w) && !tokenUpperRe.test(w)) {
        valid = false;
        break;
      }
    }
    if (valid && !_hasRoleKeyword(line)) return _toNameCase(line);
  }

  const head = String(raw || "").replace(/\s+/g, " ").slice(0, 180).trim();
  if (head) {
    const m = head.match(/^([A-Z][A-Za-z'-]{1,30}|[A-Z]{2,30})\s+([A-Z][A-Za-z'-]{1,30}|[A-Z]{2,30})(?:\s+([A-Z][A-Za-z'-]{1,30}|[A-Z]{2,30}))?/);
    if (m) {
      const candidate = [m[1], m[2], m[3]].filter(Boolean).join(" ");
      if (!_hasRoleKeyword(candidate) && !/^(professional|experience|summary)$/i.test(candidate)) {
        return _toNameCase(candidate);
      }
    }
  }
  return "";
}

function _toNameCase(name) {
  return String(name || "")
    .split(/\s+/)
    .map((part) => _toNamePartCase(part))
    .join(" ")
    .trim();
}

function _toNamePartCase(part) {
  if (!part) return "";
  const chunks = String(part).split(/([-'])/);
  return chunks
    .map((chunk) => {
      if (!chunk || chunk === "-" || chunk === "'") return chunk;
      const hasInnerLower = /[a-z]/.test(chunk.slice(1));
      if (hasInnerLower) return chunk.charAt(0).toUpperCase() + chunk.slice(1);
      const lower = chunk.toLowerCase();
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join("");
}

function _sanitizeCompany(value) {
  const c = String(value || "").replace(/\s+/g, " ").trim();
  if (!c) return "";
  if (c.length > 60) return "";
  if (c.split(/\s+/).length > 6) return "";
  if (_hasRoleKeyword(c)) return "";
  return c;
}

function _extractSectionLines(lines, names) {
  const headerRe = new RegExp(`^(${names.join("|")})\\b[:\\-]?$`, "i");
  const start = lines.findIndex((l) => headerRe.test(l));
  if (start < 0) return [];
  const out = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (_isSectionTerminator(line)) break;
    out.push(line);
  }
  return out;
}

function _isSectionTerminator(line) {
  const l = String(line || "").trim();
  if (!l) return false;
  const isAllCaps = /^[A-Z0-9\s/&-]{2,}$/.test(l) && l === l.toUpperCase();
  if (!isAllCaps) return false;
  if (/\d/.test(l)) return false;
  if (_hasRoleKeyword(l)) return false;
  return true;
}

function _extractSkills(text, lines) {
  const skills = new Set();
  const srcLines = Array.isArray(lines) && lines.length
    ? lines
    : String(text || "").split("\n").map((l) => l.trim());

  const skillsSectionHeaders = [
    /^technical skills\b/i,
    /^skills\b/i,
    /^core competencies\b/i,
    /^technologies\b/i,
    /^tech stack\b/i,
    /^tools\b/i,
    /^proficiencies\b/i
  ];
  const sectionEndHeaders = [
    /^(professional |work )?experience\b/i,
    /^employment\b/i,
    /^education\b/i,
    /^projects\b/i,
    /^certifications\b/i,
    /^awards\b/i,
    /^publications\b/i
  ];
  const categoryLinePattern = /^([A-Za-z &/]+?)\s{2,}(.+)$/;

  let inSkillsSection = false;

  const addItemsFromValue = (valueStr) => {
    const items = String(valueStr || "")
      .split(/[,;|·•]/)
      .map((s) => s.replace(/Â/g, "").trim())
      .filter((s) => s.length >= 2 && s.length <= 40 && !/^\d+$/.test(s));
    for (const item of items) skills.add(item);
  };

  for (const rawLine of srcLines) {
    const line = String(rawLine || "").trim();
    if (!line) continue;

    if (skillsSectionHeaders.some((r) => r.test(line))) {
      inSkillsSection = true;
      continue;
    }

    if (inSkillsSection && sectionEndHeaders.some((r) => r.test(line))) {
      inSkillsSection = false;
      continue;
    }

    if (!inSkillsSection) continue;

    const catMatch = line.match(categoryLinePattern);
    if (catMatch) {
      addItemsFromValue(catMatch[2]);
      continue;
    }

    if (line.includes(",") || /[;|·•]/.test(line)) {
      addItemsFromValue(line);
      continue;
    }

    const singleSkill = line.replace(/^[-*•·]\s*/, "").replace(/Â/g, "").trim();
    if (singleSkill.length >= 2 && singleSkill.length <= 40 && !/^\d+$/.test(singleSkill)) {
      skills.add(singleSkill);
    }
  }

  if (skills.size === 0) {
    const techKeywords = [
      "python", "javascript", "typescript", "react", "node", "aws",
      "azure", "docker", "kubernetes", "sql", "java", "go", "rust",
      "swift", "kotlin", "flutter", "terraform", "github", "gitlab",
      "jenkins", "figma", "sketch", "photoshop", "excel", "tableau"
    ];

    for (const rawLine of srcLines) {
      const line = String(rawLine || "").trim();
      if (!line) continue;
      const lower = line.toLowerCase();
      const techCount = techKeywords.filter((k) => lower.includes(k)).length;
      if (techCount < 2) continue;
      addItemsFromValue(line);
    }
  }

  const categoryLabels = new Set([
    "languages", "frontend", "backend", "cloud", "delivery", "reliability",
    "data", "ai", "tools", "frameworks", "databases", "platforms", "other",
    "cloud & delivery", "data & ai"
  ]);

  const out = [];
  for (const skill of skills) {
    if (!categoryLabels.has(String(skill).toLowerCase())) out.push(skill);
    if (out.length >= 30) break;
  }
  return out;
}
function _extractEducation(lines) {
  const section = _extractSectionLines(lines, ["Education", "Academic Background"]);
  const src = section.length ? section : lines;
  const out = [];
  for (const line of src) {
    const l = line.replace(/^[-*â€¢]\s*/, "");
    if (!/(University|College|Institute|School|B\.?S\.?|M\.?S\.?|MBA|Ph\.?D|Bachelor|Master|Degree)/i.test(l)) continue;
    const school = _pickSchool(l);
    const degree = _pickDegree(l);
    const field = _pickField(l);
    const dates = _parseDateRange(l);
    const cityState = _extractCityState(l);
    out.push({
      school,
      degree,
      field,
      level: "",
      startDate: dates.startDate,
      endDate: dates.endDate,
      city: cityState.city,
      country: ""
    });
    if (out.length >= 4) break;
  }
  return out;
}

function _extractExperience(lines) {
  const section = _extractSectionLines(lines, ["Experience", "Work Experience", "Professional Experience"]);
  const src = section.length ? section : lines;
  const out = [];

  for (let i = 0; i < src.length; i++) {
    const line = src[i].replace(/^[-*â€¢]\s*/, "").trim();
    if (!_hasDateRange(line)) continue;

    const prev1 = (src[i - 1] || "").replace(/^[-*â€¢]\s*/, "").trim();
    const prev2 = (src[i - 2] || "").replace(/^[-*â€¢]\s*/, "").trim();
    let title = "";
    let company = "";
    const fromPrev1 = _splitRoleCompany(prev1);

    if (fromPrev1) {
      title = fromPrev1.title;
      company = fromPrev1.company;
    } else if (_hasRoleKeyword(prev1) && prev2 && !_hasRoleKeyword(prev2) && !_hasDateRange(prev2)) {
      title = prev1;
      company = prev2;
    } else if (_hasRoleKeyword(prev2) && prev1 && !_hasRoleKeyword(prev1) && !_hasDateRange(prev1)) {
      title = prev2;
      company = prev1;
    } else {
      const fromPrev2 = _splitRoleCompany(prev2);
      if (fromPrev2) {
        title = fromPrev2.title;
        company = fromPrev2.company;
      }
    }

    if (!title || !company) continue;
    const dates = _parseDateRange(line);
    const entry = {
      company,
      title,
      location: _extractCityState(prev1).city || _extractCityState(prev2).city || "",
      isCurrent: dates.isCurrent ? "yes" : "no",
      startDate: dates.startDate,
      endDate: dates.endDate,
      summary: _collectSummaryLines(src, i + 1, 3)
    };
    if (_alreadyCaptured(out, entry)) continue;
    out.push(entry);
    if (out.length >= 8) return out;
  }

  for (let i = 0; i < src.length; i++) {
    const line = src[i].replace(/^[-*â€¢]\s*/, "").trim();
    const rc = _splitRoleCompany(line);
    if (!rc) continue;

    const next = src[i + 1] || "";
    const dates = _parseDateRange(`${line} ${next}`);
    const entry = {
      company: rc.company,
      title: rc.title,
      location: _extractCityState(line).city,
      isCurrent: dates.isCurrent ? "yes" : "no",
      startDate: dates.startDate,
      endDate: dates.endDate,
      summary: _collectSummaryLines(src, i + 1, 3)
    };
    if (_alreadyCaptured(out, entry)) continue;
    out.push(entry);
    if (out.length >= 8) break;
  }

  return out;
}

function _splitRoleCompany(line) {
  if (!line) return null;
  const roleCompany =
    line.match(/^(.+?)\s+at\s+(.+)$/i) ||
    line.match(/^(.+?)\s\|\s(.+)$/) ||
    line.match(/^(.+?)\s-\s(.+)$/);
  if (!roleCompany) return null;
  const title = roleCompany[1].trim();
  const company = roleCompany[2].trim();
  if (!title || !company) return null;
  if (!_hasRoleKeyword(title)) return null;
  return { title, company };
}

function _alreadyCaptured(existing, candidate) {
  const norm = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const key = `${norm(candidate.title)}|${norm(candidate.company)}|${candidate.startDate || ""}|${candidate.endDate || ""}`;
  return existing.some((entry) => {
    const k = `${norm(entry.title)}|${norm(entry.company)}|${entry.startDate || ""}|${entry.endDate || ""}`;
    return k === key;
  });
}

function _collectSummaryLines(lines, start, max) {
  const parts = [];
  for (let i = start; i < Math.min(lines.length, start + max); i++) {
    const l = lines[i].replace(/^[-*â€¢]\s*/, "").trim();
    if (!l) continue;
    if (/^(Education|Experience|Skills|Projects|Certifications)\b/i.test(l)) break;
    if (_hasDateRange(l)) continue;
    if (l.length > 4) parts.push(l);
  }
  return parts.join(" ").slice(0, 500);
}

function _pickSchool(line) {
  const m = line.match(/([A-Z][A-Za-z&.\s]+(?:University|College|Institute|School))/);
  return m?.[1]?.trim() || "";
}

function _pickDegree(line) {
  const m = line.match(/\b(B\.?S\.?|Bachelors?|M\.?S\.?|Masters?|MBA|Ph\.?D|Doctorate|Associate)\b[^,|]*/i);
  return m?.[0]?.trim() || "";
}

function _pickField(line) {
  const m = line.match(/(?:in|of)\s+([A-Za-z][A-Za-z\s&/-]{2,60})(?:,|\||$)/i);
  return m?.[1]?.trim() || "";
}

function _hasRoleKeyword(text) {
  const t = String(text || "").toLowerCase();
  return ROLE_KEYWORDS.some((kw) => new RegExp(`\\b${kw}\\b`, "i").test(t));
}

function _hasDateRange(line) {
  return !!_parseDateRange(line).startDate;
}

function _parseDateRange(line) {
  const month = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*";
  const dateToken = `(?:${month}\\s+\\d{4}|\\d{4})`;
  const re = new RegExp(`(${dateToken})\\s*(?:-|to|â€“)\\s*(Present|Current|${dateToken})`, "i");
  const m = String(line || "").match(re);
  if (!m) return { startDate: "", endDate: "", isCurrent: false };
  const startDate = _normalizeDateToken(m[1]);
  const endRaw = m[2] || "";
  const isCurrent = /present|current/i.test(endRaw);
  return { startDate, endDate: isCurrent ? "" : _normalizeDateToken(endRaw), isCurrent };
}

function _normalizeDateToken(token) {
  if (!token) return "";
  const t = token.trim();
  const ym = t.match(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{4})$/i);
  if (ym) {
    const map = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };
    return `${ym[2]}-${map[ym[1].slice(0, 3).toLowerCase()]}-01`;
  }
  if (/^\d{4}$/.test(t)) return `${t}-01-01`;
  return "";
}

function _estimateYearsExperience(experience) {
  if (!Array.isArray(experience) || experience.length === 0) return "";
  let months = 0;
  for (const job of experience) {
    const start = Date.parse(job.startDate || "");
    const end = job.isCurrent === "yes" ? Date.now() : Date.parse(job.endDate || "");
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const diff = Math.max(0, (end - start) / (1000 * 60 * 60 * 24 * 30.44));
    months += diff;
  }
  if (!months) return "";
  return String(Math.max(0, Math.round(months / 12)));
}
