const PROFILE_KEY = "profile.v1";
const SETTINGS_KEY = "settings.v1";
const MULTI_KEY = "applicants.v1";

const DEFAULT_PROFILE = {
  // Quick Setup (required)
  firstName: "",
  lastName: "",
  email: "",

  // Contact & Identity
  middleName: "",
  preferredName: "",
  phone: "",
  alternatePhone: "",
  locationCity: "",
  locationState: "",
  country: "",
  address1: "",
  address2: "",
  postalCode: "",
  currentTitle: "",
  currentCompany: "",

  // Work Authorization & Preferences
  workAuthUS: "yes",
  sponsorshipRequired: "no",
  visaStatus: "",
  workAuthCountry: "",
  availableStartDate: "",
  noticePeriod: "",
  workModePreference: "",
  relocate: "no",
  travel: "no",
  desiredSalary: "",

  // Links
  linkedin: "",
  github: "",
  portfolio: "",
  website: "",
  links: [],

  // Standard Answers Bank
  standardAnswers: {
    over18: "yes",
    previouslyApplied: "no",
    previouslyEmployed: "no",
    backgroundCheck: "yes",
    ndaConsent: "yes",
    privacyConsent: "yes",
    howDidYouHear: "",
    workMode: "",
    relocate: "no",
    travel: "no"
  },

  // Education & Experience
  education: [],
  experience: [],

  // EEO (optional)
  eeo: {
    gender: "male",
    raceEthnicity: ["asian"],
    disability: "no",
    veteran: "no"
  },

  // Consent/Acknowledgements (optional)
  consent: {
    privacyNotice: false,
    dataProcessing: false,
    accuracyCertification: false,
    ndaAcknowledgement: false
  },

  // Documents (company overrides)
  documents: {
    companies: []
  }
};

const DEFAULT_SETTINGS = {
  autoFillEEO: false,
  consentEnabled: false,
  safeMode: true
};

function mergeProfile(profile) {
  const p = profile && typeof profile === "object" ? profile : {};
  const eeo = { ...DEFAULT_PROFILE.eeo, ...(p.eeo || {}) };
  if (Array.isArray(eeo.race)) {
    eeo.raceEthnicity = eeo.race;
  } else if (typeof eeo.race === "string" && eeo.race) {
    eeo.raceEthnicity = [eeo.race];
  }
  if (!Array.isArray(eeo.raceEthnicity)) {
    eeo.raceEthnicity = eeo.raceEthnicity ? [eeo.raceEthnicity] : [];
  }
  return {
    ...DEFAULT_PROFILE,
    ...p,
    links: Array.isArray(p.links) ? p.links : [],
    education: Array.isArray(p.education) ? p.education : [],
    experience: Array.isArray(p.experience) ? p.experience : [],
    documents: {
      companies: Array.isArray(p.documents?.companies) ? p.documents.companies : []
    },
    eeo: {
      ...DEFAULT_PROFILE.eeo,
      ...eeo
    },
    standardAnswers: {
      ...DEFAULT_PROFILE.standardAnswers,
      ...(p.standardAnswers || {})
    },
    consent: {
      ...DEFAULT_PROFILE.consent,
      ...(p.consent || {})
    }
  };
}

function mergeSettings(settings) {
  const s = settings && typeof settings === "object" ? settings : {};
  return { ...DEFAULT_SETTINGS, ...s };
}

function nowIso() {
  return new Date().toISOString();
}

function newId() {
  return Math.random().toString(36).slice(2, 10);
}

function defaultMultiFromProfile(profile) {
  const id = newId();
  const displayName =
    profile?.firstName || profile?.lastName
      ? `${profile.firstName || ""} ${profile.lastName || ""}`.trim()
      : "Default Applicant";
  return {
    applicants: [
      { id, displayName, createdAt: nowIso(), updatedAt: nowIso() }
    ],
    dataById: { [id]: mergeProfile(profile || {}) },
    activeApplicantId: id
  };
}

