// Pagination maths: no DOM, so it can be unit-tested on its own (test/page-items.test.mjs).

/** The marker getPageItems puts where pages are left out ("…"). */
export const GAP = 'gap';

/**
 * A page number from any input (a URL value, a typed string), clamped to 1 … totalPages.
 * Text and other non-numbers give 1; fractions round down.
 * @param {*} value
 * @param {number} totalPages
 * @returns {number}
 */
export function clampPage(value, totalPages) {
  const last = Math.max(1, Math.floor(Number(totalPages)) || 1);
  const n = Math.floor(Number(String(value ?? '').trim() || NaN));
  if (!Number.isFinite(n)) return 1;
  return Math.min(last, Math.max(1, n));
}

/**
 * How many pages `totalItems` fill.
 * @param {number} totalItems
 * @param {number} pageSize
 * @returns {number} 0 with no items
 */
export function pageCount(totalItems, pageSize) {
  const items = Math.max(0, Math.floor(Number(totalItems)) || 0);
  const size = Math.max(1, Math.floor(Number(pageSize)) || 1);
  return Math.ceil(items / size);
}

/**
 * The 1-based item range a page shows.
 * @param {number} page
 * @param {number} pageSize
 * @param {number} totalItems
 * @returns {{ start: number, end: number }} 0–0 with no items
 */
export function pageRange(page, pageSize, totalItems) {
  if (totalItems <= 0) return { start: 0, end: 0 };
  const start = (page - 1) * pageSize + 1;
  return { start, end: Math.min(totalItems, start + pageSize - 1) };
}

/**
 * The page buttons to show, with GAP where pages are left out, e.g.
 * getPageItems(50, 100, 1) → [1, 'gap', 49, 50, 51, 'gap', 100].
 * Once there are more pages than slots, the result always has `slots` items, so the bar keeps
 * its length as the current page moves.
 * @param {number} current the page showing (clamped to 1 … totalPages)
 * @param {number} totalPages
 * @param {number} [siblings=1] pages either side of the current one
 * @returns {Array<number|string>}
 */
export function getPageItems(current, totalPages, siblings = 1) {
  const total = Math.max(0, Math.floor(totalPages) || 0);
  if (!total) return [];
  const s = Math.max(0, Math.floor(siblings) || 0);
  const page = clampPage(current, total);
  // first + last + current ± siblings + two gaps
  const slots = 2 * s + 5;
  const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

  if (total <= slots) return range(1, total);
  if (page <= s + 3) return [...range(1, slots - 2), GAP, total];
  if (page >= total - s - 2) return [1, GAP, ...range(total - (slots - 2) + 1, total)];
  return [1, GAP, ...range(page - s, page + s), GAP, total];
}
