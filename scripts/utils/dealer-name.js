// Dealer pages: the template's dealer name in the authored text becomes the page title.

import { getMetadata } from '../aem.js';
import { inEditor } from './common.js';

// the name the dealer pages are copied from, when the form's Dealer Name is empty
const TEMPLATE_NAME = 'Meridian Motors';
// the Booking form's Dealer Name row (register-form.js: the 7th row)
const DEALER_NAME_ROW = 6;
const ATTRIBUTES = ['alt', 'title', 'aria-label'];

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

let names;
/** The template name and the page title, worked out once (the form's rows are gone later). */
function dealerNames(main) {
  if (names !== undefined) return names;
  names = null;
  if (inEditor() || !getMetadata('dealercode').trim()) return names;
  const title = (getMetadata('og:title') || document.title).trim();
  const row = main?.querySelector('.register-form.booking')?.children[DEALER_NAME_ROW];
  const from = row?.textContent.trim() || TEMPLATE_NAME;
  // the template page itself (its title holds the name) keeps its text
  if (!title || title.toLowerCase().includes(from.toLowerCase())) return names;
  // "Meridian Motors Private Limited" → the title alone when it ends in a company form itself
  const company = 'private\\s+limited|pvt\\.?\\s*ltd\\.?|limited|ltd\\.?|llp';
  const suffix = new RegExp(`(?:${company})$`, 'i').test(title) ? `(?:\\s+(?:${company}))?` : '';
  names = { title, pattern: new RegExp(`${escape(from)}${suffix}`, 'gi') };
  return names;
}

/** Replaces the template dealer name with the page title in a root's text and alt text. */
export default function applyDealerName(root, main = document.querySelector('main')) {
  const found = root && dealerNames(main);
  if (!found) return;
  const { title, pattern } = found;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (pattern.test(node.nodeValue)) node.nodeValue = node.nodeValue.replace(pattern, title);
    pattern.lastIndex = 0;
  }
  root.querySelectorAll(ATTRIBUTES.map((a) => `[${a}]`).join(',')).forEach((el) => {
    ATTRIBUTES.forEach((a) => {
      const value = el.getAttribute(a);
      if (value && pattern.test(value)) el.setAttribute(a, value.replace(pattern, title));
      pattern.lastIndex = 0;
    });
  });
}
