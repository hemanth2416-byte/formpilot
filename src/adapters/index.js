/**
 * ATS Adapter Registry
 *
 * Maps hostname patterns to site-specific scan/fill overrides.
 * The generic scanner and filler are used as fallback when no adapter matches.
 *
 * Adapter shape:
 * {
 *   name:       string,
 *   matches:    (hostname: string) => boolean,
 *   scanFields: null | ((root: Document) => Array<object>),
 *   fillField:  null | ((element: HTMLElement, value: any) => boolean),
 *   afterFill:  null | ((settings?: object) => void)
 * }
 *
 * Returning `null` for any optional field means "use generic implementation".
 */

import { workdayAdapter }    from "./workday.js";
import { greenhouseAdapter } from "./greenhouse.js";
import { leverAdapter }      from "./lever.js";
import { indeedAdapter }     from "./indeed.js";
import { linkedinAdapter }   from "./linkedin.js";
import { ashbyAdapter }      from "./ashby.js";
import { taleoAdapter }      from "./taleo.js";
import { icimsAdapter }      from "./icims.js";
import { adpAdapter }        from "./adp.js";

/** Built-in adapters — checked in order; first match wins. */
const ADAPTERS = [
  workdayAdapter,
  greenhouseAdapter,
  leverAdapter,
  indeedAdapter,
  linkedinAdapter,
  ashbyAdapter,
  taleoAdapter,
  icimsAdapter,
  adpAdapter,
];

/**
 * Registers an additional adapter at runtime.
 * Useful for third-party extensions or test fixtures.
 *
 * @param {object} adapter
 */
export function registerAdapter(adapter) {
  ADAPTERS.push(adapter);
}

/**
 * Returns the first registered adapter whose matches() predicate returns true
 * for the given hostname, or null if no adapter matches (use generic path).
 *
 * @param {string} hostname  e.g. window.location.hostname
 * @returns {object|null}
 */
export function getAdapter(hostname) {
  return ADAPTERS.find((a) => a.matches(hostname)) ?? null;
}

/**
 * Returns a human-readable adapter name for the given hostname.
 * Used by the popup debug panel to show "Filled via: Workday adapter".
 *
 * @param {string} hostname
 * @returns {"Workday"|"Greenhouse"|"Lever"|"Indeed"|"LinkedIn"|"Ashby"|"Taleo"|"iCIMS"|"ADP"|"Generic"}
 */
export function getAdapterName(hostname) {
  const adapter = getAdapter(hostname);
  return adapter?.name ?? "Generic";
}

/**
 * Async variant of getAdapter — provided for forward compatibility with
 * future dynamic-import adapter loading. In this bundle all adapters are
 * statically imported, so this simply wraps getAdapter() in a Promise.
 *
 * @param {string} hostname
 * @returns {Promise<object|null>}
 */
export async function getAdapterAsync(hostname) {
  return getAdapter(hostname);
}
