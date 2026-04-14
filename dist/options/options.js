function bg(action, payload = {}) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: "FP_BG", action, payload }, (res) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(res || { ok: false, error: "No response" });
    });
  });
}

function getEl(id) {
  return document.getElementById(id);
}

function setText(id, value) {
  const el = getEl(id);
  if (!el) {
    console.warn("[Options] missing element:", id);
    return;
  }
  el.textContent = value;
}

function setValue(id, value) {
  const el = getEl(id);
  if (el) el.value = value;
}

function setWidth(id, value) {
  const el = getEl(id);
  if (el) el.style.width = value;
}

function setChecked(id, value) {
  const el = getEl(id);
  if (el) el.checked = value !== false;
}

function firstWord(value) {
  return String(value || "").trim().split(/\s+/)[0] || "";
}

function showToast(msg) {
  const t = document.createElement("div");
  t.textContent = msg;
  Object.assign(t.style, {
    position: "fixed",
    bottom: "20px",
    right: "20px",
    background: "#4A1FA8",
    color: "white",
    padding: "10px 18px",
    borderRadius: "10px",
    fontSize: "14px",
    zIndex: "9999",
    boxShadow: "0 4px 20px rgba(74,31,168,0.4)"
  });
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2500);
}

let profileFormSnapshot = {};

function readProfileFormValues() {
  const get = (id) => {
    const node = getEl(id);
    return node ? String(node.value || "").trim() : "";
  };

  return {
    firstName: get("pFirstName"),
    lastName: get("pLastName"),
    email: get("pEmail"),
    phone: get("pPhone"),
    currentTitle: get("pCurrentTitle"),
    currentCompany: get("pCurrentCompany"),
    locationCity: get("pCity"),
    locationState: get("pState"),
    linkedin: get("pLinkedin"),
    github: get("pGithub"),
    portfolio: get("pPortfolio"),
    noticePeriod: get("pNoticePeriod"),
    remotePreference: get("pRemotePreference"),
    salaryMin: get("pSalaryMin"),
    salaryMax: get("pSalaryMax")
  };
}

async function initTelegram() {
  const data = await new Promise((resolve) => {
    chrome.storage.local.get("fp_telegram", resolve);
  });
  const cfg = data?.fp_telegram || {};

  const urlEl = getEl("tgServerUrl");
  const statusEl = getEl("telegramStatus");
  if (urlEl && cfg.serverUrl) {
    urlEl.value = cfg.serverUrl;
  }

  const statusRes = await bg("GET_TELEGRAM_STATUS", {});
  if (!statusEl) return;

  if (statusRes?.connected) {
    statusEl.textContent = "ðŸŸ¢ Connected to Telegram";
    statusEl.style.color = "#10B981";
    return;
  }

  if (cfg.paired && cfg.chatId) {
    statusEl.textContent = "ðŸŸ¡ Paired but desktop offline";
    statusEl.style.color = "#F59E0B";
    return;
  }

  if (cfg?.pairError) {
    statusEl.textContent = "ðŸ”´ " + cfg.pairError;
    statusEl.style.color = "#EF4444";
    return;
  }

  statusEl.textContent = "Not connected";
  statusEl.style.color = "#4A4A6A";
}

async function loadProfileFields(existingFields = null) {
  try {
    let fields = existingFields;
    if (!fields || typeof fields !== "object") {
      const result = await bg("GET_PROFILE_FOR_DISPLAY", {});
      fields = result?.profile?.fields || {};
    }

    const set = (id, val) => {
      const node = getEl(id);
      if (!node) return;
      node.value = val === undefined || val === null ? "" : String(val);
    };

    set("pFirstName", fields.firstName);
    set("pLastName", fields.lastName);
    set("pEmail", fields.email);
    set("pPhone", fields.phone);
    set("pCurrentTitle", fields.currentTitle);
    set("pCurrentCompany", fields.currentCompany);
    set("pCity", fields.locationCity || fields.city);
    set("pState", fields.locationState || fields.state);
    set("pLinkedin", fields.linkedin);
    set("pGithub", fields.github || fields.githubUrl);
    set("pPortfolio", fields.portfolio || fields.portfolioUrl);
    set("pNoticePeriod", fields.noticePeriod);
    set("pRemotePreference", fields.remotePreference || fields.workModePreference);
    set("pSalaryMin", fields.salaryMin || fields.desiredSalaryMin);
    set("pSalaryMax", fields.salaryMax || fields.desiredSalaryMax);
    profileFormSnapshot = readProfileFormValues();
  } catch (err) {
    console.error("[Options] loadProfileFields error:", err);
  }
}

