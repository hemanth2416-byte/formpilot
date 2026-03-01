# FormPilot 2026 — Changelog

---

## [1.0.0] — 2026-02-21

### Summary (Sprints 1–5)

- **Sprint 1** — 10 security/correctness fixes: removed `scripting` permission, added CSP, masked PII in popup, fixed resolver location keys, added dispatch-table router to background.js, fixed sensitive-word false positives, tightened `web_accessible_resources`.
- **Sprint 1.5** — PII data-flow hardening: split `GET_ACTIVE_PROFILE` into `GET_PROFILE_FOR_DISPLAY` (masked, extension pages only) and `GET_PROFILE_FOR_FILL` (unmasked, content scripts only via `FILL_ACTIVE_PROFILE` relay — profile never touches the popup).
- **Sprint 2** — Codebase audit + Vitest setup: 95 unit tests passing across constants, sensitive, resolver, matcher, background.
- **Sprint 3** — Replaced 68 KB pre-compiled content blob with 12 KB ES-module source tree (`src/content-src/`); 125/125 tests; `CSS.escape` polyfill for jsdom.
- **Sprint 4A** — ATS adapter registry: Workday (React native-setter + `data-automation-id` key map), Greenhouse (`data-field` key map), Lever (name-attribute map + `afterFill` auto-advance); 20 new adapter tests.
- **Sprint 4B** — AES-GCM 256-bit PII encryption at rest (`src/shared/crypto.js`); session key in `chrome.storage.session`; migration-safe (`_encrypted` flag); background.js encrypts on write / decrypts on read; 15 new crypto tests.
- **Sprint 5** — Chrome Web Store prep: version → `1.0.0`; description under 132 chars; `esbuild.drop: ['console','debugger']` in both Vite configs; `build:prod` alias; `docs/permissions.md`, `docs/privacy-policy.md`, `docs/store-submission-checklist.md`; production build: 0 console.* statements, 0 source maps.

**Final test count:** 160/160
**Production build:** background.js = 13.50 kB, content.js = 14.17 kB (gzipped ~4–5 kB)

### Deferred to post-launch

- Narrow `host_permissions` from `<all_urls>` to explicit ATS domains (`*.myworkday.com`, `*.greenhouse.io`, `*.lever.co`) once per-domain coverage is validated.
- Add Ashby and iCIMS adapters (`src/adapters/ashby.js`, `src/adapters/icims.js`).
- `chrome.storage.sync` backup with conflict-resolution UI (options page).
- Options page audit: verify masked PII display, profile CRUD, EEO toggle.

---

## Sprint 4A — ATS Adapters

### Architecture

Introduced an **ATS adapter registry** (`src/adapters/index.js`) that maps
hostname patterns to site-specific scan/fill overrides. The generic scanner
and filler remain the fallback for all unrecognised domains.

**Adapter contract:**
```
{ name, matches(hostname), scanFields(root)?, fillField(el, value)?, afterFill(settings)? }
```
`null` in any optional slot means "use the generic implementation".

**Three built-in adapters:**

| Adapter | File | Trigger hostname | Overrides |
|---|---|---|---|
| Workday | `src/adapters/workday.js` | `*.myworkday.com` | `scanFields`, `fillField` |
| Greenhouse | `src/adapters/greenhouse.js` | `*.greenhouse.io` | `scanFields` |
| Lever | `src/adapters/lever.js` | `jobs.lever.co` | `scanFields`, `afterFill` |

**Workday:**
- `scanFields`: enriches generic scan with `data-automation-id` → profile key
  pre-resolution (bypassing label-text resolver for those fields):
  `legalNameSection_firstName→firstName`, `legalNameSection_lastName→lastName`,
  `email→email`, `phone-number→phone`, `addressSection_city→city`,
  `addressSection_state→state`, `addressSection_postalCode→postalCode`.
- `fillField`: uses `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,
  'value').set` to bypass React's synthetic value tracking.

**Greenhouse:**
- `scanFields`: enriches scan with `data-field` → profile key pre-resolution:
  `first_name→firstName`, `last_name→lastName`, `email→email`, `phone→phone`,
  `location→city`, `linkedin_profile→linkedin`, `website→website`.

**Lever:**
- `scanFields`: pre-resolves Lever name attributes: `name→fullName`,
  `email→email`, `phone→phone`, `org→currentCompany`, `urls[LinkedIn]→linkedin`.
