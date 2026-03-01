/**
 * messenger.js — Chrome runtime message handler for FormPilot content script.
 *
 * Registers a single onMessage listener and dispatches to the appropriate
 * handler based on message type. Every handler is async; the listener
 * returns `true` to keep the channel open for the async sendResponse call.
 *
 * Security: messages from senders whose extension ID does not match
 * chrome.runtime.id are silently dropped.
 */

import { MSG, BG_ACTIONS } from "../shared/constants.js";
import { runFill, clearFills } from "./filler.js";
import { scanWithFrames } from "./frameRelay.js";

// ── Sender validation ─────────────────────────────────────────────────────────

/**
 * Returns true if the sender is from this same extension.
 *
 * @param {chrome.runtime.MessageSender} sender
 * @returns {boolean}
 */
function isExtensionSender(sender) {
  return sender.id === chrome.runtime.id;
}

// ── Handler: PING ─────────────────────────────────────────────────────────────

/**
 * @param {object} _message
 * @param {function} sendResponse
 */
function handlePing(_message, sendResponse) {
  sendResponse({ type: MSG.PONG, ok: true, from: "content" });
}

// ── Handler: APPLY (fill) ─────────────────────────────────────────────────────

/**
 * Fills the page with the active profile.
 *
 * If the message includes `profile` (background-mediated fill via
 * FILL_ACTIVE_PROFILE), it is used directly. Otherwise the content script
 * self-fetches via GET_PROFILE_FOR_FILL — the clean path once the background
 * stops embedding the profile in the message.
 *
 * @param {object}   message
 * @param {function} sendResponse
 */
async function handleApply(message, sendResponse) {
  try {
    let profile = message.profile ?? null;
    let settings = message.settings ?? {};
    let rules = Array.isArray(message.rules) ? message.rules : [];

    // Self-fetch path: profile not included → ask background directly.
    if (!profile) {
      const res = await chrome.runtime.sendMessage({
        type: "FP_BG",
        action: BG_ACTIONS.GET_PROFILE_FOR_FILL,
        payload: {}
      });
      if (!res?.ok) {
        sendResponse({ ok: false, error: res?.error ?? "profile fetch failed" });
        return;
      }
      profile = res.profile;
      settings = res.settings ?? {};
      rules = Array.isArray(res.rules) ? res.rules : [];
    }

    const results = await runFill(profile, settings, rules);
    sendResponse({ ok: true, ...results });
  } catch (err) {
    sendResponse({ ok: false, error: String(err) });
  }
}

// ── Handler: SCAN_FIELDS ──────────────────────────────────────────────────────

/**
 * Scans the page (including same-origin iframes) and returns a summary of
 * found fields. Values are never included — only labels and match metadata.
 *
 * Supports `message.waitMs` (default 200 ms) — an optional delay before
 * scanning, useful for SPAs that render forms after a navigation event.
 *
 * @param {object}   message
 * @param {function} sendResponse
 */
async function handleScanFields(message, sendResponse) {
  try {
    const waitMs = Math.max(0, Math.min(5000, Number(message?.waitMs ?? 200)));
    const observeMs = Math.max(0, Math.min(5000, Number(message?.observeMs ?? 0)));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    if (observeMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, observeMs));
    }

    const { fields, iframesScanned, iframesBlocked } = scanWithFrames(document);

    // Return field summaries — no element references, no profile values.
    const summary = fields.map((f) => ({
      fieldId: f.fieldId,
      tag: f.tag,
      type: f.type,
      labelText: f.labelText,
      placeholder: f.placeholder,
      name: f.name,
      id: f.id,
      autocomplete: f.autocomplete,
      required: f.required
    }));

    sendResponse({
      ok: true,
      type: MSG.SCAN_RESULT,
      url: location.href,
      title: document.title,
      count: summary.length,
      fields: summary,
      iframesScanned,
      iframesBlocked
    });
  } catch (err) {
    sendResponse({ ok: false, error: String(err) });
  }
}

