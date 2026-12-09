// Header/footer by page hierarchy: the page's own child first, then each parent's, up to the root.

import { buildFragment, fetchFragment } from '../../blocks/fragment/fragment.js';
import getPageIndex from './page-index.js';

/** The candidate paths of a fragment for the current page, most specific first. */
export function hierarchyPaths(name, pathname = window.location.pathname) {
  // the page path without .html, a trailing slash or a trailing index
  const page = pathname.replace(/(\.plain)?\.html$/, '').replace(/\/$/, '').replace(/\/index$/, '');
  const parts = page.split('/').filter(Boolean);
  return parts.map((_, i) => `/${parts.slice(0, parts.length - i).join('/')}/${name}`).concat(`/${name}`);
}

/** The candidates that exist per the page index (root always kept), or all without an index. */
async function existingPaths(name) {
  const paths = hierarchyPaths(name);
  // local and author (/content/...) paths aren't in the site's index
  if (window.location.pathname.startsWith('/content/')) return paths;
  const index = await getPageIndex();
  if (!index) return paths;
  const indexed = new Set(index.map((row) => row.path));
  return paths.filter((path, i) => i === paths.length - 1 || indexed.has(path));
}

/** The most specific existing fragment: all candidates start at once, first existing wins. */
export async function findFragment(name) {
  const pending = (await existingPaths(name)).map(fetchFragment);
  let found = null;
  // eslint-disable-next-line no-restricted-syntax
  for (const candidate of pending) {
    // eslint-disable-next-line no-await-in-loop
    found = await candidate;
    if (found) break;
  }
  const main = await buildFragment(found);
  return main ? { main, path: found.path } : null;
}
