import { EXT_NAME, MSG } from "../shared/constants.js";
import {
  ensureInitialized,
  listProfiles,
  setActiveProfileId,
  upsertProfile,
  factoryReset
} from "../shared/storage.js";

const $ = (sel) => document.querySelector(sel);

function setStatus(text, isError = false) {
  const el = $("#status");
  el.textContent = text || "";
  el.style.color = isError ? "rgba(239,68,68,0.95)" : "rgba(255,255,255,0.65)";
}

function setOutput(obj) {
  const out = $("#out");
  out.textContent = typeof obj === "string" ? obj : JSON.stringify(obj, null, 2);
}

function safeJsonParse(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

async function refreshProfilesUI() {
  await ensureInitialized();
  const { activeProfileId, profiles } = await listProfiles();

  const sel = $("#profileSelect");
  sel.innerHTML = "";

  for (const id of Object.keys(profiles)) {
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = id;
    if (id === activeProfileId) opt.selected = true;
    sel.appendChild(opt);
  }

  $("#profileJson").value = JSON.stringify(profiles[activeProfileId] || {}, null, 2);
  setStatus(`Loaded profile: ${activeProfileId}`);
}

async function onChangeProfile() {
  const nextId = $("#profileSelect").value;
  await setActiveProfileId(nextId);
  await refreshProfilesUI();
}

async function onSaveProfile() {
  setStatus("Saving profile...");
  const profileId = $("#profileSelect").value;
  const text = $("#profileJson").value.trim();

  const parsed = safeJsonParse(text);
  if (!parsed.ok) {
    setStatus(`Invalid JSON: ${parsed.error}`, true);
    return;
  }

  await upsertProfile(profileId, parsed.value);
  setStatus(`Saved profile: ${profileId}`);
}

async function onFactoryReset() {
  const yes = confirm("Factory reset will delete ALL FormPilot data (profiles, rules, learn queue). Continue?");
  if (!yes) return;

  await factoryReset();
  await refreshProfilesUI();
  setStatus("Factory reset complete.");
}

async function pingActiveTab() {
  setOutput("Pinging active tab...");
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) {
      setOutput({ ok: false, error: "No active tab found" });
      return;
    }
    const res = await chrome.tabs.sendMessage(tab.id, { type: MSG.PING });
    setOutput({ ok: true, received: res });
  } catch (err) {
    setOutput({ ok: false, error: String(err) });
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  console.log(`[${EXT_NAME}] popup loaded`);
  $("#btnPing").addEventListener("click", pingActiveTab);
  $("#profileSelect").addEventListener("change", onChangeProfile);
  $("#btnSaveProfile").addEventListener("click", onSaveProfile);
  $("#btnReset").addEventListener("click", onFactoryReset);

  await refreshProfilesUI();
});
