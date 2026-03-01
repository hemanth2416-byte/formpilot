/**
 * frameRelay.js — iframe field collection for FormPilot content script.
 *
 * Scans the main document plus any same-origin iframes and returns a
 * combined field list. Cross-origin iframes throw on contentDocument
 * access and are silently skipped; their count is reported for diagnostics.
 */

import { scanFields } from "../shared/scanner.js";

/**
 * @typedef {object} FrameScanResult
 * @property {Array}  fields           - Combined field objects from all accessible frames.
 * @property {number} iframesScanned   - Number of same-origin iframes successfully scanned.
 * @property {number} iframesBlocked   - Number of cross-origin iframes that threw.
 */

/**
 * Scans the root document and all accessible same-origin iframes.
 *
 * @param {Document} [root=document] - Root document to scan.
 * @returns {FrameScanResult}
 */
export function scanWithFrames(root = document) {
  const docs = [{ doc: root, url: root.location?.href || "" }];
  let iframesScanned = 0;
  let iframesBlocked = 0;

  const iframes = Array.from(root.querySelectorAll("iframe"));
  for (const frame of iframes) {
    try {
      const doc = frame.contentDocument;
      if (doc) {
        iframesScanned += 1;
        docs.push({ doc, url: doc.location?.href || "(iframe)" });
      } else {
        iframesBlocked += 1;
      }
    } catch {
      iframesBlocked += 1;
    }
  }

  const fields = [];
  for (const { doc } of docs) {
    fields.push(...scanFields(doc));
  }

  return { fields, iframesScanned, iframesBlocked };
}