- `afterFill(settings)`: clicks `.application-btn` or `[data-qa="btn-submit"]`
  to advance multi-step forms — only when `settings.autoAdvance === true`
  (default false, never fires automatically).

### filler.js integration (`src/content-src/filler.js`)

- Imports `getAdapter` from the registry.
- Selects adapter via `getAdapter(window.location.hostname)` at fill time.
- Falls back to generic `scanFields` and `fillField` on non-ATS domains.
- Added support for `field.resolvedKey` (pre-resolved by adapter) — skips the
  label-text resolver and uses `confidence: 1.0` for those fields.
- Calls `adapter?.afterFill?.(settings)` after the fill loop.

### Tests (`tests/unit/adapters.test.js`) — **20 new tests**

- Registry lookup for each adapter (exact and subdomain hostnames).
- `null` return for unknown hostnames.
- Shape validation: all three slots present, at least one non-null override.
- Workday `fillField`: spy confirms `Object.getOwnPropertyDescriptor` is called
  with `HTMLInputElement.prototype` and `"value"`.
- Lever `afterFill`: click suppressed when `autoAdvance: false`/`undefined`;
  fires for both `.application-btn` and `[data-qa="btn-submit"]` when `true`.
- Greenhouse slot assertions (`fillField: null`, `afterFill: null`).

---

## Sprint 4B — PII Encryption at Rest

### Architecture (`src/shared/crypto.js`)

Implemented AES-GCM 256-bit encryption for profile PII using the Web Crypto API.

**Session key management:**
- `getSessionKey()`: generates an extractable key on first call, exports the raw
  bytes, and stores them in `chrome.storage.session` (cleared on browser close —
  never written to disk). Re-imports as non-extractable for use. Subsequent calls
  return the in-memory cached key.
- If `chrome.storage.session` is unavailable (content script context), falls back
  to the in-memory cache only.

**Encryption / decryption:**
- `encrypt(plaintext)`: random 12-byte IV per call, AES-GCM ciphertext, returns
  `base64(iv || ciphertext)`. IV randomness means two encryptions of the same
  value always produce different ciphertexts.
- `decrypt(ciphertext)`: splits IV from payload and decrypts.

**Profile helpers:**
- `encryptProfile(profile)`: encrypts all `PII_FIELDS` in `profile.fields`,
  leaves `id`, `name`, `updatedAt` in plaintext, adds `_encrypted: true`.
- `decryptProfile(profile)`: decrypts PII fields and removes `_encrypted` flag.
  If `profile._encrypted` is not `true`, returns profile unchanged —
  transparent migration for existing plaintext profiles.

```js
export const PII_FIELDS = [
  'email', 'phone', 'address', 'address1', 'address2',
  'city', 'state', 'zip', 'postalCode', 'country',
  'linkedin', 'website', 'firstName', 'lastName', 'fullName'
];
```

### background.js integration

- `writeState(state)`: calls `encryptProfile()` on every profile in
  `state.profilesById` before writing to `chrome.storage.local`. Storage always
  holds encrypted profiles.
- `getState()`: calls `decryptProfile()` on every profile read from storage.
  The in-memory state cache always holds decrypted (plaintext) profiles.
- **Migration safety**: `decryptProfile` returns profiles without `_encrypted:
  true` unchanged — existing users' data is migrated transparently on the next
  read-then-write cycle.

### Tests (`tests/unit/crypto.test.js`) — **15 new tests**

- `encrypt()` returns a string ≠ the input.
- `decrypt(encrypt(x)) === x` round-trip (including unicode / emoji).
- Two `encrypt()` calls on the same plaintext return different ciphertexts (IV randomness).
- `encryptProfile()`: PII fields are no longer plaintext, `id`/`name`/`updatedAt`
  untouched, `_encrypted: true` added, original object not mutated.
- `decryptProfile(encryptProfile(p))` deep-equals original profile.
- `decryptProfile` on non-encrypted profile returns it unchanged.
- `PII_FIELDS` is a non-empty string array including core identity fields.

### chrome-mock.js

Added `chrome.storage.session` mock (`get`/`set`/`remove`) so `getSessionKey`
can run in the test environment without errors. `afterEach` re-applies the
default `{}` return so each test file gets a fresh key generation flow.

---

## Sprint 3 — Content Script Reconstruction

### Replaced pre-compiled blob with ES module source

