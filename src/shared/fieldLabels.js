export const FIELD_LABELS = {
  firstName: "First name",
  lastName: "Last name",
  fullName: "Full name",
  email: "Email address",
  phone: "Phone number",
  address1: "Street address",
  address2: "Apt / Suite",
  locationCity: "City",
  city: "City",
  locationState: "State",
  state: "State",
  postalCode: "ZIP code",
  country: "Country",
  currentTitle: "Job title",
  currentCompany: "Current company",
  yearsExperience: "Years of experience",
  linkedin: "LinkedIn URL",
  github: "GitHub URL",
  website: "Website",
  workAuthUS: "Work authorization",
  desiredSalary: "Salary expectation",
  workModePreference: "Work preference",
  relocate: "Willing to relocate",
  availableStartDate: "Start date",
  hearAboutUs: "How you heard about us",
  coverLetter: "Cover letter",
  noticePeriod: "Notice period",
  skills: "Skills",
  education: "Education",
  experience: "Work experience"
};

export function getFieldLabel(key) {
  if (!key) return "This field";
  if (FIELD_LABELS[key]) return FIELD_LABELS[key];

  const stripped = String(key)
    .replace(/^input:(radio|checkbox|text|select):/, "")
    .replace(/^(radio|checkbox|select):/, "");

  if (FIELD_LABELS[stripped]) return FIELD_LABELS[stripped];

  return (
    stripped
      .replace(/([A-Z])/g, " $1")
      .replace(/[_-]/g, " ")
      .trim()
      .replace(/^\w/, (c) => c.toUpperCase()) || "This field"
  );
}
