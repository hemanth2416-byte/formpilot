function norm(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

function isVisible(el) {
  if (!el) return false;
  const style = getComputedStyle(el);
  if (style.visibility === "hidden" || style.display === "none") return false;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  return true;
}

function isFillable(el) {
  const tag = (el.tagName || "").toLowerCase();
  if (!(tag === "input" || tag === "textarea" || tag === "select")) return false;

  if (el.disabled) return false;
  if (el.readOnly) return false;

  const type = (el.getAttribute("type") || "").toLowerCase();
  // keep file/password for detection but they will be blocked by sensitive.js
  // skip buttons
  if (tag === "input" && ["submit", "button", "reset", "image"].includes(type)) return false;

  return true;
}

function getLabelText(el) {
  // 1) <label for="id">
  const id = el.getAttribute("id");
  if (id) {
    const lab = document.querySelector(`label[for="${CSS.escape(id)}"]`);
    if (lab) return norm(lab.innerText || lab.textContent);
  }

  // 2) wrapped by <label>
  let p = el.parentElement;
  for (let i = 0; i < 4 && p; i++) {
    if (p.tagName && p.tagName.toLowerCase() === "label") {
      return norm(p.innerText || p.textContent);
    }
    p = p.parentElement;
  }

  return "";
}

function getNearbyText(el) {
  // try nearest "field container" like div, li, section
  let p = el.parentElement;
  for (let i = 0; i < 5 && p; i++) {
    const tag = (p.tagName || "").toLowerCase();
    if (["div", "li", "section", "fieldset", "td"].includes(tag)) {
      const text = norm(p.innerText || p.textContent);
      // avoid returning huge blocks
      return text.length > 180 ? text.slice(0, 180) : text;
    }
    p = p.parentElement;
  }
  return "";
}

function getSelectOptions(el) {
  if ((el.tagName || "").toLowerCase() !== "select") return [];
  const opts = Array.from(el.options || []).slice(0, 20);
  return opts.map(o => norm(o.textContent || o.label || o.value)).filter(Boolean);
}

export function scanFields(root = document) {
  const nodes = Array.from(root.querySelectorAll("input, textarea, select"));
  const out = [];

  for (const el of nodes) {
    if (!isFillable(el)) continue;
    if (!isVisible(el)) continue;

    const tag = (el.tagName || "").toLowerCase();
    const type = (el.getAttribute("type") || (tag === "textarea" ? "textarea" : tag)).toLowerCase();

    const name = norm(el.getAttribute("name"));
    const id = norm(el.getAttribute("id"));
    const autocomplete = norm(el.getAttribute("autocomplete"));
    const placeholder = norm(el.getAttribute("placeholder"));
    const ariaLabel = norm(el.getAttribute("aria-label"));
    const labelText = getLabelText(el);
    const nearbyText = getNearbyText(el);

    const required = el.hasAttribute("required") || el.getAttribute("aria-required") === "true";
    const pattern = norm(el.getAttribute("pattern"));
    const minLength = el.getAttribute("minlength") ? Number(el.getAttribute("minlength")) : null;
    const maxLength = el.getAttribute("maxlength") ? Number(el.getAttribute("maxlength")) : null;

    const options = getSelectOptions(el);

    const signatureText = norm([
      labelText,
      ariaLabel,
      placeholder,
      name,
      id,
      autocomplete,
      nearbyText,
      options.join(" | ")
    ].filter(Boolean).join(" | "));

    // fieldId: stable-ish for this page session
    const fieldId = `${tag}:${type}:${name || id || placeholder || ariaLabel || labelText}`.slice(0, 200);

    out.push({
      fieldId,
      tag,
      type,
      name,
      id,
      autocomplete,
      placeholder,
      ariaLabel,
      labelText,
      nearbyText,
      required,
      pattern,
      minLength,
      maxLength,
      options,
      signatureText
    });
  }

  return out;
}
