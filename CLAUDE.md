# FormPilot 2026 - Project Memory

## What This Project Is
FormPilot is no longer just a Chrome extension.

It is a multi-surface job application product with:
- a Chrome extension for onboarding, autofill, and application tracking
- a Telegram + Node server layer for mobile commands, job search, follow-ups, interview prep, and remote control
- a React web dashboard for viewing and editing the same job-search workflow

The product goal is one end-to-end loop:
1. User installs extension
2. User completes onboarding and stores profile/resume
3. User pairs Telegram
4. User signs into dashboard with Telegram code
5. User edits profile from extension, Telegram, or dashboard
6. Data stays in sync across all three surfaces
7. User fills a live application
8. Application status is visible everywhere

## Current Product Status
- Core extension flow is real and usable
- Telegram/server integration exists and is strategically important
- Web dashboard auth exists, but most dashboard product surfaces are incomplete
- Full platform parity is not done yet
- CAPTCHA handling must be blocker-aware, not bypass-based

## Current Verified Status
- Root extension build: passes via `npm run build:ext`
- Root test suite: passes via `npm test`
- Current verified test count: 28 test files, 463 tests passing
- Web app build: passes via `cd web && npm run build`
- Server syntax: passes via `node --check server/index.js`

## Architecture

```text
manifest.json                 MV3 extension manifest
src/background.js             extension state, fill orchestration, Telegram socket bridge
src/content-src/index.js      content runtime, form scan/fill, blocker handling, UI trigger
src/popup/                    popup UI
src/onboarding/               extension onboarding
src/tracker/                  extension application tracker
src/shared/                   scan/match/resolve/AI/storage helpers

server/index.js               Telegram bot + WebSocket bridge + dashboard auth + Google integrations + job search
web/src/                      React dashboard
```

### Extension
- Owns local profile state, encrypted storage, fill orchestration, resume upload metadata, and application tracker state
- Is currently the strongest part of the product

### Server
- Owns Telegram bot workflows, dashboard authentication, Google integrations, job search, follow-ups, interview prep, and remote extension control
- Currently contains too much critical state in memory and needs persistence hardening

### Dashboard
- Owns browser-based profile/applications/settings surfaces
- Currently has login and shell navigation, but several product pages are placeholders

## Key Flows

### Extension Fill Flow
1. Popup sends `FILL_ACTIVE_PROFILE` to background
2. Background validates sender, decrypts active profile, and sends apply message to content
3. Content scans fields, resolves values, fills what it safely can, and records results
4. Background stores application tracking state and notifies Telegram when paired

### Cross-Surface Sync Flow
1. Extension is paired to server over WebSocket
2. Extension sends profile/application updates to server
3. Telegram commands and dashboard actions write through the server
4. Server forwards profile or job updates back to the paired extension

### Dashboard Auth Flow
1. User gets pairing code from Telegram
2. User signs into dashboard with that code
3. Server issues dashboard token
4. Dashboard uses bearer token for future API calls

## Current Gaps

### Product Gaps
- Dashboard pages are not fully implemented
- Server persistence is not product-grade yet
- Profile schema is richer in some surfaces than others
- End-to-end sync state is not fully observable to the user
- Marketing/support claims are ahead of proven capability in a few places

### Technical Gaps
- Server currently stores key session/auth data in memory (`Map`s)
- Dashboard lacks a complete authenticated API surface for profile, applications, resume, assistant, and settings
- Extension/server/dashboard profile models are not fully unified
- Sync conflict handling and retry semantics are underdefined
- CAPTCHA handling is detection-first but still needs better product UX around pause/resume

## Execution Order

Build the product in this order. Do not jump straight to UI polish.

1. Durable server persistence
2. Real dashboard API surface
3. Complete dashboard product pages
4. Canonical shared profile + application schema
5. Reliable sync status, retries, and conflict handling
6. Better blocker UX in extension, especially CAPTCHA pause/resume
7. Brand-aligned design system and dashboard visual pass
8. End-to-end acceptance testing across extension + server + Telegram + dashboard

## Captcha Policy
CAPTCHAs are not to be solved or bypassed automatically.

Correct product behavior is:
- detect CAPTCHA or human-verification blockers early
- pause automation immediately
- explain clearly that the user must complete the CAPTCHA manually
- automatically resume fill after the blocker clears, when possible
- report blocker state consistently to popup, Telegram, and dashboard

