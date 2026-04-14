/**
 * domWatcher.js — MutationObserver watcher for SPA field detection.
 *
 * Watches the DOM for newly added form elements and fires a callback
 * after a 300 ms debounce. Caller is responsible for stopping the
 * watcher when no longer needed (e.g. after fill completes).
 *
 * Also exports watchForCaptcha(btn, onChange) plus hasActiveCaptcha() so the
 * content UI can pause on real CAPTCHA challenges without being tripped by
 * passive badges that are always present on some job sites.
 */

/** @type {MutationObserver|null} */
let _observer = null;

/** @type {ReturnType<typeof setTimeout>|null} */
let _debounceTimer = null;

const FILLABLE_TAGS = new Set(["input", "select", "textarea"]);
const DEBOUNCE_MS = 300;

/**
 * Checks whether a mutation record added any new fillable form elements.
 *
 * @param {MutationRecord[]} mutations
 * @returns {Element[]} Newly added fillable elements.
 */
function collectNewFields(mutations) {
  const found = [];
  for (const mutation of mutations) {
    for (const node of mutation.addedNodes) {
      if (node.nodeType !== 1) continue; // element nodes only
      const tag = (node.tagName || "").toLowerCase();
      if (FILLABLE_TAGS.has(tag)) {
        found.push(node);
      }
      // Also check descendants of added container nodes
      const nested = node.querySelectorAll?.("input, select, textarea");
      if (nested) found.push(...nested);
    }
  }
  return found;
}

/**
 * Starts a MutationObserver that fires `onNewFields` whenever new
 * form elements are added to the page, debounced by 300 ms.
 *
 * @param {function(Element[]): void} onNewFields - Called with the array
 *   of newly added form elements after the debounce window closes.
 */
export function startWatcher(onNewFields) {
  stopWatcher(); // clear any existing observer first

  _observer = new MutationObserver((mutations) => {
    const newFields = collectNewFields(mutations);
    if (newFields.length === 0) return;

    clearTimeout(_debounceTimer);
    _debounceTimer = setTimeout(() => {
      onNewFields(newFields);
    }, DEBOUNCE_MS);
  });

  const target = document.body || document.documentElement;
  _observer.observe(target, { childList: true, subtree: true });
}

/**
 * Disconnects the active MutationObserver and cancels any pending debounce.
 */
export function stopWatcher() {
  if (_observer) {
    _observer.disconnect();
    _observer = null;
  }
  if (_debounceTimer !== null) {
    clearTimeout(_debounceTimer);
    _debounceTimer = null;
  }
}

// ── Captcha detection ─────────────────────────────────────────────────────────

const CAPTCHA_SELECTOR = [
  '.g-recaptcha',
  '.h-captcha',
  '.cf-turnstile',
  '.grecaptcha-badge',
  '[data-sitekey]',
  'iframe[src*="recaptcha"]',
  'iframe[src*="hcaptcha"]',
  'iframe[src*="turnstile"]',
  'iframe[src*="cloudflare"]'
].join(", ");

/** @type {MutationObserver|null} */
let _captchaObserver = null;

/**
 * Returns true if a captcha iframe is currently present in the document.
 * @returns {boolean}
 */
function isVisible(el) {
  if (!(el instanceof Element)) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function isPassiveBadge(el) {
  if (!(el instanceof Element)) return false;
  const rect = el.getBoundingClientRect();
  const src = String(el.getAttribute("src") || "").toLowerCase();
  const cls = String(el.className || "").toLowerCase();
  const title = String(el.getAttribute("title") || "").toLowerCase();

  if (cls.includes("grecaptcha-badge")) return true;
  if (src.includes("/anchor") && rect.height <= 90) return true;
  if (title.includes("recaptcha") && rect.height <= 90) return true;
  if (rect.width <= 90 && rect.height <= 90) return true;
  return false;
}

export function hasActiveCaptcha() {
  const candidates = Array.from(document.querySelectorAll(CAPTCHA_SELECTOR));
  for (const el of candidates) {
    if (!isVisible(el)) continue;
    if (isPassiveBadge(el)) continue;
    return true;
  }

  const pageText = String(document.body?.innerText || "").toLowerCase();
  return /verify you are human|i am not a robot|complete the captcha|security check/i.test(pageText);
}

/**
 * Watches for captcha iframes being added to or removed from the page.
 * While a captcha is present the trigger button is hidden; when gone it is
 * restored. Uses a MutationObserver so the button reacts to dynamic changes.
 *
 * @param {HTMLElement} triggerBtn - The floating FormPilot trigger button.
 * @param {(active:boolean) => void} [onChange] - Called when active captcha state changes.
 */
export function watchForCaptcha(triggerBtn, onChange = () => {}) {
  let lastState = null;

  function update() {
    const active = hasActiveCaptcha();

    if (active) {
      // Do not fully disable the trigger on pages with persistent recaptcha badges
      // (e.g. Adobe careers), otherwise the button feels "locked".
      triggerBtn.style.opacity = "0.55";
      triggerBtn.style.pointerEvents = "auto";
    } else {
      triggerBtn.style.opacity = "0.88";
      triggerBtn.style.pointerEvents = "auto";
    }

    if (lastState !== active) {
      lastState = active;
      onChange(active);
    }
  }

  // Apply immediately on call (page may already have a captcha).
  update();

  if (_captchaObserver) _captchaObserver.disconnect();

  _captchaObserver = new MutationObserver(update);
  const target = document.body || document.documentElement;
  _captchaObserver.observe(target, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });
}