async function migrateIfNeeded() {
  const res = await chrome.storage.sync.get([MULTI_KEY, PROFILE_KEY]);
  if (res?.[MULTI_KEY]) return res[MULTI_KEY];

  const profile = res?.[PROFILE_KEY];
  const multi = defaultMultiFromProfile(profile || {});
  await chrome.storage.sync.set({ [MULTI_KEY]: multi });
  return multi;
}

export async function getProfile() {
  const multi = await migrateIfNeeded();
  const activeId = multi.activeApplicantId;
  return mergeProfile(multi.dataById?.[activeId]);
}

export async function setProfile(profile) {
  const multi = await migrateIfNeeded();
  const activeId = multi.activeApplicantId;
  const next = mergeProfile(profile);
  multi.dataById[activeId] = next;
  const idx = multi.applicants.findIndex((a) => a.id === activeId);
  if (idx >= 0) multi.applicants[idx].updatedAt = nowIso();
  await chrome.storage.sync.set({ [MULTI_KEY]: multi });
  return next;
}

export async function getSettings() {
  const res = await chrome.storage.sync.get([SETTINGS_KEY]);
  return mergeSettings(res?.[SETTINGS_KEY]);
}

export async function setSettings(settings) {
  const next = mergeSettings(settings);
  await chrome.storage.sync.set({ [SETTINGS_KEY]: next });
  return next;
}

export async function getApplicants() {
  const multi = await migrateIfNeeded();
  return multi;
}

export async function getActiveApplicantId() {
  const multi = await migrateIfNeeded();
  return multi.activeApplicantId;
}

export async function setActiveApplicantId(id) {
  const multi = await migrateIfNeeded();
  if (!multi.dataById[id]) throw new Error("Unknown applicant");
  multi.activeApplicantId = id;
  await chrome.storage.sync.set({ [MULTI_KEY]: multi });
}

export async function addApplicant(displayName) {
  const multi = await migrateIfNeeded();
  const id = newId();
  multi.applicants.push({
    id,
    displayName: displayName || "New Applicant",
    createdAt: nowIso(),
    updatedAt: nowIso()
  });
  multi.dataById[id] = mergeProfile({});
  multi.activeApplicantId = id;
  await chrome.storage.sync.set({ [MULTI_KEY]: multi });
  return id;
}

export async function duplicateApplicant(id) {
  const multi = await migrateIfNeeded();
  const srcId = id || multi.activeApplicantId;
  const src = multi.dataById[srcId];
  const newIdVal = newId();
  multi.applicants.push({
    id: newIdVal,
    displayName: `${multi.applicants.find((a) => a.id === srcId)?.displayName || "Applicant"} (Copy)`,
    createdAt: nowIso(),
    updatedAt: nowIso()
  });
  multi.dataById[newIdVal] = mergeProfile(src || {});
  multi.activeApplicantId = newIdVal;
  await chrome.storage.sync.set({ [MULTI_KEY]: multi });
  return newIdVal;
}

export async function renameApplicant(id, displayName) {
  const multi = await migrateIfNeeded();
  const idx = multi.applicants.findIndex((a) => a.id === id);
  if (idx >= 0) {
    multi.applicants[idx].displayName = displayName || "Applicant";
    multi.applicants[idx].updatedAt = nowIso();
  }
  await chrome.storage.sync.set({ [MULTI_KEY]: multi });
}

export async function deleteApplicant(id) {
  const multi = await migrateIfNeeded();
  if (multi.applicants.length <= 1) return;
  const nextApplicants = multi.applicants.filter((a) => a.id !== id);
  delete multi.dataById[id];
  multi.applicants = nextApplicants;
  if (!multi.dataById[multi.activeApplicantId]) {
    multi.activeApplicantId = nextApplicants[0]?.id;
  }
  await chrome.storage.sync.set({ [MULTI_KEY]: multi });
}
