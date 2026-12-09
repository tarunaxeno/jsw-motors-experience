/*
 * CTA tracking. One delegated click listener on the whole document —
 * delegation means it also covers blocks decorated after this runs. Identity
 * comes from the authored data-cta ("location:interest:action"), never from
 * the href. type / nextPage / referrer / currentPage are derived.
 *
 * Guard: the form's Get OTP / Resend / Submit controls are NOT CTAs — they
 * carry data-action, not data-cta, so closest('[data-cta]') never matches them.
 */

import {
  dataLayerPush, interaction, token, componentOf, linkCta, refineCta, FILE_RE,
  isProductPage,
} from './datalayer.js';
import ctaLocationOf from './cta-metadata.js';

let registered = false;

// public toll-free numbers (1800 / 1860, optional +91): the only tel: allowed in nextPage
const TOLL_FREE = /^(?:91)?(?:1800|1860)\d{6,7}$/;

/**
 * Readable text for cta.text. el.textContent alone runs sibling elements
 * together with no separator (e.g. a card's category/title/date render as
 * "LATEST UPDATEThe real story...15 OCT2026") since there's no whitespace
 * text node between them in the markup — this joins each text node with a
 * space instead.
 * @param {Element} el
 * @returns {string}
 */
function textOf(el) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const parts = [];
  let node = walker.nextNode();
  while (node) {
    const text = node.textContent.trim();
    if (text) parts.push(text);
    node = walker.nextNode();
  }
  return parts.join(' ');
}

/**
 * Describes the article a clicked card/link points to, read from the
 * data-content-… and data-list-… attributes buildArticleCard() sets. Returns null
 * for a non-card element — the caller must still push that null explicitly
 * (never omit the key), or a stale value from a previous card click lingers
 * in Adobe's merged data-layer state and gets attributed to the wrong click.
 * @param {Element} el
 * @returns {object|null}
 */
function linkedContentOf(el) {
  if (!el.dataset.contentId) return null;
  const linkedContent = {
    type: el.dataset.contentType,
    category: el.dataset.contentCategory,
    id: el.dataset.contentId,
  };
  // article lists only (a brochure or film has no list)
  if (el.dataset.listPosition) linkedContent.listPosition = Number(el.dataset.listPosition);
  if (el.dataset.contentDate) linkedContent.publishDate = el.dataset.contentDate;
  if (el.dataset.listFilter) linkedContent.listFilter = el.dataset.listFilter;
  return linkedContent;
}

/** Register the single delegated ctaClick listener. Idempotent. */
export default function initCtaTracking() {
  if (registered) return;
  registered = true;

  document.addEventListener('click', (clickEvent) => {
    // auto-advancing carousels call button.click(); only real user clicks count
    if (!clickEvent.isTrusted) return;
    const el = clickEvent.target.closest('[data-cta], a[href]');
    if (!el) return;
    if (!el.dataset.cta && el.tagName === 'A') {
      // Global safety net for any button not already tagged by a specialized block
      if (!el.dataset.cta && (el.classList.contains('button') || el.closest('.button-wrapper'))) {
        el.dataset.cta = linkCta(el, ctaLocationOf(el));
      }
    }
    if (!el.dataset.cta) return;
    // product pages: data-ui controls push componentInteraction instead (one push per action)
    if (isProductPage() && el.hasAttribute('data-ui')) return;

    // Do NOT name a variable `location` — it shadows window.location.
    const [rawLocation, rawInterest, rawAction] = el.dataset.cta.split(':');
    const ctaLocation = token(rawLocation);
    if (!ctaLocation) return; // malformed: suppress

    const href = el.getAttribute('href');
    const { interest: ctaInterest, action: ctaAction } = refineCta(el, href, {
      interest: token(rawInterest) || 'not-set',
      action: token(rawAction) || 'not-set',
    });
    // keep the DOM in step with what is pushed
    el.dataset.cta = `${ctaLocation}:${ctaInterest}:${ctaAction}`;
    let type = 'action';
    let nextPage = null;

    // in-page anchor: type stays "action", nextPage keeps the hash
    if (href && href.startsWith('#') && href.length > 1) {
      nextPage = new URL(href, window.location.href).href;
    }

    if (href && !href.startsWith('#')) {
      const destinationUrl = new URL(href, window.location.origin);
      // Same page, different hash — an anchor jump, not a navigation, however
      // the author wrote the href ("#register" or "/home#register" from /home).
      const isSamePageAnchor = destinationUrl.hash
        && destinationUrl.origin === window.location.origin
        && destinationUrl.pathname === window.location.pathname
        && destinationUrl.search === window.location.search;
      nextPage = destinationUrl.href;
      if (!isSamePageAnchor) {
        if (destinationUrl.origin !== window.location.origin) type = 'external';
        else if (FILE_RE.test(destinationUrl.pathname)) type = 'download';
        else type = 'navigation';
      }

      // Section 11: never push an email address or phone number, in any
      // format — must run after the block above, which otherwise leaves the
      // raw mailto:/tel: address in nextPage.
      // Sole exception: public toll-free numbers (TOLL_FREE).
      if (href.startsWith('mailto:')) nextPage = null;
      if (href.startsWith('tel:')) {
        const digits = href.replace(/\D/g, '');
        if (TOLL_FREE.test(digits)) {
          nextPage = `tel:${digits}`;
          type = 'external';
        } else {
          nextPage = null;
        }
      }
    }

    const position = Number(el.closest('[data-cta-position]')?.dataset.ctaPosition) || null;
    // data-cta-text wins; glitch links split the label into letters (textOf would
    // read "R e g i s t e r"), so those use their aria-label
    const letterSplit = el.matches('.glitch, .accordion-cta-glitch')
      || !!el.querySelector('.glitch-char, .glitch-l');
    const text = el.dataset.ctaText
      || (letterSplit && el.getAttribute('aria-label'))
      || textOf(el)
      || el.getAttribute('aria-label')
      || '';

    dataLayerPush({
      event: 'ctaClick',
      cta: {
        key: `${ctaLocation}:${ctaInterest}:${ctaAction}`,
        location: ctaLocation,
        interest: ctaInterest,
        action: ctaAction,
        type,
        text: text.trim().slice(0, 100),
        position,
        referrer: document.referrer || null,
        currentPage: window.location.href,
        nextPage,
      },
      linkedContent: linkedContentOf(el),
      component: componentOf(el),
      interaction: interaction('ctaClick'),
    });
    // capture phase: so blocks that stopPropagation() are still counted
  }, true);
}