Never implement CAPTCHA solving, evasion, or bypass logic.

## Brand And Design Direction
All product surfaces should match the logo and the established FormPilot palette.

Use the design language in [src/shared/fp-design.css](./src/shared/fp-design.css):
- navy base
- purple primary
- gold accent

Desired product feel:
- intentional
- high-control
- operator-style
- like a job application command center, not a generic SaaS template

Design rules:
- extension, dashboard, and onboarding must feel like one product
- avoid generic Tailwind/Vite placeholder aesthetics
- use the brand palette consistently
- preserve readability and speed over decorative noise

## Important Product Truths
- The extension is the current core product
- Telegram/server is a real product surface, not just an experiment
- The dashboard is important, but currently behind the extension in completeness
- Same-origin iframe support exists; cross-origin iframe access is limited by browser security
- Open shadow DOM is supported; closed shadow DOM cannot be traversed
- Supported adapters are concrete for a limited set of ATS platforms plus a generic fallback
- Do not claim capabilities that are not verified

## Build Commands
```bash
npm run build:ext
npm test
npm run test:coverage

cd web
npm run build

cd ..\server
node index.js
```

## Key Files
```text
src/background.js                    extension state, fill orchestration, Telegram socket bridge
src/content-src/index.js             content runtime and page interaction logic
src/content-src/filler.js            scan -> resolve -> fill loop
src/content-src/domWatcher.js        SPA and dynamic field watching
src/content-src/frameRelay.js        same-origin iframe scanning
src/popup/popup.js                   popup entry
src/onboarding/onboarding.js         extension onboarding
src/tracker/tracker.js               extension application tracker UI

src/shared/aiClient.js               provider clients (Claude/OpenAI/Gemini/Ollama)
src/shared/aiFieldResolver.js        AI field prompt construction for hard fields
src/shared/resumeParser.js           resume parsing
src/shared/jobStore.js               application storage/stats
src/shared/fp-design.css             shared brand tokens

src/adapters/index.js                adapter registry
src/adapters/workday.js
src/adapters/greenhouse.js
src/adapters/lever.js
src/adapters/indeed.js
src/adapters/linkedin.js
src/adapters/ashby.js
src/adapters/taleo.js
src/adapters/icims.js
src/adapters/adp.js

server/index.js                      Telegram bot, WebSocket bridge, dashboard auth, Gmail/Calendar, search
web/src/pages/dashboard/             dashboard surfaces
web/src/components/DashboardLayout.jsx
web/src/pages/Landing.jsx
```

## Critical Rules
1. Popup never handles raw PII. Use masked display flows where required.
2. Crypto stays in the background service worker only.
3. Content scripts do not read/write profile PII directly from storage.
4. All background actions keep strict sender validation.
5. `learningStore.js` remains background-only.
6. AI API calls remain background-only.
7. `npm test` must pass before shipping extension changes.
8. Do not implement CAPTCHA bypassing.
9. Do not overstate support claims such as site count or feature completeness.
10. Do not ship disconnected surfaces. Extension, Telegram, and dashboard changes should move toward one canonical data model.

## Immediate Product Priorities
- Replace in-memory server state with durable persistence
- Add authenticated dashboard APIs for profile, applications, resume, assistant, and settings
- Replace dashboard placeholders with real screens
- Unify schema across extension/server/dashboard
- Add sync status and conflict visibility
- Improve blocker handling for CAPTCHA and other human-required steps
- Align web visuals with the logo and shared brand system

## Product Positioning
FormPilot is a job application copilot:
- extension-first today
- multi-surface tomorrow
- practical automation, not fake magic

Primary competitors:
- Simplify
- Teal
- Jobright

Differentiator:
- strong browser autofill core
- Telegram/mobile workflow
- AI-assisted application workflow
- operator-style job search control surface

## DO NOT
- Add `chrome.storage` PII reads to content scripts
- Expose raw API keys in extension code
- Weaken sender validation in `background.js`
- Auto-submit forms without explicit user intent
- Implement CAPTCHA solving or bypassing
- Keep placeholder pages while claiming full dashboard support
- Preserve outdated product copy that says "no server" or "no account" if the product now depends on server-authenticated flows
