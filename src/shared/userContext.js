/**
 * userContext.js — Unified user context builder for LLM-assisted question answering.
 *
 * Builds a structured representation of the user's profile that can be serialised
 * into any LLM prompt.  Import only from options pages and background — never
 * from content scripts directly (pass the serialised context via messaging).
 */

/**
 * Builds a structured context object from a decrypted profile.
 *
 * @param {object} profile  Full profile object (profile.fields must exist)
 * @returns {object}
 */
export async function buildUserContext(profile) {
  const f = (profile && typeof profile.fields === "object")
    ? profile.fields
    : profile || {};

  const str = (v) => String(v ?? "").trim();

  return {
    identity: {
      firstName: str(f.firstName),
      lastName:  str(f.lastName),
      email:     str(f.email),
      phone:     str(f.phone),
      location: {
        city:             str(f.city || f.locationCity),
        state:            str(f.state || f.locationState),
        country:          str(f.country),
        willingToRelocate: str(f.relocate || f.willingToRelocate)
      }
    },

    career: {
      currentTitle:   str(f.currentTitle),
      currentCompany: str(f.currentCompany),
      yearsExperience: str(f.yearsExperience),
      skills:          Array.isArray(f.skills) ? f.skills : [],
      education: {
        degree:         str(f.highestDegree),
        university:     str(f.university),
        graduationYear: str(f.graduationYear),
        fieldOfStudy:   str(f.fieldOfStudy)
      }
    },

    preferences: {
      salaryMin:                  str(f.salaryMin || f.desiredSalary),
      salaryMax:                  str(f.salaryMax),
      remotePreference:           str(f.remotePreference || f.workModePreference),
      startDate:                  str(f.startDate || f.availableStartDate),
      workAuth:                   str(f.workAuth || f.workAuthUS),
      workAuthType:               str(f.workAuthType),
      visaSponsorship:            str(f.visaSponsorship || f.sponsorshipRequired),
      requiresSponsorshipNow:     str(f.requiresSponsorshipNow),
      requiresSponsorshipFuture:  str(f.requiresSponsorshipFuture),
      visaExpiryDate:             str(f.visaExpiryDate),
      stemOptEligible:            str(f.stemOptEligible)
    },

    online: {
      linkedin:  str(f.linkedin),
      github:    str(f.github || f.githubUrl),
      portfolio: str(f.portfolio || f.portfolioUrl),
      website:   str(f.website)
    }
  };
}

/**
 * Builds an LLM prompt to answer a single job-application question.
 *
 * @param {string}        question  The question text from the application
 * @param {string[]|null} options   Array of option strings (for radio/select), or null
 * @param {object}        context   Output of buildUserContext()
 * @returns {string}
 */
export function buildLLMPrompt(question, options, context) {
  const firstName = context?.identity?.firstName || "the applicant";

  const optionsSection = Array.isArray(options) && options.length
    ? `\nOptions to choose from:\n${options.map((o, i) => `${i + 1}. ${o}`).join("\n")}`
    : "";

  return `You are helping ${firstName} fill a job application. Here is everything about them:

${JSON.stringify(context, null, 2)}

The application has this question:
"${question}"
${optionsSection}

Rules:
- Answer exactly as this person would answer based on their profile
- Never fabricate experience they do not have
- For yes/no: use their profile data to decide
- For open text: be concise and professional (max 2 sentences)
- If you truly cannot determine the answer, return { "answer": null, "confidence": 0 }
- Return ONLY valid JSON with no markdown fences:
{
  "answer": "the answer text or option number",
  "confidence": 0.0,
  "reasoning": "one sentence why"
}`;
}