`src/content.js` (pre-compiled 68 KB IIFE blob) has been replaced with a
proper ES module source tree under `src/content-src/`. The old blob is
preserved as `src/content.js.bak`.

**New files:**

| File | Role |
|---|---|
| `src/content-src/index.js` | Entry point — logs stamp, calls `registerHandlers()` |
| `src/content-src/messenger.js` | Chrome runtime message dispatch table |
| `src/content-src/filler.js` | Scan → resolve → fill loop, `clearFills` |
| `src/content-src/domWatcher.js` | MutationObserver + 300 ms debounce for SPA forms |
| `src/content-src/frameRelay.js` | Same-origin iframe scanning |

**Security contracts (identical to blob):**
- No `chrome.storage` calls in the content script context.
- Sender validation in `messenger.js`: messages from IDs ≠ `chrome.runtime.id`
  are silently dropped.
- Profile data arrives via `MSG.APPLY` from background or is self-fetched via
  `GET_PROFILE_FOR_FILL`.

**vite.content.config.js changes:**
- Entry point: `src/content-src/index.js` (was the minified blob directly).
- Added `@shared` alias → `src/shared/`.
- Format remains `iife`, `name: undefined` (no global leak).

**dist/content.js:** 12 KB (was 68 KB — shared modules are no longer duplicated
inline; they are imported and tree-shaken by Vite).

### Tests (`tests/unit/filler.test.js` + `tests/unit/domWatcher.test.js`) — **30 new tests**

**filler.test.js (20 tests):**
- `fillField`: text/textarea/select-by-value/select-by-label/checkbox/file(→false)/hidden(→false),
  event dispatch for React compatibility.
- `clearFills`: resets value + removes attribute, returns count.
- `runFill` integration: email filled via `autocomplete` attribute,
  `data-formpilot-filled` set, password blocked, file blocked,
  no-profile-value skipped, nested and flat profile shapes handled.

**domWatcher.test.js (10 tests):**
- input/select/textarea added → callback fires.
- `div` added → no callback.
- Element removed → no callback.
- Rapid additions debounced to one call.
- Nested inputs in container detected.
- `stopWatcher` prevents further callbacks.
- Second `startWatcher` replaces first observer.
- Callback fires after exactly 300 ms (not at 299 ms).

**Infrastructure fixes:**
- Added `CSS.escape` polyfill to `tests/setup/chrome-mock.js` — jsdom does
  not expose the global `CSS` object, but `scanner.js` calls `CSS.escape()` to
  build `label[for="..."]` selectors.

---

## Sprint 2 — Content Script Audit + Test Suite

### Content Script Blob Audit (Task 1)

**Size:** 245 lines, 70,088 bytes (~68 KB). One massive minified IIFE on line 3.

**Source status:**
- No `src/content/` or `src/scripts/` directory exists.
- No TypeScript source files found.
- `vite.content.config.js` takes the blob itself as input — there is no generate step.
- `src/shared/scanner.js` exists as a readable ES module (`scanFields()`) but is **not
  imported by the content script** — the blob contains a duplicate inline implementation.

**Compatibility finding:** The content script message listener already handles
`"FORMPILOT_APPLY"` (the canonical Sprint 1 constant) as a literal string alongside
the deprecated `APPLY_FILL` / `APPLY_FILLS` names. The Sprint 1.5 `FILL_ACTIVE_PROFILE`
background handler sends `MSG.APPLY = "FORMPILOT_APPLY"`, so the fill path works correctly
without modifying the blob.

**Technical debt in the blob (Sprint 3 must fix):**
- `DEFAULT_EEO` object still contains hardcoded demographic values
  (`{gender: "male", raceEthnicity: ["asian"], ...}`). The Sprint 1 Fix (emptying this
  to `{}`) was applied to `matcher.js` but NOT to the pre-compiled blob.
- Inline `qt[]` sensitive keyword list is not synced with the updated `sensitive.js`.
  Sprint 3 must replace the blob with proper source modules importing from `src/shared/`.

---

### Test Suite Setup (Tasks 2–3)

**Installed:** `vitest@4`, `@vitest/coverage-v8`, `jsdom` as devDependencies.

**New files:**
- `vitest.config.js` — environment: jsdom, setupFiles, coverage include `src/shared/**`
- `tests/setup/chrome-mock.js` — global Chrome API mock:
  - `chrome.runtime.onMessage.addListener` captured into `_messageListeners[]`
  - `dispatchExtMessage(message, sender)` helper for test dispatch
  - `onInstalled`/`onStartup` stubs so background.js can import cleanly
  - `afterEach`: resets mock return values but does NOT clear `_messageListeners`
    (background.js registers its listener once at module-import time; clearing the
    array would break all tests after the first in background.test.js)

