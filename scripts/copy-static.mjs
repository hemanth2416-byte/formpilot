import fs from "fs";
import path from "path";

const dist = path.resolve("dist");

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function copyFile(src, dst) {
  ensureDir(path.dirname(dst));
  fs.copyFileSync(src, dst);
  console.log(`copied: ${src} -> ${dst}`);
}

function stripDistPrefix(p) {
  if (typeof p !== "string") return p;
  return p.startsWith("dist/") ? p.slice(5) : p;
}

// ---------- root ----------
ensureDir(dist);

// manifest (dist-relative rewrite so loading unpacked from /dist works)
{
  const manifestText = fs.readFileSync("manifest.json", "utf8").replace(/^\uFEFF/, "");
  const manifest = JSON.parse(manifestText);
  manifest.options_page = stripDistPrefix(manifest.options_page);

  if (manifest.action?.default_popup) {
    manifest.action.default_popup = stripDistPrefix(manifest.action.default_popup);
  }

  if (manifest.background?.service_worker) {
    manifest.background.service_worker = stripDistPrefix(manifest.background.service_worker);
  }

  if (Array.isArray(manifest.content_scripts)) {
    for (const cs of manifest.content_scripts) {
      if (Array.isArray(cs.js)) {
        cs.js = cs.js.map(stripDistPrefix);
      }
    }
  }

  const dst = path.join(dist, "manifest.json");
  ensureDir(path.dirname(dst));
  fs.writeFileSync(dst, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  console.log(`copied+rewritten: manifest.json -> ${dst}`);
}

// ---------- popup ----------
copyFile("popup/popup.html", path.join(dist, "popup/popup.html"));
copyFile("popup/popup.css", path.join(dist, "popup/popup.css"));

// ---------- options ----------
copyFile("options/options.html", path.join(dist, "options/options.html"));
copyFile("options/options.css", path.join(dist, "options/options.css"));
copyFile("options/options.js", path.join(dist, "options/options.js"));

// ---------- shared ----------
copyFile("shared/theme.css", path.join(dist, "shared/theme.css"));
copyFile("src/shared/fp-design.css", path.join(dist, "shared/fp-design.css"));
copyFile("src/shared/profilesStore.js", path.join(dist, "shared/profilesStore.js"));
copyFile("src/shared/profileStore.js", path.join(dist, "shared/profileStore.js"));
copyFile("src/shared/docStore.js", path.join(dist, "shared/docStore.js"));
copyFile("src/shared/buildStamp.js", path.join(dist, "shared/buildStamp.js"));
copyFile("src/shared/bgClient.js", path.join(dist, "shared/bgClient.js"));
// Sprint 9: resume parser + AI client (used by options page, not bundled by Vite)
copyFile("src/shared/resumeParser.js",  path.join(dist, "shared/resumeParser.js"));
copyFile("src/shared/aiClient.js",      path.join(dist, "shared/aiClient.js"));
copyFile("src/shared/profileStrength.js", path.join(dist, "shared/profileStrength.js"));
copyFile("src/shared/encouragement.js",   path.join(dist, "shared/encouragement.js"));
// Sprint 12: export/import + Drive sync utilities (used by options page)
copyFile("src/shared/exportImport.js",  path.join(dist, "shared/exportImport.js"));

// ---------- Mammoth.js (Sprint 16: DOCX extraction, local copy) --------------
// Requires: npm install mammoth (run once)
{
  const mammothSrc = path.resolve("node_modules/mammoth/mammoth.browser.min.js");
  try {
    copyFile(mammothSrc, path.join(dist, "shared/mammoth.min.js"));
  } catch {
    // Also try from shared/ if already copied there
    try {
      copyFile(path.resolve("shared/mammoth.min.js"), path.join(dist, "shared/mammoth.min.js"));
    } catch {
      console.warn("[copy-static] WARNING: mammoth.browser.min.js not found.");
      console.warn("  Run: npm install mammoth");
    }
  }
}

// ---------- PDF.js (local copy satisfies MV3 CSP script-src 'self') ---------
// Requires: npm install pdfjs-dist@3.11.174 (run once)
{
  const pdfjsBase = path.resolve("node_modules/pdfjs-dist/build");
  const pdfTargets = [
    ["pdf.min.js",        "shared/pdf.min.js"],
    ["pdf.worker.min.js", "shared/pdf.worker.min.js"],
  ];
  for (const [src, dst] of pdfTargets) {
    try {
      copyFile(path.join(pdfjsBase, src), path.join(dist, dst));
    } catch {
      console.warn(`[copy-static] WARNING: pdfjs file not found: ${src}`);
      console.warn("  Run: npm install pdfjs-dist@3.11.174");
    }
  }
}

// ---------- onboarding ----------
copyFile("src/onboarding/onboarding.html", path.join(dist, "onboarding/onboarding.html"));
copyFile("src/onboarding/onboarding.js",   path.join(dist, "onboarding/onboarding.js"));
copyFile("src/onboarding/onboarding.css",  path.join(dist, "onboarding/onboarding.css"));

// ---------- tracker (Sprint 11) ----------
copyFile("src/tracker/tracker.html", path.join(dist, "tracker/tracker.html"));
copyFile("src/tracker/tracker.js",   path.join(dist, "tracker/tracker.js"));
copyFile("src/tracker/tracker.css",  path.join(dist, "tracker/tracker.css"));

// ---------- privacy (Sprint 13) ----------
copyFile("src/privacy/privacy.html", path.join(dist, "privacy/privacy.html"));

// ---------- assets (icons) ----------
const assetsSrc = path.resolve("assets");
const assetsDst = path.join(dist, "assets");

ensureDir(assetsDst);

for (const file of fs.readdirSync(assetsSrc)) {
  if (file.endsWith(".png")) {
    copyFile(path.join(assetsSrc, file), path.join(assetsDst, file));
  }
}

console.log("Static copy complete.");
