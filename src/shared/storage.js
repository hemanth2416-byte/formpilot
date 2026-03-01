const KEY = {
  SCHEMA_VERSION: "fp_schema_version",
  STATE: "fp_state"
};

const SCHEMA_VERSION = 1;

function defaultState() {
  return {
    activeProfileId: "devops",
    profiles: {
      devops: {
        fullName: "",
        firstName: "",
        middleName: "",
        lastName: "",
        email: "",
        phone: "",
        linkedin: "",
        github: "",
        portfolio: "",
        website: "",
        address1: "",
        address2: "",
        city: "",
        state: "",
        postalCode: "",
        country: "",
        currentCompany: "",
        currentTitle: "",
        yearsExperience: "",
        workAuth: "",
        visaStatus: "",
        noticePeriod: "",
        desiredSalary: "",
        university: "",
        degree: "",
        major: "",
        graduationYear: "",
        summary: "",
        coverLetter: "",
        eeo: {
          gender: "male",
          raceEthnicity: ["asian"],
          veteran: "not_protected",
          disability: "no"
        }
      },
      swe: {
        fullName: "",
        firstName: "",
        middleName: "",
        lastName: "",
        email: "",
        phone: "",
        linkedin: "",
        github: "",
        portfolio: "",
        website: "",
        address1: "",
        address2: "",
        city: "",
        state: "",
        postalCode: "",
        country: "",
        currentCompany: "",
        currentTitle: "",
        yearsExperience: "",
        workAuth: "",
        visaStatus: "",
        noticePeriod: "",
        desiredSalary: "",
        university: "",
        degree: "",
        major: "",
        graduationYear: "",
        summary: "",
        coverLetter: "",
        eeo: {
          gender: "male",
          raceEthnicity: ["asian"],
          veteran: "not_protected",
          disability: "no"
        }
      }
    },
    // hostname -> array of rules {profileKey, selector, fingerprint, updatedAt}
    rules: {},
    // pending learn candidates
    learnQueue: [],
    settings: {
      confidenceThreshold: 0.85,
      maskSensitive: true,
      learningDefaultOn: false,
      enableWebGPU: true
    }
  };
}

async function getRaw(keys) {
  return await chrome.storage.local.get(keys);
}

async function setRaw(obj) {
  await chrome.storage.local.set(obj);
}

export async function ensureInitialized() {
  const { [KEY.SCHEMA_VERSION]: ver, [KEY.STATE]: state } = await getRaw([KEY.SCHEMA_VERSION, KEY.STATE]);

  if (!ver || !state) {
    await setRaw({
      [KEY.SCHEMA_VERSION]: SCHEMA_VERSION,
      [KEY.STATE]: defaultState()
    });
    return;
  }

  // Future: migrations by version
  if (ver !== SCHEMA_VERSION) {
    // For now: keep it simple (no migrations yet)
    await setRaw({ [KEY.SCHEMA_VERSION]: SCHEMA_VERSION });
  }
}

export async function getState() {
  await ensureInitialized();
  const { [KEY.STATE]: state } = await getRaw([KEY.STATE]);
  return state || defaultState();
}

export async function setState(nextState) {
  await setRaw({ [KEY.STATE]: nextState });
}

export async function getActiveProfile() {
  const state = await getState();
  return state.profiles[state.activeProfileId] || null;
}

export async function setActiveProfileId(profileId) {
  const state = await getState();
  if (!state.profiles[profileId]) throw new Error("Unknown profileId: " + profileId);
  state.activeProfileId = profileId;
  await setState(state);
}

export async function upsertProfile(profileId, profileObj) {
  const state = await getState();
  state.profiles[profileId] = profileObj;
  await setState(state);
}

export async function listProfiles() {
  const state = await getState();
  return { activeProfileId: state.activeProfileId, profiles: state.profiles };
}

export async function getSettings() {
  const state = await getState();
  return state.settings;
}

export async function setSettings(partial) {
  const state = await getState();
  state.settings = { ...state.settings, ...partial };
  await setState(state);
}

export async function getRulesForHost(hostname) {
  const state = await getState();
  return state.rules[hostname] || [];
}

export async function setRulesForHost(hostname, rulesArr) {
  const state = await getState();
  state.rules[hostname] = rulesArr;
  await setState(state);
}

export async function getLearnQueue() {
  const state = await getState();
  return state.learnQueue || [];
}

export async function setLearnQueue(queue) {
  const state = await getState();
  state.learnQueue = queue;
  await setState(state);
}

export async function factoryReset() {
  await setRaw({
    [KEY.SCHEMA_VERSION]: SCHEMA_VERSION,
    [KEY.STATE]: defaultState()
  });
}



