/**
 * Pure time calculation utilities.
 * No chrome API dependencies.
 * Safe to import from content scripts.
 */

/**
 * Returns minutes saved rounded to nearest
 * 5-minute bucket. Returns 0 for < 2 minutes.
 * @param {number} fieldsFilledCount
 * @returns {number}
 */
export function calculateMinutesSaved(fieldsFilledCount) {
  const seconds = (fieldsFilledCount || 0) * 15;
  if (seconds < 120) return 0;
  return Math.ceil(seconds / 60 / 5) * 5;
}
