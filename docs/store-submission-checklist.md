# FormPilot 2026 — Chrome Web Store Pre-Submission Checklist

Use this checklist before every Store submission or version update.
Items marked [x] have been verified for the current release (v1.0.0).

---

## MANIFEST & BUILD

- [x] `manifest_version` is 3
- [x] `version` matches the CHANGELOG entry (`1.0.0`)
- [x] `description` is under 132 characters and contains no promotional language
- [x] All `permissions` are justified in `docs/permissions.md`
- [x] `host_permissions` entry is documented with a rationale
- [x] `"scripting"` permission is NOT present
- [x] `content_security_policy.extension_pages` is set (`script-src 'self'; object-src 'none'`)
- [x] `web_accessible_resources` uses `chrome-extension://*/*` (not `<all_urls>`)
- [x] Source maps are NOT present in the production build (`dist/`)
- [x] `console.*` and `debugger` statements stripped from `dist/` (`esbuild.drop` in vite configs)
- [x] `npm run build:prod` exits 0 with no warnings
- [x] `dist/content.js` is an anonymous IIFE (no global name leak)
- [x] `dist/background.js` is an ES module service worker

## PRIVACY & SECURITY

- [x] No outbound network requests in any source file
- [x] No remote script loading (CSP enforces `script-src 'self'`)
- [x] PII fields encrypted at rest (AES-GCM 256-bit, `src/shared/crypto.js`)
- [x] Session key stored in `chrome.storage.session` only (never persisted to disk)
- [x] Migration path exists for plaintext profiles (`_encrypted` flag check)
- [x] `docs/privacy-policy.md` is complete and accurate
- [x] Privacy policy URL is set in the Store Developer Dashboard
- [ ] Store listing "Privacy practices" questionnaire is filled out

## CODE QUALITY

- [x] All tests pass: `npm test` → 160/160
- [x] No TODO/FIXME comments referencing unresolved security issues
- [x] `src/content.js.bak` is excluded from the uploaded ZIP (not in `dist/`)
- [ ] ZIP file created from `dist/` + `assets/` + `manifest.json` only (no `src/`, `node_modules/`, `.git/`)
- [ ] ZIP is under 10 MB

## STORE LISTING

- [x] Extension name: "FormPilot 2026"
- [x] Short description (132 chars): matches `manifest.json` description
- [ ] Long description written (up to 16,000 chars) — describe supported ATS platforms and privacy model
- [ ] At least one screenshot (1280×800 or 640×400) uploaded
- [ ] Promotional tile image uploaded (440×280)
- [ ] Category set to "Productivity"
- [ ] Language set to "English (United States)"
- [ ] Single-purpose justification written for review notes field
- [ ] `docs/permissions.md` content pasted into "Permission justification" field
- [ ] Privacy policy URL entered in the Developer Dashboard

## POST-SUBMISSION

- [ ] Extension reviewed and approved by Chrome Web Store
- [ ] Version tagged in git: `git tag v1.0.0`
- [ ] GitHub release created with the ZIP as an artifact
- [ ] CHANGELOG.md `[Unreleased]` section updated after any post-launch fixes
