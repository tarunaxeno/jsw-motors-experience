// The page in the address (?page=N): read with clamping, written so refresh, Back and shared
// links restore it. The pure halves (pageFromSearch, hrefWithPage) are unit-tested.

import { clampPage } from './page-items.js';

export const PAGE_PARAM = 'page';

/**
 * The page a query string asks for, clamped to 1 … totalPages (1 when it has none).
 * @param {string} search e.g. '?state=Goa&page=3'
 * @param {number} totalPages
 * @param {string} [param]
 * @returns {number}
 */
export function pageFromSearch(search, totalPages, param = PAGE_PARAM) {
  return clampPage(new URLSearchParams(search).get(param), totalPages);
}

/**
 * `href` with ?page=N set, its other parameters and hash kept.
 * @param {string} href
 * @param {number} page
 * @param {string} [param]
 * @returns {string}
 */
export function hrefWithPage(href, page, param = PAGE_PARAM) {
  const url = new URL(href);
  url.searchParams.set(param, String(page));
  return url.href;
}

/** Whether the address names a page at all. */
export function hasPageParam(param = PAGE_PARAM) {
  return new URLSearchParams(window.location.search).has(param);
}

/** The page the address asks for, clamped to 1 … totalPages. */
export function readPageParam(totalPages, param = PAGE_PARAM) {
  return pageFromSearch(window.location.search, totalPages, param);
}

/**
 * Puts ?page=N in the address: a new history entry (Back returns to the page before), or
 * `replace` to correct the current one (a clamped value from the address).
 */
export function writePageParam(page, { param = PAGE_PARAM, replace = false } = {}) {
  const href = hrefWithPage(window.location.href, page, param);
  if (href === window.location.href) return;
  const state = { ...window.history.state, [param]: page };
  if (replace) window.history.replaceState(state, '', href);
  else window.history.pushState(state, '', href);
}
