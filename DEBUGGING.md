# FormPilot Debugging Guide

## MV3 Architecture and Wiring
- Manifest uses **MV3** (`manifest_version: 3` in `manifest.json`).
- Runtime entry points (wired to `dist/*`):
  - `action.default_popup`: `dist/popup/popup.html`
  - `background.service_worker`: `dist/background.js`
  - `content_scripts[].js`: `dist/content.js`
  - `content_scripts[].matches`: `<all_urls>`
  - `options_page`: `dist/options/options.html`
- Permissions:
  - `storage`, `activeTab`, `scripting`, `webNavigation`
  - `host_permissions`: `<all_urls>`

### Responsibilities
- Popup (`dist/popup/*`): user-triggered actions (`Ping`, `Scan`, `Apply All`), sends messages to tab frames, renders JSON/debug output in `#out`.
- Background service worker (`dist/background.js`): state persistence, migrations, FP_BG action router, doc retrieval.
- Content script (`dist/content.js`): receives tab messages (`MSG.*` / `FORMPILOT_APPLY`), scans fields, matches/fills, returns results.
- Options page (`dist/options/*`): profile/settings editor using FP_BG actions.

## Two Message Channels

### A) FP_BG: Popup/Options -> Background
Transport: `chrome.runtime.sendMessage(...)`

Message shape:

```json
{
  "type": "FP_BG",
  "action": "GET_ACTIVE_PROFILE",
  "payload": {}
}
```

Examples used in code:
- `GET_STATE`
- `GET_ACTIVE_PROFILE`
- `SAVE_PROFILE`
- `SAVE_SETTINGS`
- `STORAGE_SELF_TEST`

Receiver location:
- `chrome.runtime.onMessage` in `dist/background.js`

### B) MSG.*: Popup -> Content
Transport: `chrome.tabs.sendMessage(tabId, message, { frameId? })`

Ping message:

```json
{
  "type": "FORMPILOT_PING"
}
```

Other examples:
- `FORMPILOT_SCAN_FIELDS`
- `FORMPILOT_PREVIEW_FILL`
- `FORMPILOT_APPLY_FILL` / `FORMPILOT_APPLY_FILLS`
- Popup also sends `"FORMPILOT_APPLY"` for apply-all frame fan-out

Receiver location:
- `chrome.runtime.onMessage` in `dist/content.js`

## Ping Verification Checklist

### 1) Reload extension
1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Reload** for FormPilot 2026.
4. Refresh the target website tab.

### 2) Open popup DevTools and run Ping
1. Open popup from extension icon.
2. Right-click popup -> **Inspect**.
3. Click **Ping Page**.

Expected popup logs:
- `[FormPilot POPUP] PING sendMessage -> tabId=`
- `[FormPilot POPUP] PING response <-`
- On error path only: `[FormPilot POPUP] PING error <-`

### 3) Open tab DevTools and verify content logs
1. Open DevTools on the target webpage tab.
2. Click **Ping Page** again from popup.

Expected tab logs:
- `[FormPilot CONTENT] PING received <-`
- `[FormPilot CONTENT] PING sendResponse ->`

### 4) Verify popup JSON output in `#out`
Expected exact output:

```json
{
  "ok": true
}
```

## Where Logs Appear and Meaning
- Popup DevTools:
  - `[FormPilot POPUP] PING sendMessage -> ...` means popup found active tab and sent tab message.
  - `[FormPilot POPUP] PING response <- ...` means popup got `sendResponse` payload back.
  - `[FormPilot POPUP] PING error <- ...` means tab message promise rejected.
- Tab DevTools (content script context):
  - `[FormPilot CONTENT] PING received <- ...` means content listener matched `FORMPILOT_PING`.
  - `[FormPilot CONTENT] PING sendResponse -> { ok: true }` means response payload was returned.
- Background DevTools (service worker, not required for Ping tab flow):
  - `[FormPilot 2026] PING from tab:` appears only for runtime `MSG.PING` routed to background.

## Debug Decision Tree

### Case A: Popup sendMessage log appears, but content logs do not
Top causes:
1. Content script not injected on current page (restricted URL/origin).
2. Extension not reloaded (stale build/wiring).
3. Active tab/frame mismatch.

Try:
1. Test on a normal `https://` page.
2. Reload extension and refresh the tab.
3. Confirm popup is targeting the same tab you are inspecting.

### Case B: Content logs appear, but popup response log does not
Top causes:
1. Popup closed/reloaded before async response resolved.
2. Error in popup response handling path.
3. Message promise rejected by tab/frame context issue.

Try:
1. Keep popup open while clicking Ping.
2. Check popup for `[FormPilot POPUP] PING error <- ...`.
3. Retry on top-level page frame after reload.

## Short Flow Diagrams

### Overall runtime
```text
Popup (dist/popup)
  -> chrome.tabs.sendMessage(MSG.*)
  -> Content (dist/content)
  -> sendResponse
  -> Popup renders #out

Popup / Options
  -> chrome.runtime.sendMessage({ type: "FP_BG", action, payload })
  -> Background SW (dist/background)
  -> chrome.storage + doc/state APIs
```

### Ping path
```text
btnPing click
  -> popup ping handler
  -> tabs.sendMessage({ type: FORMPILOT_PING })
  -> content onMessage (PING branch)
  -> sendResponse({ ok: true })
  -> popup setOutput(res)
  -> #out shows {"ok": true}
```