**New scripts in package.json:**
- `npm test` — `vitest run` (CI mode, exits after one pass)
- `npm run test:watch` — interactive watch mode
- `npm run test:coverage` — run with V8 coverage report

---

### Bug Discovered and Fixed — `sensitive.js` false positives (Task 5)

Tests exposed **two false positive regressions** introduced in Sprint 1's sensitive field
blocker overhaul:

**Bug 1 — `"bank"` whole-word too broad:**
`"bank"` in `SENSITIVE_WORDS` correctly blocked "Citibank" and "bankruptcy" (whole-word
guard prevents substring hits), but it still blocked non-financial fields:
- `"bank holiday availability"` — `"bank"` is a whole word → blocked (incorrect)
- `"question bank selection"` — `"bank"` is a whole word → blocked (incorrect)

**Bug 2 — `"iban"` substring matched inside `"Citibank"`:**
`"iban"` in `SENSITIVE_PHRASES` uses substring matching. `"citibank"` contains the
sequence i-b-a-n at positions 3–6, triggering a false positive on brand-name fields.

**Fix (in `sensitive.js`):**
- Removed `"bank"` from `SENSITIVE_WORDS`.
- Added specific banking phrases to `SENSITIVE_PHRASES`: `"bank account"`, `"bank details"`,
  `"bank transfer"`, `"bank statement"`.
- Moved `"iban"` from `SENSITIVE_PHRASES` to `SENSITIVE_WORDS`. As a whole-word token,
  IBAN cannot match inside "citibank" because the trailing "k" fails the end-boundary check.

---

### Test Results (Task 9)

**95 / 95 tests passing — 0 failures.**

| File | Tests | Result |
|---|---|---|
| `tests/unit/constants.test.js` | 11 | ✅ |
| `tests/unit/sensitive.test.js` | 25 | ✅ (after sensitive.js fix) |
| `tests/unit/resolver.test.js` | 22 | ✅ |
| `tests/unit/matcher.test.js` | 21 | ✅ |
| `tests/unit/background.test.js` | 16 | ✅ |

Key coverage areas:
- `constants.test.js` — MSG canonical names, BG_ACTIONS, no duplicate values
- `sensitive.test.js` — 16 SHOULD BLOCK cases + 9 SHOULD NOT BLOCK false-positive regressions
- `resolver.test.js` — city/state key fix, dotted EEO confidence, travel false positive
- `matcher.test.js` — DEFAULT_EEO empty, isReferralLike via all text sources, isPickerLike cap
- `background.test.js` — sender validation (GET_PROFILE_FOR_DISPLAY, GET_PROFILE_FOR_FILL,
  FILL_ACTIVE_PROFILE), SAVE_STATE validation, full vs. masked profile delivery

---

### Build (Task 10)

`npm run build:ext` — **CLEAN, no errors or warnings.**

| Artifact | Size |
|---|---|
| `dist/background.js` | 12.23 kB (gzip 3.91 kB) |
| `dist/popup/popup.js` | 13.97 kB (gzip 4.64 kB) |
| `dist/content.js` | 69.77 kB (gzip 20.43 kB) |

---

## Sprint 1.5 — Data Flow Architecture Fix

> Hotfix for the autofill regression introduced by Sprint 1 Fix 4A.
> No new features — architecture only.

### Problem
Sprint 1 Fix 4A masked the profile returned by `GET_ACTIVE_PROFILE`. This
was correct in principle but caused a regression: the popup was passing that
masked profile directly to the content script for autofill, so form fields
were filled with redacted values (`he***@gmail.com`, starred phone digits,
truncated addresses).

Root cause: popup and content script both consumed the same
`GET_ACTIVE_PROFILE` action. One caller needed masked data; the other needed
full data. Using a single action made it impossible to satisfy both.

### Solution
Introduced three new constructs:

**`GET_PROFILE_FOR_DISPLAY` (BG action)**
- Only callable by extension pages (`sender.url` must start with
  `chrome-extension://`).
- Returns `maskProfile(activeProfile)` — safe for UI rendering.
- Used by `bgGetActiveProfile()` in popup.js via `getProfileForDisplay()`.

