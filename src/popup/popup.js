import { BG_ACTIONS } from "../shared/constants.js";
import { getFieldLabel } from "../shared/fieldLabels.js";

const $ = (id) => document.getElementById(id);

function reasonText(reason) {
  const key = String(reason || "").toLowerCase();
  if (key.includes("captcha")) return "solve the captcha manually, then retry fill";
  if (key.includes("not_in_profile")) return "not in your profile yet";
  if (key.includes("low_confidence")) return "not sure what to put here";
  if (key.includes("privacy_rule")) return "skipped by your privacy rules";
  if (key.includes("rule_requires_confirmation")) return "your settings say to check with you";
  if (key.includes("sensitive")) return "sensitive — please fill manually";
  return "couldn't fill automatically";
}

function scoreProfile(fields = {}) {
  const required = ["firstName", "lastName", "email"];
  const recommended = ["phone", "locationCity", "locationState", "currentTitle", "currentCompany", "skills"];
  let points = 0;
  for (const key of required) {
    if (String(fields[key] || "").trim()) points += 2;
  }
  for (const key of recommended) {
    const v = fields[key];
    if (Array.isArray(v) ? v.length > 0 : String(v || "").trim()) points += 1;
  }
  const max = required.length * 2 + recommended.length;
  return Math.round((points / max) * 100);
}

async function bg(action, payload = {}) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: "FP_BG", action, payload }, (res) => resolve(res));
  });
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

async function openOnboardingAndClose() {
  await chrome.tabs.create({ url: chrome.runtime.getURL("onboarding/onboarding.html") });
  window.close();
}

async function checkOnboardingStatus() {
  try {
    const statusRes = await Promise.race([
      bg(BG_ACTIONS.GET_ONBOARDING_STATUS, {}),
      new Promise((resolve) => {
        setTimeout(() => resolve({ __timeout: true, completed: false }), 3000);
      })
    ]);

    if (statusRes?.__timeout) {
      const local = await chrome.storage.local.get("fp_onboarding_done");
      return Boolean(local?.fp_onboarding_done);
    }

    return statusRes?.completed === true;
  } catch (err) {
    console.error("[FP Popup] status check failed:", err);
    const local = await chrome.storage.local.get("fp_onboarding_done");
    return Boolean(local?.fp_onboarding_done);
  }
}

function renderProfile(profileResult) {
  const fields = profileResult?.profile?.fields || profileResult?.fields || {};
  const strength = Number(profileResult?.strength ?? scoreProfile(fields));
  const firstName = String(
    fields.firstName || String(fields.fullName || "").split(" ")[0] || ""
  ).trim();
  const displayName = firstName ? `${firstName}'s profile` : "Your profile";

  $("profileName").textContent = displayName;
  $("profileScore").textContent = `${strength}%`;
  $("profileProgressBar").style.width = `${strength}%`;
}

function renderFillResult(result) {
  const filled = Array.isArray(result?.filled)
    ? result.filled.length
    : Number(result?.totals?.filled || 0);
  const skippedItems = Array.isArray(result?.skipped)
    ? result.skipped
    : (result?.frames || []).flatMap((f) => f?.skipped || []);
  const blockedItems = Array.isArray(result?.blocked)
    ? result.blocked
    : [];
  const summary = $("fillSummary");
  const list = $("skippedList");

  summary.textContent = `Filled ${filled} fields ✅`;
  list.innerHTML = "";

  const manualItems = [
    ...skippedItems,
    ...blockedItems.map((item) => ({
      ...item,
      key: item?.key || item?.fieldKey || item?.fieldId || "captcha",
      reason: item?.reason || item?.blockedReason || "sensitive"
    }))
  ];

  if (manualItems.length > 0) {
    summary.textContent += `\n${manualItems.length} need your input`;
    for (const item of manualItems) {
      const key = item?.key || item?.fieldKey || item?.fieldId || "";
      const row = document.createElement("div");
      row.className = "skipped-item";
      row.textContent = `${getFieldLabel(key)} — ${reasonText(item?.reason)}`;
      list.appendChild(row);
    }
  }

  $("fillResults").style.display = "block";
}

async function runFill() {
  const tab = await getActiveTab();
  if (!tab?.id) return;
  const result = await bg(BG_ACTIONS.FILL_ACTIVE_PROFILE, { tabId: tab.id, frameId: 0 });
  renderFillResult(result || {});
}

async function boot() {
  const debug = new URLSearchParams(location.search).get("debug");
  if (debug) {
    $("debugSection").style.display = "block";
  }

  const onboardingCompleted = await checkOnboardingStatus();
  console.log("[FP Popup] onboarding completed:", onboardingCompleted);
  if (!onboardingCompleted) {
    $("btnFill").style.display = "none";
    $("profileBar").style.display = "none";
    $("btnOpenSetup").style.display = "block";
    await openOnboardingAndClose();
    return;
  }

  const res = await bg(BG_ACTIONS.GET_PROFILE_FOR_DISPLAY, {});
  const profile = res?.profile || {};
  const hasProfile = Boolean(profile?.fields);

  renderProfile({ profile, strength: res?.strength });

  $("btnFill").addEventListener("click", runFill);
  $("btnOpenSetup")?.addEventListener("click", openOnboardingAndClose);
  $("btnDash").addEventListener("click", async () => {
    await chrome.runtime.openOptionsPage();
    window.close();
  });
  const settingsBtn = $("btnSettings") || $("settingsBtn");
  settingsBtn?.addEventListener("click", async () => {
    await chrome.runtime.openOptionsPage();
    window.close();
  });
  $("btnApps").addEventListener("click", async () => {
    await chrome.tabs.create({ url: chrome.runtime.getURL("tracker/tracker.html") });
    window.close();
  });

  if (debug) {
    $("debugOutput").textContent = JSON.stringify(
      {
        onboardingCompleted,
        hasProfile,
        profileKeys: Object.keys(profile?.fields || {})
      },
      null,
      2
    );
  }
}

boot();
