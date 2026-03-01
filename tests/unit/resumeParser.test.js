import { describe, it, expect } from "vitest";
import { parseResumeText } from "../../src/shared/resumeParser.js";

const SAMPLE_RESUME = `John Smith
Senior Software Engineer
john.smith@example.com
(415) 555-1234
San Francisco, CA 94105
linkedin.com/in/johnsmith
github.com/johnsmith
https://johnsmith.dev

Experience
Senior Software Engineer at Acme Corp
2020 - Present

Education
B.S. Computer Science, Stanford University`;

describe("parseResumeText", () => {
  it("extracts email from resume text", () => {
    const result = parseResumeText(SAMPLE_RESUME);
    expect(result.email).toBe("john.smith@example.com");
  });

  it("extracts phone number (various formats)", () => {
    const result = parseResumeText(SAMPLE_RESUME);
    expect(result.phone).toMatch(/415.*555.*1234/);
  });

  it("extracts phone from common US formats", () => {
    const samples = [
      "(415) 555-1234",
      "415-555-1234",
      "415.555.1234",
      "+1 415 555 1234",
      "4155551234"
    ];
    for (const phone of samples) {
      const result = parseResumeText(`Jane Doe\n${phone}\nSoftware Engineer`);
      expect(result.phone.replace(/\D/g, "")).toContain("4155551234");
    }
  });

  it("extracts LinkedIn URL", () => {
    const result = parseResumeText(SAMPLE_RESUME);
    expect(result.linkedin).toBe("linkedin.com/in/johnsmith");
  });

  it("extracts GitHub URL", () => {
    const result = parseResumeText(SAMPLE_RESUME);
    expect(result.github).toBe("github.com/johnsmith");
  });

  it("extracts website URL when present", () => {
    const result = parseResumeText(SAMPLE_RESUME);
    expect(result.website).toBe("https://johnsmith.dev");
  });

  it("extracts job title containing Engineer", () => {
    const result = parseResumeText(SAMPLE_RESUME);
    expect(result.currentTitle).toMatch(/engineer/i);
  });

  it("extracts city from City, ST pattern", () => {
    const result = parseResumeText("San Francisco, CA 94105\nEngineer at Corp");
    expect(result.city).toBe("San Francisco");
  });

  it("extracts state code correctly", () => {
    const result = parseResumeText("Austin, TX 78701\nDeveloper at Corp");
    expect(result.state).toBe("TX");
  });

  it("extracts locationCity and locationState aliases", () => {
    const result = parseResumeText("Denver, CO 80201\nManager at Corp");
    expect(result.locationCity).toBe("Denver");
    expect(result.locationState).toBe("CO");
  });

  it("uses contact location and ignores work-experience city", () => {
    const text = `Jane Doe
Product Manager
jane@example.com
(415) 555-9999
Austin, TX 78701

Professional Experience
GE Healthcare - San Francisco, CA Aug 2024 - Present`;
    const result = parseResumeText(text);
    expect(result.city).toBe("Austin");
    expect(result.state).toBe("TX");
  });

  it("does not use work-experience city as home location", () => {
    const text = `Jane Doe
Product Manager
jane@example.com
(415) 555-9999

Work Experience
GE Healthcare - San Francisco, CA Aug 2024 - Present`;
    const result = parseResumeText(text);
    expect(result.city).toBe("");
    expect(result.state).toBe("");
  });

  it("limits home location scan to the first 15 lines", () => {
    const head = Array.from({ length: 15 }, (_, i) => `Line ${i + 1}`).join("\n");
    const result = parseResumeText(`${head}\nSeattle, WA 98101`);
    expect(result.city).toBe("");
    expect(result.state).toBe("");
  });

  it("returns empty strings for missing scalar fields", () => {
    const result = parseResumeText("No useful data here.");
    expect(result.email).toBe("");
    expect(result.phone).toBe("");
    expect(result.linkedin).toBe("");
    expect(result.github).toBe("");
    expect(result.website).toBe("");
    expect(result.firstName).toBe("");
    expect(result.lastName).toBe("");
    expect(result.currentTitle).toBe("");
    expect(result.currentCompany).toBe("");
    expect(result.city).toBe("");
    expect(result.state).toBe("");
    expect(result.locationCity).toBe("");
    expect(result.locationState).toBe("");
    expect(result.highestDegree).toBe("");
    expect(result.university).toBe("");
  });

  it("arrays are never undefined for any input", () => {
    const result = parseResumeText("Any resume text");
    expect(Array.isArray(result.skills)).toBe(true);
    expect(Array.isArray(result.education)).toBe(true);
    expect(Array.isArray(result.experience)).toBe(true);
  });

  it("extracts structured education and experience arrays", () => {
    const result = parseResumeText(SAMPLE_RESUME);
    expect(Array.isArray(result.education)).toBe(true);
    expect(Array.isArray(result.experience)).toBe(true);
    expect(result.education.length).toBeGreaterThanOrEqual(1);
    expect(result.experience.length).toBeGreaterThanOrEqual(1);
  });

  it("extracts hyphenated names", () => {
    const result = parseResumeText(`Mary-Jane Watson-Parker
Software Engineer
mary@example.com`);
    expect(result.firstName).toBe("Mary-Jane");
    expect(result.lastName).toBeTruthy();
  });

  it("supports mixed-case names", () => {
    const result = parseResumeText(`Sarah McDowell
Product Manager`);
    expect(result.firstName).toBe("Sarah");
    expect(result.lastName).toContain("McDowell");
  });

  it("does not extract email lines as names", () => {
    const result = parseResumeText(`john.smith@example.com
Senior Engineer`);
    expect(result.firstName).not.toContain("@");
  });

  it("extracts two-line experience format with date line", () => {
    const result = parseResumeText(`Google
Senior Engineer
2019 - Present

Education
B.S. Computer Science, Berkeley`);
    expect(result.experience.length).toBeGreaterThanOrEqual(1);
    const first = result.experience[0] || {};
    expect(
      /google/i.test(first.company || "") || /senior engineer/i.test(first.title || "")
    ).toBe(true);
  });

  it("keeps all-caps role lines inside section parsing", () => {
    const result = parseResumeText(`EXPERIENCE
SENIOR ENGINEER
Google
2019 - Present
EDUCATION
MIT
B.S. Computer Science
SKILLS
Python, SQL, React`);
    expect(result.experience.length).toBeGreaterThanOrEqual(1);
  });

  it("extracts comma-separated skills section", () => {
    const result = parseResumeText(`Skills
Python, SQL, React, AWS, Docker`);
    expect(result.skills.length).toBeGreaterThan(3);
    expect(result.skills.some((s) => /python|sql/i.test(s))).toBe(true);
  });

  it("extracts skill delimiters for bullet and newline variants", () => {
    const result = parseResumeText(`TECHNICAL SKILLS
Python · SQL | React
Docker
Kubernetes`);
    expect(result.skills.length).toBeGreaterThanOrEqual(4);
  });

  it("caps skills at 30", () => {
    const many = Array.from({ length: 40 }, (_, i) => `Skill${i + 1}`).join(", ");
    const result = parseResumeText(`Skills\n${many}`);
    expect(result.skills.length).toBeLessThanOrEqual(30);
  });

  it("caps experience at 8", () => {
    const jobs = Array.from({ length: 10 }, (_, i) => `Engineer at Corp ${i + 1}\n201${i % 10} - 202${i % 5}`).join("\n");
    const result = parseResumeText(`Experience\n${jobs}`);
    expect(result.experience.length).toBeLessThanOrEqual(8);
  });

  it("estimates yearsExperience when parseable dates exist", () => {
    const result = parseResumeText(`Experience
Engineer at A Corp
2018 - 2020
Senior Engineer at B Corp
2020 - Present`);
    expect(Number(result.yearsExperience)).toBeGreaterThan(0);
  });

  it("extracts all-caps section headers for experience, education, skills", () => {
    const result = parseResumeText(`EXPERIENCE
Engineer at Acme
2020 - Present
EDUCATION
B.S. Computer Science, Stanford University
SKILLS
JavaScript, Node.js, SQL`);
    expect(result.experience.length).toBeGreaterThanOrEqual(1);
    expect(result.education.length).toBeGreaterThanOrEqual(1);
    expect(result.skills.length).toBeGreaterThanOrEqual(1);
  });

  it("supports title | company single-line experience", () => {
    const result = parseResumeText(`Experience
Senior Analyst | DataCorp
Jan 2019 - Mar 2022`);
    expect(result.experience.length).toBeGreaterThanOrEqual(1);
  });

  it("extracts skills from category format", () => {
    const text = `
Technical Skills
Languages   Python, JavaScript, Go, SQL
Frontend   React, TypeScript, CSS
Cloud & Delivery   AWS, Docker, Terraform
Data & AI   LLM pipelines, Pinecone

Professional Experience
Some Company
    `;
    const result = parseResumeText(text);
    expect(result.skills).toContain("Python");
    expect(result.skills).toContain("React");
    expect(result.skills).toContain("AWS");
    expect(result.skills).toContain("Docker");
    expect(result.skills.length).toBeGreaterThan(5);
  });

  it("does not include category labels as skills", () => {
    const text = `
Technical Skills
Languages   Python, JavaScript
Frontend   React, CSS
    `;
    const result = parseResumeText(text);
    expect(result.skills).not.toContain("Languages");
    expect(result.skills).not.toContain("Frontend");
  });

  it("handles extra whitespace between label and values", () => {
    const text = `
Technical Skills
Languages   Python (FastAPI/Flask), TypeScript
Cloud & Delivery   AWS, Azure, Docker
    `;
    const result = parseResumeText(text);
    expect(result.skills.length).toBeGreaterThan(3);
  });
});