**`GET_PROFILE_FOR_FILL` (BG action)**
- Only callable by content scripts (`sender.tab` and `sender.frameId` must
  be present).
- Returns the full unmasked profile — for form autofill only.
- Logs a fill audit event: `{ timestamp, tabId, url, frameId }`.
- Sprint 2: content script will call this directly once the minified blob
  is replaced with real source modules.

**`FILL_ACTIVE_PROFILE` (BG action) — background-mediated fill**
- Popup sends `{ type: "FP_BG", action: "FILL_ACTIVE_PROFILE", payload: { tabId, frameId } }`.
- Background validates sender is an extension page, reads the full profile
  from `chrome.storage.local`, and delivers it to the content script via
  `chrome.tabs.sendMessage`. The popup never receives or transmits raw PII.
- Content script behaviour is unchanged — it still receives `MSG.APPLY`
  with a full profile, just now from the background instead of from the popup.

### Security improvement
**Before Sprint 1.5:** Full PII flowed through the popup process:
`storage → background → popup → content script`

**After Sprint 1.5:** PII bypasses the popup entirely:
`storage → background → content script`

Sender validation means a rogue web page cannot send `GET_PROFILE_FOR_FILL`
and receive the user's profile — only verified content script contexts
(with a real `sender.tab`) receive unmasked data. Similarly, only verified
extension pages can trigger `FILL_ACTIVE_PROFILE`.

### Files changed
- `src/shared/constants.js` — Added `BG_ACTIONS` export with
  `GET_PROFILE_FOR_DISPLAY`, `GET_PROFILE_FOR_FILL`, `FILL_ACTIVE_PROFILE`,
  and `@deprecated GET_ACTIVE_PROFILE`.
- `src/background.js` — Added `handleGetProfileForDisplay`,
  `handleGetProfileForFill`, `handleFillActiveProfile` handlers with sender
  validation. Deprecated `handleGetActiveProfile` (kept for options page
  backward compat, always returns masked).
- `src/shared/profilesStore.js` — Added `getProfileForDisplay()`.
  Marked `getActiveProfile()` as `@deprecated`.
- `src/popup/popup.js` — `bgGetActiveProfile()` now calls
  `getProfileForDisplay()`. `applyAllFrames()` replaced: sends
  `FILL_ACTIVE_PROFILE` to background (no profile payload). `applyFill()`
  no longer uses `flattenProfile()` or passes profile/settings to
  `applyAllFrames()`. Output object uses pre-masked email directly
  (no double-masking).

### Remaining Sprint 2 items (unchanged)
See Sprint 1 section below for full list. The `resolvedValue` fields in
content script fill results can still contain real values; background should
mask these before returning to popup (low-severity, debug panel only).

---

## Sprint 1 — Production Fixes

> All changes are in source files only (`src/`, `manifest.json`, `vite.*.config.js`).
> Run `npm run build:ext` to produce updated `dist/` artifacts.

---

### 🐛 Bug Fixes

- **[constants.js]** Added missing `MSG.APPLY = "FORMPILOT_APPLY"` constant.
  `popup.js` was sending this message type as a raw string literal, breaking
  the constants contract entirely.

- **[popup.js]** Replaced raw `"FORMPILOT_APPLY"` string with `MSG.APPLY`.
  The raw string was undetectable by grep/refactoring tools and would silently
  diverge if the constant value ever changed.

- **[popup.js]** Fixed stale `lastScan` bug. If the user scanned page A then
  navigated to page B without re-scanning, clicking Apply would attempt to
  fill page B using page A's scan results. Now compares the current tab URL
  against `lastScanUrl` before allowing Apply; shows an error prompt if they
  differ.

- **[resolver.js]** Fixed `locationCity` / `locationState` key name mismatch.
  `resolveKeyFromField` was returning `"locationCity"` and `"locationState"`,
  but the profile schema uses `"city"` and `"state"`. These fields were always
  silently skipped (no profile value found) due to the key mismatch.

- **[resolver.js]** Fixed confidence scoring for dotted keys (`eeo.gender`,
  `eeo.raceEthnicity`, etc.). The previous code checked whether the full
  dotted key string (e.g. `"eeo.gender"`) appeared in an HTML `id` or `name`
  attribute — which is never true. Now checks each path segment independently
  (e.g. `"eeo"` or `"gender"`), unlocking the `0.98` high-confidence tier for
  EEO fields.