async function saveProfileFields() {
  const currentValues = readProfileFormValues();
  const entries = Object.entries(currentValues).filter(([key, value]) => {
    return value !== String(profileFormSnapshot[key] || "");
  });

  if (entries.length === 0) {
    showToast("No profile changes to save");
    return;
  }

  let failed = false;
  for (const [key, value] of entries) {
    const result = await bg("UPDATE_PROFILE_FIELD", { key, value });
    if (!result?.ok) {
      failed = true;
      console.error("[Options] save field failed:", key, result?.error);
      break;
    }
  }

  if (failed) {
    alert("Could not save profile fields");
    return;
  }

  const btn = getEl("saveProfileBtn");
  if (btn) {
    const previous = btn.textContent;
    btn.textContent = "Saved";
    btn.disabled = true;
    setTimeout(() => {
      btn.textContent = previous;
      btn.disabled = false;
    }, 2000);
  }

  showToast("Profile saved");
  await init();
}

async function init() {
  console.log("[Options] init starting");

  try {
    const res = await bg("GET_PROFILE_FOR_DISPLAY", {});
    const fields = res?.profile?.fields || {};
    const strength = Number(res?.strength || 0);

    console.log("[Options] profile loaded:", Object.keys(fields).length, "keys, strength:", strength);

    const firstName = fields.firstName || firstWord(fields.fullName) || "Your Profile";
    setText("profileNameDisplay", firstName);
    setText("profileStrengthDisplay", strength + "% complete");
    setWidth("profileProgressBar", strength + "%");
    await loadProfileFields(fields);

    const aiProvider = String(fields.aiProvider || "").toLowerCase();
    if (["gemini", "openai", "claude"].includes(aiProvider)) {
      setValue("aiProvider", aiProvider);
    }

    const aiKey = fields.aiKey || fields.geminiKey || fields.openaiKey || fields.claudeKey || "";
    if (aiKey) {
      setValue("aiKeyInput", aiKey);
      setText("aiKeyStatus", "API key configured");
      const status = getEl("aiKeyStatus");
      if (status) status.style.color = "#10B981";
    } else {
      setText("aiKeyStatus", "No API key configured yet");
    }

    if (fields.resumeFileName) {
      setText("resumeStatus", "Resume file: " + fields.resumeFileName + " - Ready to auto-upload");
      const resumeStatus = getEl("resumeStatus");
      if (resumeStatus) resumeStatus.style.color = "#10B981";
    } else {
      setText("resumeStatus", "No resume uploaded");
      const resumeStatus = getEl("resumeStatus");
      if (resumeStatus) resumeStatus.style.color = "#F59E0B";
    }

    const prefsData = await new Promise((resolve) => {
      chrome.storage.local.get("fp_preferences", resolve);
    });
    const prefs = prefsData?.fp_preferences || {};

    setChecked("autoAdvance", prefs.autoAdvance);
    setChecked("aiFillEnabled", prefs.aiFillEnabled);
    setChecked("autoUploadResume", prefs.autoUploadResume);
    await initTelegram();
  } catch (err) {
    console.error("[Options] init error:", err);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  console.log("[Options] DOM ready");

  init();

  getEl("saveAiKeyBtn")?.addEventListener("click", async () => {
    const key = (getEl("aiKeyInput")?.value || "").trim();
    const provider = getEl("aiProvider")?.value || "gemini";

    if (!key) {
      alert("Please enter an API key");
      return;
    }

    const providerFields = {
      gemini: { geminiKey: key },
      openai: { openaiKey: key },
      claude: { claudeKey: key }
    };

    const saveRes = await bg("SAVE_PROFILE", {
      fields: {
        aiProvider: provider,
        aiKey: key,
        ...(providerFields[provider] || {})
      }
    });

    if (saveRes?.ok) {
      const s = getEl("aiKeyStatus");
      if (s) {
        s.textContent = "Saved";
        s.style.color = "#10B981";
      }
      showToast("API key saved");
      console.log("[Options] AI key saved");
      return;
    }

    alert("Could not save API key");
  });

  getEl("toggleKeyBtn")?.addEventListener("click", () => {
    const inp = getEl("aiKeyInput");
    if (!inp) return;
    inp.type = inp.type === "password" ? "text" : "password";
  });

  getEl("savePrefsBtn")?.addEventListener("click", async () => {
    const prefs = {
      autoAdvance: !!getEl("autoAdvance")?.checked,
      aiFillEnabled: !!getEl("aiFillEnabled")?.checked,
      autoUploadResume: !!getEl("autoUploadResume")?.checked
    };

    await new Promise((resolve) => {
      chrome.storage.local.set({ fp_preferences: prefs }, resolve);
    });

    showToast("Preferences saved");
    console.log("[Options] prefs saved:", prefs);
  });

  getEl("editProfileBtn")?.addEventListener("click", async () => {
    await chrome.tabs.create({
      url: chrome.runtime.getURL("onboarding/onboarding.html")
    });
  });

  getEl("redoSetupBtn")?.addEventListener("click", async () => {
    if (!confirm("Restart setup?")) return;

    await bg("CLEAR_ONBOARDING_COMPLETE", {});
    await new Promise((resolve) => {
      chrome.storage.local.remove("fp_onboarding_done", resolve);
    });

    await chrome.tabs.create({
      url: chrome.runtime.getURL("onboarding/onboarding.html")
    });
  });

  getEl("clearDataBtn")?.addEventListener("click", async () => {
    if (!confirm("Delete ALL data permanently?")) return;

    await new Promise((resolve) => {
      chrome.storage.local.clear(resolve);
    });

    showToast("Data cleared. Reloading...");
    setTimeout(() => location.reload(), 1500);
  });

  getEl("exportDataBtn")?.addEventListener("click", async () => {
    const exportRes = await bg("EXPORT_STATE", {});
    if (!exportRes?.ok || !exportRes?.state) {
      alert("Export failed");
      return;
    }

    const state = exportRes.state;
    const activeId = state.activeProfileId;
    const fields = { ...(state?.profilesById?.[activeId]?.fields || {}) };
    delete fields.resumeFileData;

    const blob = new Blob([
      JSON.stringify(fields, null, 2)
    ], { type: "application/json" });

    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "formpilot-profile.json";
    a.click();

    showToast("Profile exported");
  });

  getEl("resumeUpload")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const status = getEl("resumeStatus");
    if (status) {
      status.textContent = "Uploading...";
      status.style.color = "#4A1FA8";
    }

    const reader = new FileReader();
    reader.onload = async (ev) => {
      const saveRes = await bg("SAVE_PROFILE", {
        fields: {
          resumeFileName: file.name,
          resumeFileData: ev.target.result,
          resumeFileType: file.type,
          resumeFileSize: file.size,
          resumeUploadedAt: new Date().toISOString()
        }
      });

      if (!saveRes?.ok) {
        if (status) {
          status.textContent = "Upload failed";
          status.style.color = "#EF4444";
        }
        alert("Resume upload failed");
        return;
      }

      if (status) {
        status.textContent = "Resume uploaded: " + file.name;
        status.style.color = "#10B981";
      }
      showToast("Resume uploaded");
    };

    reader.onerror = () => {
      if (status) {
        status.textContent = "Could not read file";
        status.style.color = "#EF4444";
      }
      alert("Could not read file");
    };

    reader.readAsDataURL(file);
  });

  getEl("tgConnectBtn")?.addEventListener("click", async () => {
    const serverUrl = String(getEl("tgServerUrl")?.value || "").trim();
    const code = String(getEl("tgPairCode")?.value || "").trim().toUpperCase();
    if (!serverUrl) {
      alert("Enter your Railway server URL");
      return;
    }
    if (!/^FP-[A-Z0-9]{4}$/.test(code)) {
      alert("Enter a valid code (FP-XXXX)");
      return;
    }

    const statusEl = getEl("telegramStatus");
    if (statusEl) {
      statusEl.textContent = "ðŸŸ¡ Connecting...";
      statusEl.style.color = "#F59E0B";
    }

    await bg("PAIR_CODE", { code, serverUrl });

    setTimeout(async () => {
      const status = await bg("GET_TELEGRAM_STATUS", {});
      if (status?.connected) {
        if (statusEl) {
          statusEl.textContent = "ðŸŸ¢ Connected!";
          statusEl.style.color = "#10B981";
        }
        showToast("Telegram connected âœ…");
      } else {
        if (statusEl) {
          const reason = status?.pairError ? `Failed - ${status.pairError}` : "Failed - check URL and code";
          statusEl.textContent = "ðŸ”´ " + reason;
          statusEl.style.color = "#EF4444";
        }
      }
    }, 3000);
  });

  getEl("tgStatusBtn")?.addEventListener("click", async () => {
    const statusEl = getEl("telegramStatus");
    const status = await bg("GET_TELEGRAM_STATUS", {});
    if (!statusEl) return;

    if (status?.connected) {
      statusEl.textContent = "ðŸŸ¢ Connected";
      statusEl.style.color = "#10B981";
      return;
    }

    if (status?.paired) {
      statusEl.textContent = "ðŸŸ¡ Paired but offline";
      statusEl.style.color = "#F59E0B";
      return;
    }

    statusEl.textContent = "ðŸ”´ Not connected";
    statusEl.style.color = "#EF4444";
  });

  getEl("saveProfileBtn")?.addEventListener("click", saveProfileFields);
});



