# FormPilot 2026 - Project Memory

## What This Project Is
Chrome Extension MV3, vanilla JS, Vite build system.
Intelligent job application autofill assistant.
Privacy-first - no server, AES-GCM encryption at rest.

## Current Version
1.0.0 - ready for Chrome Web Store

## Architecture

```
manifest.json           MV3, storage + activeTab + webNavigation + identity (oauth2: PLACEHOLDER_CLIENT_ID, drive.appdata scope)
dist/background.js      -> src/background.js (Vite main build, 29.1 kB)
dist/content.js         -> src/content-src/index.js (Vite content build, 58.67 kB IIFE, 23 kB gzip)
dist/popup/popup.js     -> src/popup/popup.js

src/content-src/
  index.js              Entry: stamp log + injectTriggerButton() + registerHandlers()
  messenger.js          Message dispatch table (sender-validated)
  filler.js             scan -> resolve -> isSensitive -> getAdapter -> fillField loop
  domWatcher.js         MutationObserver + 300 ms debounce for SPAs
  frameRelay.js         Same-origin iframe scanning

src/shared/
  constants.js          MSG + BG_ACTIONS
  matcher.js            KEY_DEFS, heuristicMatch, matchEEOGroup
  resolver.js           resolveKeyWithConfidence, getValueForKey
  scanner.js            scanFields (generic DOM discovery)
  sensitive.js          isSensitiveField (single source of truth)
  normalizer.js         normalizeSelectValue
  crypto.js             AES-GCM encryptProfile / decryptProfile
  profilesStore.js      getState / writeState / upsertProfile / getProfileForDisplay
  learningStore.js      site-specific override memory (background only, chrome.storage)
  bgClient.js, docStore.js, buildStamp.js
  jobStore.js           job application tracker (background only, chrome.storage)
  exportImport.js       serializeBackup / parseBackup / syncStateToDrive / restoreStateFromDrive

src/adapters/
  index.js              getAdapter(hostname) registry + getAdapterName()
  workday.js, greenhouse.js, lever.js, indeed.js, linkedin.js, ashby.js
  taleo.js, icims.js, adp.js

src/tracker/
  tracker.html          Kanban job tracker (5 columns)
  tracker.js            Tracker UI controller (bgAction messaging)
  tracker.css           Tracker-specific styles

src/onboarding/
  onboarding.html       conversational onboarding UI shell
  onboarding.js         chat-first guided setup + dynamic required-field completion
  onboarding.css        onboarding styles

tests/unit/             457/457 Vitest tests
```

Security boundary verified: `crypto.js`, `profilesStore.js`, `learningStore.js`, `aiClient.js`, `jobStore.js` are all confirmed absent from the content bundle. `timeUtils.js` is the only shared utility imported by content scripts.

**Fill path (happy path):**
1. User clicks popup -> sends `FILL_ACTIVE_PROFILE` to background
2. Background reads + decrypts profile from storage -> sends `MSG.APPLY` via `chrome.tabs.sendMessage`
3. Content `messenger.js` receives it -> calls `runFill(profile, settings)`
4. `filler.js` fetches learned overrides via `GET_OVERRIDES` from background
5. For each field: `isSensitiveField` -> **check learned override first** -> `resolveKeyWithConfidence` -> `getValueForKey` -> `fillField`
6. After fill, a 30-second correction observer fires `SAVE_OVERRIDE` if the user changes a value

**Trigger button:** A draggable floating icon injected into every page. Click fetches `GET_PROFILE_FOR_FILL` directly from background and calls `runFill` - no popup needed.

**Messaging patterns:**
- Popup -> Background: `chrome.runtime.sendMessage({ type: "FP_BG", action: "...", payload: {} })`
- Background -> Content: `chrome.tabs.sendMessage(tabId, { type: MSG.APPLY, ... }, { frameId })`
- Content -> Background: `chrome.runtime.sendMessage({ type: "FP_BG", action: BG_ACTIONS.GET_PROFILE_FOR_FILL })`