- **[resolver.js]** Fixed `"travel"` false positive. The keyword `"travel"`
  was matched as a substring, causing `"travel reimbursement"`, `"business
  travel"`, and `"travel expense"` fields to be resolved as
  `standard.travel` (work-mode preference). Now requires whole-word match and
  excludes known expense/logistics contexts.

- **[background.js — Fix B]** `SAVE_STATE` now validates the incoming payload
  before writing. Previously any caller could overwrite all state with
  arbitrary data by passing `version: 3`. Now enforces: `version === 3`,
  `profilesById` is a plain object (if present), `activeProfileId` is a
  string (if present), `settings` is a plain object (if present).

- **[background.js — Fix C]** Removed hardcoded personal name check from
  `isDemoProfile()`. The check `first === "hemanth" && last === "kumar"`
  would silently delete any legitimate user profile belonging to someone with
  that name on every migration or startup. Demo profiles are now identified
  only by the `_isDemo: true` flag or known test-data sentinels
  (`example.com` email, sentinel phone `+14155550123`, sentinel address
  `123 main`).

- **[sensitive.js]** Fixed `"driver"` + `"license"` false positives. They
  were checked as separate substring keywords, blocking fields like `"licensed
  professional"`, `"driver of innovation"`, and `"licensed to work"`. Now
  blocks only the combined phrases `"driver's license"`, `"drivers license"`,
  `"driver license"`.

- **[sensitive.js]** Fixed `"bank"` false positive. At 4 characters it
  bypassed the whole-word guard and matched `"bankruptcy"`, `"Citibank"`,
  `"question bank"`, etc. Now correctly treated as a whole-word token.

- **[matcher.js]** Fixed dead branch in `isPickerLike`. The check
  `t === "input"` compared against `field.type` (which holds values like
  `"text"`, `"email"`) and could never be `"input"`. Now checks `field.tag`
  for the element tag name and `field.type` for the type attribute separately.

- **[matcher.js]** Fixed `isReferralLike` checking only `field.signatureText`.
  Fields with a referral label but no `signatureText` were not detected. Now
  checks `labelText`, `placeholder`, `name`, and `signatureText` together.

---

### 🔒 Security

- **[background.js — Fix A]** `GET_ACTIVE_PROFILE` now returns a masked
  profile to the popup (email partially redacted, phone digits starred,
  address truncated). Previously it returned the full unmasked PII to the
  popup context while `GET_STATE` correctly masked the same data — an
  inconsistency that leaked full PII unnecessarily.

  > ⚠️ **Known side-effect (Sprint 2 action required):** The popup currently
  > passes the profile it received from `GET_ACTIVE_PROFILE` directly to the
  > content script for autofill. With masking applied, email, phone, and
  > address fields will be filled with redacted values (`he***@gmail.com`,
  > starred phone digits, truncated address). Sprint 2 must move the autofill
  > dispatch to `background → content script` directly, so the full profile
  > never passes through the popup context at all.

- **[manifest.json]** Removed `"scripting"` from `permissions`. The
  `chrome.scripting` API was never called anywhere in the extension. Unused
  permissions trigger additional Chrome Web Store review and increase the
  extension's effective attack surface.

- **[manifest.json]** Restricted `web_accessible_resources` from
  `["<all_urls>"]` to `["chrome-extension://*/*"]`. Previously any website
  could load the extension's assets (icons, etc.) via their public URL. Now
  only extension pages can access those resources.

- **[manifest.json]** Added `content_security_policy` for extension pages:
  `script-src 'self'; object-src 'none';` — blocks inline scripts and
  object/embed elements in popup and options pages.

- **[sensitive.js]** Added missing critical keywords to the sensitive-field
  blocklist: `"cvv"`, `"security code"`, `"pin"`, `"card number"`,
  `"credit card"`, `"sort code"`, `"routing number"`.

- **[sensitive.js]** Designated `sensitive.js` as the **single source of
  truth** for the sensitive keyword list. The content script previously
  maintained a separate inline copy (the `qt` array in the minified IIFE)
  which could silently diverge. Sprint 2 must update the content build to
  import from this module.

---

### ⚡ Performance

- **[background.js — Fix D]** Removed post-write storage read-back in
  `writeState()`. Every single state mutation was performing two storage API
  calls: one `set()` and one `get()` to verify. Chrome's storage API guarantees
  the write before the promise resolves; the verification was redundant and
  doubled latency on every profile save, settings change, and create/delete
  operation.