// ── Handler: LINKEDIN_EXTRACT ─────────────────────────────────────────────────

/**
 * Extracts profile fields from a LinkedIn profile page DOM.
 * Only works on linkedin.com/in/* — returns ok:false on other pages.
 *
 * @param {object}   _message
 * @param {function} sendResponse
 */
function handleLinkedInExtract(_message, sendResponse) {
  if (!location.hostname.includes("linkedin.com") || !location.pathname.startsWith("/in/")) {
    sendResponse({ ok: false, error: "Not a supported profile page" });
    return;
  }

  try {
    const text = (sel, root = document) => {
      const el = root.querySelector(sel);
      return el ? el.textContent.trim() : "";
    };

    // Full name from the main heading
    const fullName = text("h1.text-heading-xlarge, h1[class*='text-heading']");
    const nameParts = fullName.split(/\s+/).filter(Boolean);
    const firstName = nameParts[0] || "";
    const lastName = nameParts.slice(1).join(" ") || "";

    // Headline (current title / tagline)
    const currentTitle = text(
      ".text-body-medium.break-words, " +
      "[class*='pv-text-details'] .text-body-medium"
    );

    // Location
    const location_ = text(
      ".text-body-small.inline.t-black--light.break-words, " +
      "[class*='pv-text-details'] .text-body-small"
    );
    // Try to split "City, State" or "City, Country"
    const locParts = location_.split(",").map((s) => s.trim());
    const city  = locParts[0] || "";
    const state = locParts[1] || "";

    // Contact info panel (may not be visible without expanding)
    const linkedin = location.href.replace(/\?.*$/, "");

    const fields = {};
    if (firstName) fields.firstName = firstName;
    if (lastName)  fields.lastName  = lastName;
    if (currentTitle) fields.currentTitle = currentTitle;
    if (city)  fields.city  = city;
    if (state) fields.state = state;
    if (linkedin) fields.linkedin = linkedin;

    const count = Object.keys(fields).length;
    sendResponse({ ok: true, fields, count });
  } catch (err) {
    sendResponse({ ok: false, error: String(err) });
  }
}

// ── Handler: CLEAR_FILLS ──────────────────────────────────────────────────────

/**
 * Resets all elements that were marked by a previous fill operation.
 *
 * @param {object}   _message
 * @param {function} sendResponse
 */
function handleClearFills(_message, sendResponse) {
  try {
    const cleared = clearFills(document);
    sendResponse({ type: MSG.CLEAR_RESULT, ok: true, cleared, url: location.href });
  } catch (err) {
    sendResponse({ ok: false, error: String(err) });
  }
}

// ── Dispatch table ────────────────────────────────────────────────────────────

const HANDLERS = {
  [MSG.PING]:              (msg, _, res) => { handlePing(msg, res); return false; },
  [MSG.APPLY]:             (msg, _, res) => { handleApply(msg, res); return true; },
  [MSG.SCAN_FIELDS]:       (msg, _, res) => { handleScanFields(msg, res); return true; },
  [MSG.SCAN]:              (msg, _, res) => { handleScanFields(msg, res); return true; },
  [MSG.CLEAR_FILLS]:       (msg, _, res) => { handleClearFills(msg, res); return false; },
  [MSG.LINKEDIN_EXTRACT]:  (msg, _, res) => { handleLinkedInExtract(msg, res); return false; }
};

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Registers the content script's chrome.runtime.onMessage listener.
 * Call once from index.js at startup.
 */
export function registerHandlers() {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // Drop messages from unknown senders (web pages, other extensions).
    if (!isExtensionSender(sender)) return;

    if (!message?.type) return;

    const handlerEntry = HANDLERS[message.type];
    if (!handlerEntry) return;

    // handlerEntry returns true if the response is async (keeps channel open).
    return handlerEntry(message, sender, sendResponse);
  });
}