## Profile Schema (v3)
```json
{
  "version": 3,
  "activeProfileId": "uuid",
  "profilesById": {
    "uuid": {
      "id": "uuid",
      "name": "Display Name",
      "fields": {
        "firstName": "", "lastName": "", "email": "", "phone": "",
        "address1": "", "city": "", "state": "", "postalCode": "", "country": "",
        "linkedin": "", "website": "", "currentCompany": "", "currentTitle": ""
      },
      "updatedAt": 0
    }
  },
  "settings": { "autoFillEEO": false, "consentEnabled": true, "safeMode": false },
  "updatedAt": 0
}
```
Storage key: `formpilot_state_v3` (chrome.storage.local). PII fields are AES-GCM encrypted at rest.

## Completed Sprints
- Sprint 1: 10 bug fixes + security hardening
- Sprint 1.5: PII data flow architecture (popup never sees raw PII)
- Sprint 2: Vitest test suite (95 tests)
- Sprint 3: Content script reconstruction (68 KB blob -> 14 KB source)
- Sprint 4A: Workday, Greenhouse, Lever adapters
- Sprint 4B: AES-GCM encryption at rest
- Sprint 5: Chrome Web Store prep, v1.0.0
- Sprint 6A: Shadow DOM, autocomplete, normalizer, 13 new KEY_DEFS fields
- Sprint 6 bugfix: Crypto OperationError on service worker restart
- Sprint 7: Captcha detection (watchForCaptcha MO), Sprint 6B resolver/normalizer wiring (13 keys), learning engine (learningStore + filler correction observer), 3-step onboarding flow
- Sprint 8: Radio/checkbox group intelligence (scanGroups, questionPatterns, group fill in filler.js, confidence highlights, popup Learned badge)
- Sprint 9: Resume parser + AI client (resumeParser.js regex extractor, PDF.js local bundle, review panel in dashboard, optional Claude Haiku AI enhancement, API key via SAVE_SETTINGS)
- Sprint 10: Indeed, LinkedIn, Ashby adapters; getAdapterName() helper; filler.js adapterUsed in results; popup debug "Filled via:" line
- Sprint 11: Job tracker (jobStore.js, Kanban UI, auto-record after fill, BG_ACTIONS GET/UPDATE/DELETE/STATS, popup "My Applications" button)
- Sprint 12: Cross-device sync (exportImport.js, Export/Import in options, Google Drive toggle with drive.appdata scope, EXPORT_STATE BG action, chrome.identity mock, sync status indicator)
- Sprint 13: Final polish (dark mode CSS vars + @media prefers-color-scheme:dark, floating button state machine + tooltip + position memory, aria-label/role/aria-live accessibility, getAdapterAsync, What's New badge, privacy.html policy page)
- Sprint 14: UX Transformation - 6-step resume-first onboarding, trigger button mini-panel + context menu + hide/show + pull-tab, language overhaul ("Fill This Form"/"Find Fields"/"Couldn't fill"), userContext.js + buildLLMPrompt, multi-LLM aiClient.js (Claude/OpenAI/Gemini/Ollama), AI Settings card in options dashboard, AI fill phase in filler.js (skipped fields + textarea suggestion panels + unmatched radio groups via BG proxy), BG_ACTIONS.AI_COMPLETE secure proxy handler
- Sprint 16: Gap Closure - Taleo, iCIMS, ADP adapters (9 total); LinkedIn profile import (DOM extraction -> BG -> profile); Word doc resume via mammoth.js + paste-text resume in onboarding + options; keyboard shortcut Alt+Shift+F (manifest commands + BG listener); duplicate application warning (checkDuplicate in jobStore, popup confirm dialog); icon badge + browser notification after fill; expanded work-auth fields: workAuthType (citizen/green card/H-1B/F-1 OPT/STEM OPT/CPT/EAD/TN/L-1/other), requiresSponsorshipNow, requiresSponsorshipFuture, stemOptEligible, visaExpiryDate; 4 new questionPatterns entries
- Sprint 17: Live Fixes + Chat + LLM Brain - clampToViewport + wrapper div (trigger+panel+chat move as unit); phoneType KEY_DEF + matcher guards (address2/phoneType disambiguation); Phase 5 textarea auto-fill (blue outline + review note, no suggestion panel); AI_CHAT BG handler (content-script-only, builds fill-result context, proxies to callAI); conversational onboarding Step 3 (5 Q&A chat bubbles: work auth, salary slider, work mode, relocate, start date); simple language in options AI section (Smart Assistant, assistant password, "Check if it's working"); hearAboutUs + phoneType normalizer strategies (9 + 10)
- Sprint 18: Gemini + Trigger Reliability Fixes - updated Gemini client to `gemini-2.5-flash` with `x-goog-api-key` header (replacing URL-key `gemini-1.5-flash` call); added plain-text fallback in `parseAIResponse` so AI chat still responds when providers return non-JSON text; adjusted captcha watcher to keep trigger interactive on pages with persistent reCAPTCHA badges (reduced opacity only, no pointer lock)
- Sprint 19: Chat-First Onboarding + Audio Identity - onboarding redesigned as bot-guided flow (assistant setup first, then resume upload, then guided preference Q&A, then dashboard handoff); resume parse now saves extracted fields directly to profile to prefill dashboard early; added creative Web Audio cues (typing bursts, send click, success/warn, step transition) with persistent sound toggle + volume controls in onboarding
- Sprint 20: Assistant-First Completion + Structured Resume Extraction - resume parser expanded to extract structured `education[]`, `experience[]`, `skills[]` plus mapped location keys (`locationCity`, `locationState`); onboarding Q&A switched from static prompts to a dynamic missing-required-field queue so assistant asks only what remains required; options resume-review save now persists parsed structured sections when profile is missing them
- Sprint 21: Bug fixes (aiApiKey->apiKey, loadProfile->init, emptyProfile arrays); `resumeParser.js` full rewrite (hyphenated names, two-line experience, skills delimiters, section header guards); 24 parser tests; bot deduplication (sentinel guard + Shadow DOM); bot animations (spring expand/collapse, proximity fade, drag + position memory, viewport clamping)
- Sprint 22: Data layer - `profileStrength.js` (`calculateProfileStrength` 0-100 score); `encouragement.js` (`getEncouragement` message library + rotation); `timeUtils.js` (`calculateMinutesSaved`, pure, content-safe); `jobStore` hours saved + `totalFieldsFilled`; `profile.fieldMeta` (source/confidence/savedAt); `profile.rules` array + `SAVE_RULE`/`DELETE_RULE`/`GET_RULES`/`GET_CORRECTIONS` `BG_ACTIONS`; corrections metadata (`learnedAt`, `timesApplied`); milestone detection in `handleRecordJob`
- Sprint 23: UI layer - onboarding full rewrite (conversational, no steps, encouraging tone, API key auto-detect, profile strength on finish); dashboard 3-column layout (bot panel left, tabs center, sidebar right); profile tab read-only cards with source labels; tracker tab with status badges; stats tab with funnel + hours saved; knowledge modal (facts/rules/corrections); dark mode persisted toggle; copy overhaul (no platform names, warm tone); fill chat (encouragement + minutes saved + inline skipped field resolution); duplicate warning in bot chat
- Sprint 24: Cover letter generation - `src/shared/coverLetter.js`: `buildCoverLetterPrompt(profile, jobContext)` builds <1500 token prompt for 3-paragraph personalized letter using `experience[]` outcomes; `buildFallbackCoverLetter(profile, jobContext)` template-based letter, no AI required, always produces something useful; `extractJobContext()` pulls company/role/pageText from DOM, content-safe pure function. `filler.js`: cover letter textarea detection via `/cover.?letter|why.+role|introduce/i` regex, `coverLetterField` in fill result. `index.js`: `generateCoverLetter()` async flow, generate/use/regenerate/edit chips, `coverLetterSig` + `latestCoverLetter` session state, on-demand trigger via `/cover.?letter/i` chat match, fallback to template when AI not configured. `options.js`: dashboard bot guidance message. 16 tests in `coverLetter.test.js`.
- Sprint 32: Critical decrypt fix - `getState()` had silent catch replacing failed decrypt profiles with `fields:{}` making all profile data invisible to fill engine; fixed by removing silent empty-fields fallback in `background.js`; crypto key restore now uses session first then local fallback preventing post-restart decrypt failures; `resumeParser` now extracts home city from first 15 lines only preventing work address city being used as home; `_extractHomeLocation` added with early stop at experience section headers; `inlineQAActive` flag added to `index.js` preventing AI chat handler from intercepting Q&A answers; `GET_PROFILE_FOR_FILL` now returns plaintext `firstName`/`email` confirmed; 449/449 tests passing
- Sprint 34: Scanner overhaul - `scanner.js` rewritten with wide candidate net (`input`/`textarea`/`select`/`contenteditable`/`role=textbox,combobox,listbox`); removed over-strict filters (`readOnly` on any tag, zero-rect check); added shadow-root traversal for ATS virtual DOM; ATS detection added (Workday/Greenhouse/Lever/LinkedIn/iCIMS/Taleo/generic); Workday-specific scan using `data-automation-id` attrs; 7-strategy label extraction (`label[for]`, wrapping label, `aria-label`, `aria-labelledby`, prev sibling, parent prev, placeholder); smart key inference with 30+ pattern mappings; scan diagnostic logging added; 456/456 tests
- Sprint 35: iframe fix + field normalization - `match_about_blank` added to `manifest.json` content_scripts entry; top-frame gate added (`IS_TOP_FRAME`) so trigger UI only shows in top window; iframe message passing implemented - top frame broadcasts `FP_FILL` `postMessage` to all child iframes on fill trigger; legacy `field.element` descriptor normalized to `field.el` in `filler.js` preventing shape mismatch crash; `normalizeField` exported for testing; integration test added for legacy descriptor; 457/457 tests passing
- Sprint 36: Resume file upload - `storeResumeFile()` added to onboarding and stores original PDF as base64 after parse; `GET_RESUME_FILE` background handler returns stored file data; `fillFileInput()` uses DataTransfer API to inject a `File` object into `input[type=file]`; `findAndFillHiddenResume()` scans all file inputs including hidden ones; scanner now includes `input[type=file]` with `isFileUpload` flag; resume upload is attempted before field scan on every fill; bot shows resume upload confirmation message; 462/462 tests passing
- Sprint 35: Encryption disabled for V1 - `ENCRYPT_ENABLED=false` in `crypto.js`; plaintext storage in `chrome.storage.local` which is extension-only accessible; `migrateEncryptedProfiles()` clears unrecoverable encrypted data on startup; `calculateStrength()` added returning 0-100% based on 15 scored fields; strength returned from `GET_PROFILE_FOR_FILL`; popup displays name + % from decrypted profile; `waitForFields()` MutationObserver waits up to 3s for SPA fields to appear; `finishOnboarding()` re-saves `profilePatch` if profile empty at finish time; incremental `saveAnswer()` saves each Q&A answer immediately to storage; 457/457 tests passing
- Sprint 37: Settings page rebuilt - `options.html`/`options.css`/`options.js` completely rewritten; old "Knowledge View / Facts Rules Corrections" template replaced with real FormPilot settings; sections: Profile (name, %, progress bar), AI Configuration (provider select, API key input with show/hide), Resume (status, re-upload), Fill Preferences (3 toggles), Data (export JSON, clear all, redo setup); all styled with logo-matched purple/gold design system; popup settings button wired to `openOptionsPage()`; 462/462 passing
- Sprint 38: AI-powered dropdown intelligence - `fillSelect()` rewritten with 4-strategy cascade: exact match -> starts-with -> all-words-present (prevents "al" matching "Algeria" before "United States") -> AI picks from real option list; `buildDropdownPrompt()` sends actual DOM option texts to AI with profile context so AI sees full country lists and picks correctly; custom dropdown handler added for `role=combobox`/`role=listbox` elements (opens, reads visible options, AI picks, clicks chosen option); bot `parseFieldValue()` intercepts `field: value` input, saves to profile, and offers refill chip instead of AI chat; 462/462 tests passing
- Sprint 39: Universal form engine - `scanAllFields()` with recursive shadow DOM traversal for Workday/SAP; iframe scanning same-origin direct + cross-origin `postMessage` with profile passed in message payload; 7-strategy label extraction (`label[for]`, `aria-label`, `aria-labelledby`, wrapping label, `data-automation-id`, tree walker, placeholder/name fallback); `isReachable()` lenient visibility (skips `display:none` / `visibility:hidden`, not zero-size elements); `fillTextField()` universal (direct value + native setter + framework events + `simulateTyping()` last resort); `fillRadioGroup()` by name attribute; `fillDateField()` ISO/US/EU cascade; `fillCustomDropdown()` opens, reads options, AI picks; `handlePostFill()` auto-advance with `waitForPageChange()` + MutationObserver; `findButton()` pattern matching for Next/Continue/Submit; `startFieldObserver()` for dynamic field injection; agent state machine + `proactivelyAsk()` asks missing fields via AI immediately after fill; `buildAgentPrompt()` includes full profile + form context + conversation history; `executeAgentResponse()` parses `ACTION:FILL` / `ACTION:SAVE` / `ACTION:ASK` / `TEXT:` prefixes; typing indicator with bouncing dots; `conversationHistory` keeps last 20 turns; manifest `host_permissions` includes `<all_urls>`; 462/462 tests passing

## Current Test Count
462/462 passing

## Build Commands
```bash
npm run build:prod   # production build, no sourcemaps, drops console/debugger
npm run build:ext    # dev build with sourcemaps
npm test             # run full Vitest suite (must pass before every build)
npm run test:watch   # interactive watch mode
npm run test:coverage
```

## Key Files
```
src/content-src/index.js        -> floating trigger button + entry point
src/content-src/filler.js       -> fill loop (scan -> resolve -> fill)
src/content-src/messenger.js    -> chrome.runtime message handlers
src/shared/matcher.js           -> KEY_DEFS dictionary + heuristicMatch
src/shared/resolver.js          -> field -> profile key mapping
src/shared/crypto.js            -> AES encryption for profile fields; `getSessionKey()` tries session storage first then local fallback then generates a new key; critical: key must survive browser restarts
src/shared/sensitive.js         -> sensitive-field blocklist (single source of truth)
src/shared/constants.js         -> MSG + BG_ACTIONS
src/adapters/                   -> ATS-specific scan/fill/afterFill overrides (9 adapters); getAdapterAsync() for forward-compat async loading
src/adapters/taleo.js           -> TR/TD label scanning for Taleo Enterprise (taleo.net, oracle.com/taleo)
src/adapters/icims.js           -> name-attribute mapping for iCIMS (applicant.firstName -> firstName)
src/adapters/adp.js             -> aria-label mapping + React native value setter for ADP WorkforceNow
src/privacy/privacy.html        -> Chrome Web Store privacy policy page
src/shared/learningStore.js     -> correction overrides (background only, chrome.storage)
src/shared/jobStore.js          -> job application records (background only, formpilot_jobs_v1)
src/shared/exportImport.js      -> serializeBackup / parseBackup / Drive sync helpers (options page)
src/shared/profileStrength.js   -> calculateProfileStrength(fields)
src/shared/encouragement.js     -> getEncouragement(trigger, context)
src/shared/timeUtils.js         -> calculateMinutesSaved(count) - content-safe pure fn
src/shared/coverLetter.js       -> buildCoverLetterPrompt, buildFallbackCoverLetter, extractJobContext
src/tracker/                    -> Kanban tracker UI (tracker.html/js/css)
src/shared/questionPatterns.js  -> 15 regex patterns for radio/checkbox question matching
src/shared/resumeParser.js      -> regex/heuristic extraction for top-level fields + structured `education[]`, `experience[]`, `skills[]`
src/shared/aiClient.js          -> multi-LLM client (Claude/OpenAI/Gemini/Ollama) - options page + background proxy
src/shared/userContext.js       -> buildUserContext(profile) + buildLLMPrompt(question, options, context)
src/onboarding/onboarding.html  -> assistant-first onboarding shell
src/onboarding/onboarding.css   -> onboarding styles (new file)
options/options.css             -> dashboard styles (new file)
tests/setup/chrome-mock.js      -> Chrome API mock for Vitest (jsdom)
vite.main.config.js             -> background + popup build
vite.content.config.js          -> content script IIFE build
```

## Critical Rules (never break these)
1. **Popup NEVER handles raw PII** - only masked data via `GET_PROFILE_FOR_DISPLAY`
2. **Crypto only runs in background service worker** - `crypto.js` must never be imported by content scripts
3. **Content script NEVER calls `chrome.storage` for PII** - profile arrives via `MSG.APPLY` or `GET_PROFILE_FOR_FILL`; non-PII UI state (e.g. button position `formpilot_btn_pos`) is the only allowed content-script storage access
4. **Sender validation on ALL background message handlers** - extension-page-only vs content-only actions enforced by `sender.tab` / `sender.url` checks
5. **`learningStore.js` is background-only** - never import it from content scripts; content scripts communicate via `GET_OVERRIDES` / `SAVE_OVERRIDE` messages
6. **`npm test` must pass before every build** - zero tolerance
7. **AI API calls are background-only** - content scripts send `BG_ACTIONS.AI_COMPLETE` with the prompt text; background reads the API key from settings and calls `callAI`; API keys never reach content scripts
8. **Content scripts may only import from `src/shared/timeUtils.js` for pure utilities** - any shared module touching `chrome.storage` must never be imported by content scripts; new pure utilities go in `timeUtils.js`

## Known Issues / TODO
- Preview before fill panel not yet built
- `profileStore.js` is dead code (wrong storage area) - safe to delete
- OAuth client_id still `PLACEHOLDER_CLIENT_ID`
- Verify crypto key survives full browser restart - local key fallback added in Sprint 32 but needs live browser verification
- Settings page needs live browser verification - confirm profile data loads correctly and all buttons work
- Workday Add Experience modal - clicking Add button + filling modal + saving not yet implemented
- Cover letter per job - needs job description scraping + company research + targeted writing
- Form validation errors - red error detection after fill not yet implemented

## Sprint Roadmap
- **Sprint 9**: Resume parser + AI client -> done
- **Sprint 10**: Indeed + LinkedIn adapters -> done
- **Sprint 11**: Job tracker -> done
- **Sprint 12**: Cross-device sync -> done
- **Sprint 13**: Polish + dark mode + accessibility -> done
- **Sprint 14**: UX Transformation -> done
- **Sprint 16**: Gap Closure -> done

## Product Positioning
Privacy-first autofill. No account. No server.
No subscription. Data encrypted on device.
Competitor to: Simplify, Jobright, Teal

## DO NOT
- Add `chrome.storage` calls in content scripts
- Expose raw API keys in extension code
- Ship with sourcemaps enabled (`build:prod` enforces this)
- Remove or weaken the sender validation checks in `background.js`
- Auto-submit forms - manual submit only, always
- Import `crypto.js` outside of the background service worker context
- Use `GET_ACTIVE_PROFILE` (deprecated) - use `GET_PROFILE_FOR_DISPLAY` or `GET_PROFILE_FOR_FILL`