---

### 🔧 Maintenance

- **[constants.js]** Documented canonical message type names:
  - `SCAN_FIELDS` is canonical; `SCAN` is `@deprecated`
  - `APPLY` is canonical; `APPLY_FILL` and `APPLY_FILLS` are `@deprecated`
  - Added section headers and inline comments for each message group

- **[background.js — Fix E]** Replaced the 100-line `if/else if` message
  router with two dispatch tables (`BG_ACTION_HANDLERS` for FP_BG sub-actions,
  `MSG_TYPE_HANDLERS` for top-level message types). Adding a new action now
  requires only adding a handler function and a single entry to the table —
  no risk of misplacing logic inside the chain.

- **[profilesStore.js]** Removed duplicate `setActiveProfileId` alias
  (previously both `setActiveProfile` and `setActiveProfileId` were exported
  and did identical things). Kept `setActiveProfile` as the single canonical
  export name.

- **[profilesStore.js]** Added JSDoc for all exported functions documenting
  parameter types, `patch` shape for `upsertProfile`, and return types.

- **[profilesStore.js]** Added `DANGER` comment on `saveState()` warning
  that it bypasses profile validation and that `upsertProfile()` should be
  preferred for normal profile mutations.

- **[matcher.js]** Removed hardcoded `DEFAULT_EEO` demographic values
  (`gender: "male"`, `raceEthnicity: ["asian"]`). These would be applied if
  a user enabled EEO autofill without configuring their EEO preferences,
  silently filling forms with incorrect demographic data. Now defaults to
  an empty object — unconfigured EEO fields are skipped rather than guessed.

- **[vite.main.config.js]** Added build-order guard comment explaining that
  `emptyOutDir: true` wipes `dist/` and must run before
  `vite.content.config.js`. Added `isDev` flag and documented dev invocation.

- **[vite.content.config.js]** Added Sprint 2 technical debt notice
  documenting the double-IIFE architecture problem. Removed `name` from the
  IIFE output to eliminate `window.FormPilotContent` global namespace
  pollution.

- **[vite.main.config.js + vite.content.config.js]** Source maps now
  conditional: `sourcemap: isDev` (`true` in development, `false` in
  production). Previously `.map` files were always emitted, exposing the full
  source tree to anyone inspecting the installed extension package.

---

### ⚠️ Known Technical Debt (Sprint 2)

- **Content script source is missing.** `src/content.js` is a pre-compiled,
  minified IIFE blob (~27K tokens), not true source code. The content script's
  actual source modules must be reconstructed or recovered, placed in
  `src/content/`, and the build chain updated. Until then, the content script
  cannot be debugged, audited, or incrementally improved.

- **Content script has its own copy of sensitive keywords.** The `qt` array
  inside the minified IIFE in `src/content.js` duplicates the keyword list
  in `sensitive.js`. Sprint 2 must update the content build to import from
  `src/shared/sensitive.js` as the single source of truth.

- **Autofill PII pathway.** As noted above, `GET_ACTIVE_PROFILE` now returns
  masked data, which means email/phone/address autofill is broken until the
  fill dispatch is moved to `background → content script` directly (bypassing
  the popup). Sprint 2 must implement a `FILL_ACTIVE_PROFILE` background
  action that retrieves the full profile internally and forwards it to the
  content script via `chrome.tabs.sendMessage`.

- **ATS domain scoping.** `host_permissions` still uses `<all_urls>`. Sprint
  2 should scope this to known ATS domains (Workday, Greenhouse, Lever,
  Ashby, iCIMS, Taleo, SmartRecruiters, etc.) with a user-configurable
  allowlist for others.

- **No test suite.** Vitest unit tests for `matcher.js`, `resolver.js`,
  `sensitive.js`, and `background.js` domain logic have not yet been added.
  The keyword scoring, key resolution, and sensitive-field detection logic
  are high-risk areas that need coverage before further iteration.

- **Encryption at rest.** Profile PII (email, phone, address) is stored
  in plaintext in `chrome.storage.local`. Sprint 3 should evaluate
  AES-GCM encryption using the Web Crypto API with a key derived from a
  user-set passphrase or a per-install device key.

- **`resolver.js` duplicates `matcher.js` keyword lists.** Two separate
  keyword dictionaries exist for the same mapping logic. They should be
  unified into a single canonical definition imported by both modules.
