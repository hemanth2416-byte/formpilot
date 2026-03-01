# FormPilot 2026 — Permission Justifications

This document explains why each permission listed in `manifest.json` is required.
It is intended for Chrome Web Store reviewers and for users who want to understand
what access the extension needs and why.

---

## Permissions

### `storage`

**Why it's needed:**
FormPilot stores the user's profile data (name, email, phone, address, etc.)
locally in `chrome.storage.local` so it persists across browser sessions.
The extension never sends this data to any remote server.

All personally-identifiable fields are encrypted with AES-GCM 256-bit
encryption before being written to storage. The encryption key lives only in
`chrome.storage.session` (cleared when the browser closes) and is never
persisted to disk or transmitted anywhere.

**Minimum required?** Yes — `storage` is the only permission that allows
persistent key-value storage in an extension service worker.

---

### `activeTab`

**Why it's needed:**
When the user clicks "Fill Form" in the popup, the extension injects a
one-time fill command into the currently active tab via
`chrome.tabs.sendMessage`. `activeTab` grants access to the current tab
only for the duration of that user-initiated action.

**Minimum required?** Yes — without `activeTab`, the background service
worker cannot identify which tab the popup belongs to and cannot send a
message to the content script running there.

---

### `webNavigation`

**Why it's needed:**
The content script uses `chrome.webNavigation.onHistoryStateUpdated` to
detect Single-Page Application (SPA) navigation events on Workday,
Greenhouse, and Lever. These ATS platforms navigate between application
steps without a full page reload; a standard `DOMContentLoaded` listener
would miss those transitions. `webNavigation` lets the content script
re-scan the DOM when a new step renders.

**Minimum required?** Yes — `tabs` or `activeTab` alone do not surface
navigation events within an already-loaded page.

---

## Host Permissions

### `<all_urls>`

**Why it's needed:**
Job applications on Workday, Greenhouse, and Lever are hosted on thousands
of unique employer subdomains (e.g., `mycompany.wd5.myworkday.com`,
`boards.greenhouse.io`, `jobs.lever.co`). It is not feasible to enumerate
every employer subdomain in the manifest.

The content script runs only in document-idle context and performs no
network requests. It reads the DOM to detect form fields and optionally
fills them — it does not transmit any data off-device.

**Deferred (post-launch):** We plan to narrow this to
`*://*.myworkday.com/*`, `*://*.greenhouse.io/*`, and
`*://*.lever.co/*` once per-site host-permission prompts are validated
across the full range of employer domains. See `CHANGELOG.md` "Deferred"
section.

---

## Permissions NOT requested

| Permission | Why it's absent |
|---|---|
| `scripting` | Removed in Sprint 1; `activeTab` + content scripts cover the use case without `scripting` |
| `cookies` | Not needed — no session management |
| `tabs` | Not needed — `activeTab` is sufficient for popup→content messaging |
| `identity` | Not needed — no sign-in or OAuth |
| `nativeMessaging` | Not needed — no native host communication |
| `notifications` | Not needed — feedback is shown in the popup UI |
