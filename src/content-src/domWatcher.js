/**
 * domWatcher.js — MutationObserver watcher for SPA field detection.
 *
 * Watches the DOM for newly added form elements and fires a callback
 * after a 300 ms debounce. Caller is responsible for stopping the
 * watcher when no longer needed (e.g. after fill completes).
 *
 * Also exports watchForCaptcha(btn) which hides the floating trigger button
 * whenever a captcha iframe is present on the page and restores it when gone.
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
function hasCaptcha() {
  return document.querySelector(CAPTCHA_SELECTOR) !== null;
}

/**
 * Watches for captcha iframes being added to or removed from the page.
 * While a captcha is present the trigger button is hidden; when gone it is
 * restored. Uses a MutationObserver so the button reacts to dynamic changes.
 *
 * @param {HTMLElement} triggerBtn - The floating FormPilot trigger button.
 */
export function watchForCaptcha(triggerBtn) {
  function update() {
    if (hasCaptcha()) {
      // Do not fully disable the trigger on pages with persistent recaptcha badges
      // (e.g. Adobe careers), otherwise the button feels "locked".
      triggerBtn.style.opacity = "0.55";
      triggerBtn.style.pointerEvents = "auto";
    } else {
      triggerBtn.style.opacity = "0.88";
      triggerBtn.style.pointerEvents = "auto";
    }
  }

  // Apply immediately on call (page may already have a captcha).
  update();

  if (_captchaObserver) _captchaObserver.disconnect();

  _captchaObserver = new MutationObserver(update);
  const target = document.body || document.documentElement;
  _captchaObserver.observe(target, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });
}
