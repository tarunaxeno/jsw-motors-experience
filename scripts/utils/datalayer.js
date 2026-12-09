/*
 * Adobe Client Data Layer (ACDL) helper — the single funnel for every push to
 * window.adobeDataLayer. No block calls adobeDataLayer.push directly; everything
 * goes through dataLayerPush() here.
 *
 * Naming is a hard contract: Adobe listens for exact event/field names — a typo
 * is silence, not an error. Keep values lowercase, hyphen-separated, colon-keyed.
 */

// Hosts on which the dev-mode validator is silenced (production only: the brand site and the
// dealer sites)
const PROD_HOSTS = ['www.jswmotors.com', 'dealers.jswmotors.com'];

// Per-page-load interaction state. Reset by the pageView push.
const state = { count: 0, start: Date.now() };

/** Reset on each page load. Called once by the pageView push. */
export function resetInteractions() {
  state.count = 0;
  state.start = Date.now();
}

/**
 * Build the interaction object. Pass the event name.
 * Server-confirmation events (leadSubmit, formSubmitFailure) pass increment
 * false so they report the same count as the action they answer.
 * @param {string} eventName
 * @param {boolean} [increment=true]
 * @returns {{count:number, sequence:string, sincePageView:number}}
 */
export function interaction(eventName, increment = true) {
  if (increment) state.count += 1;
  return {
    count: state.count,
    sequence: eventName,
    sincePageView: Date.now() - state.start,
  };
}

/** Machine token: lowercase, trimmed, spaces to hyphens, safe charset. */
export function token(value) {
  if (value === null || value === undefined) return null;
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '');
}

/** Colon-joined machine key, no spaces: "kmi:email:email-invalid-format". */
export function key(...parts) {
  return parts.map((part) => token(part) || 'not-set').join(':');
}

/** Page name: same rules as every other key. "jsw:brand:coming-soon:home". */
export function pageName(...segments) {
  return key('jsw', ...segments);
}

// Data-layer component types per block. EDS already sets data-block-name;
// this adds the semantic `type` componentOf() reports. Blocks not listed fall
// back to "content" below. Consumed by scripts.js's decorateDataLayerHooks(),
// which writes it onto each block as data-block-type.
export const BLOCK_TYPES = {
  'register-form': 'form',
  hero: 'hero',
  countdown: 'countdown',
  'social-deck': 'media',
  embed: 'media',
  header: 'nav',
  footer: 'nav',
  'promo-footer': 'nav',
  floater: 'nav',
  'interactive-showcase': 'showcase',
  'article-carousel': 'carousel',
  'featured-blogs': 'carousel',
  cards: 'cards',
  tabs: 'tabs',
  events: 'events',
  accordion: 'accordion',
  'article-info': 'article',
  modal: 'modal',
  'spec-table': 'spec-table',
  table: 'table',
  video: 'media',
};

/* ---- Product pages: pagetype metadata "pdp" ---- */

let productPage;

export function isProductPage() {
  if (productPage === undefined) {
    const type = document.querySelector('meta[name="pagetype"]')?.content;
    productPage = type?.trim().toLowerCase() === 'pdp';
  }
  return productPage;
}

/** The product values every push after pageView carries; a colour or trim pick updates them. */
export const pdpProduct = { model: 'not-set', exteriorColour: 'not-set', interiorTrim: 'not-set' };

export function setProduct(changes) {
  Object.assign(pdpProduct, changes);
}

/**
 * Build the component object from the DOM rather than hardcoding. Matches a
 * real authored EDS block (.block) or, for page-level UI that isn't one (e.g.
 * article-toc, built inline by a section decorator), an opt-in marker of
 * data-component-name/data-component-type set directly on that element —
 * never the "block" class itself, which would wrongly pull it into EDS's
 * block-decoration/loading pipeline.
 * @param {Element} el an element inside the block
 * @param {boolean} [byItem] report a repeated item's own position (default) or the section's
 * @returns {object|undefined}
 */
export function componentOf(el, byItem = true) {
  const block = el.closest('.block, [data-component-name]');
  if (!block) return undefined;
  // Repeated items inside one block (social tiles, footer links) set their own
  // 1-based data-cta-position; the section index alone can't tell them apart.
  const itemPosition = byItem && el.closest('[data-cta-position]')?.dataset.ctaPosition;
  const heading = block.querySelector('h1, h2, h3, h4, h5, h6');
  return {
    name: block.dataset.componentName || block.dataset.blockName || block.classList[0] || null,
    type: block.dataset.componentType || block.dataset.blockType || 'content',
    variant: block.dataset.variant || 'default',
    title: block.dataset.componentTitle || (heading && token(heading.textContent)) || null,
    position: Number(itemPosition || block.closest('.section')?.dataset.sectionIndex) || null,
  };
}

/**
 * Gives a link in a section's default content (outside any block) the component
 * componentOf() would otherwise not find; the title is the section heading.
 */
export function tagComponent(el, name) {
  if (!el || el.closest('.block, [data-component-name]')) return;
  el.dataset.componentName = name;
  el.dataset.componentType = BLOCK_TYPES[name] || 'content';
  const heading = el.closest('.section')?.querySelector('h1, h2, h3');
  const title = token(heading?.textContent);
  if (title) el.dataset.componentTitle = title;
}

/** id the register-form block gives its form; a link to `#register` is a Register Interest link. */
export const REGISTER_ID = 'register';

/** True when the link's href hash equals REGISTER_ID, whatever the path or label. */
function isRegisterLink(el) {
  const href = el?.getAttribute?.('href');
  if (!href || !href.includes('#')) return false;
  try {
    return new URL(href, window.location.href).hash === `#${REGISTER_ID}`;
  } catch {
    return false;
  }
}

export const FILE_RE = /\.(pdf|zip|docx?|xlsx?|pptx?|csv)$/i;
const SOCIAL_HOSTS = ['facebook.com', 'instagram.com', 'linkedin.com', 'twitter.com', 'x.com',
  'youtube.com', 'youtu.be', 'threads.net', 't.me', 'pinterest.com'];

const hostIn = (host, list) => list.some((d) => host === d || host.endsWith(`.${d}`));

function isMapUrl(url) {
  const { hostname, pathname } = url;
  return /(^|\.)maps\./.test(hostname)
    || hostIn(hostname, ['maps.app.goo.gl', 'openstreetmap.org'])
    || (/(^|\.)(google\.[a-z.]+|goo\.gl|bing\.com)$/.test(hostname) && /^\/maps/.test(pathname));
}

/**
 * Shared vocabulary rules for a link's interest/action; an explicit block action is kept.
 * Register link, tel: and mailto: override; otherwise the default "view" is derived
 * from the element (tab → filter, social → follow, map → directions, file → download).
 */
export function refineCta(el, href, current) {
  if (isRegisterLink(el)) return { interest: 'register-interest', action: 'notify-me' };
  if (href?.startsWith('tel:')) return { interest: 'phone', action: 'call' };
  if (href?.startsWith('mailto:')) return { interest: 'email', action: 'email' };
  if (current.action !== 'view') return current;

  if (el.getAttribute('role') === 'tab' || el.hasAttribute('aria-selected')) {
    return { ...current, action: 'filter' };
  }
  let url = null;
  try { url = href ? new URL(href, window.location.href) : null; } catch { /* malformed */ }
  if (url && /^https?:$/.test(url.protocol)) {
    if (url.origin !== window.location.origin && hostIn(url.hostname, SOCIAL_HOSTS)) {
      return { ...current, action: 'follow' };
    }
    if (isMapUrl(url)) return { ...current, action: 'directions' };
    if (FILE_RE.test(url.pathname) || el.hasAttribute('download')) {
      return { ...current, action: 'download' };
    }
  }
  return current;
}

/**
 * Default data-cta for a link: <location>:<label>:<action>, with refineCta applied.
 * `label` defaults to the link text.
 */
export function linkCta(a, location, label = a.textContent) {
  const { interest, action } = refineCta(a, a.getAttribute('href'), {
    interest: token(label) || 'not-set',
    action: 'view',
  });
  return `${location}:${interest}:${action}`;
}

/** footer:<platform>:follow — shared by footer.js and promo-footer.js. */
export function socialCta(platform) {
  return `footer:${token(platform) || 'not-set'}:follow`;
}

/** footer:<link-text>:view for the legal-copy links (privacy, terms, cookies, ...). */
export function legalCta(linkText) {
  return `footer:${token(linkText) || 'not-set'}:view`;
}

// Agreed CTA vocabularies for the dev-mode validator.
const VOCAB = {
  location: ['hero', 'header', 'floater', 'footer',
    'social-deck', 'register-form', 'countdown',
    'stats-production', 'newsroom-hero', 'article-carousel', 'featured-blogs',
    'media-kit', 'content-listing', 'breadcrumb', 'article-toc',
    'related-articles', 'reach-us', 'body',
    'cards', 'tabs', 'events', 'interactive-showcase', 'accordion', 'spec-table', 'reserve-band',
    'about-timeline', 'about-pillars'],
  action: ['notify-me', 'view', 'watch', 'follow', 'share', 'download',
    'submit', 'back', 'change-number', 'resend',
    'filter', 'email', 'call', 'directions', 'book', 'click'],
  type: ['navigation', 'action', 'external', 'download'],
  ui: ['colour-select', 'trim-select', 'view-switch', 'hotspot-open', 'detail-next',
    'detail-close', 'carousel-next', 'carousel-prev', 'carousel-select', 'feature-open',
    'feature-next', 'feature-prev', 'feature-close', 'tab-select', 'faq-open', 'faq-close',
    'media-unmute', 'media-mute', 'media-play', 'media-pause', 'menu-open', 'menu-close', 'section-view'],
};

/**
 * Development-mode validator. Logs console warnings for malformed values so
 * they are caught before reaching the reporting environment, where they
 * cannot be corrected retrospectively. Never throws.
 * @param {object} payload
 */
function validate(payload) {
  // eslint-disable-next-line no-console
  const warn = (message) => console.warn(`[dataLayer] ${message}`, payload);

  if (!payload.event) warn('push has no event name');

  if (payload.cta) {
    const { cta } = payload;
    ['location', 'interest', 'action'].forEach((field) => {
      const value = cta[field];
      if (!value) warn(`cta.${field} is empty`);
      else if (value !== token(value)) warn(`cta.${field} is not normalised: "${value}"`);
    });
    if (cta.location && !VOCAB.location.includes(cta.location)) {
      warn(`cta.location "${cta.location}" is not in the agreed vocabulary`);
    }
    if (cta.action && !VOCAB.action.includes(cta.action)) {
      warn(`cta.action "${cta.action}" is not in the agreed vocabulary`);
    }
    if (cta.type && !VOCAB.type.includes(cta.type)) {
      warn(`cta.type "${cta.type}" is not valid`);
    }
  }

  if (payload.ui) {
    if (!VOCAB.ui.includes(payload.ui.action)) {
      warn(`ui.action "${payload.ui.action}" is not in the agreed vocabulary`);
    }
    if (!payload.ui.value) warn('ui.value is empty');
  }

  if (payload.page?.pageName) {
    const { pageName: name } = payload.page;
    if (/\s/.test(name)) warn(`page.pageName contains a space: "${name}"`);
    if (name !== name.toLowerCase()) warn(`page.pageName is not lowercase: "${name}"`);
    if (!/^jsw(:[a-z0-9-]+)+$/.test(name)) {
      warn(`page.pageName does not match "jsw:section:subsection:page": "${name}"`);
    }
  }

  if (payload.form?.errorDetail && /\s/.test(payload.form.errorDetail)) {
    warn(`form.errorDetail must contain no spaces: "${payload.form.errorDetail}"`);
  }

  Object.entries(payload).forEach(([objectKey, value]) => {
    if (value && typeof value === 'object') {
      Object.entries(value).forEach(([field, fieldValue]) => {
        if (typeof fieldValue === 'string' && fieldValue !== fieldValue.trim()) {
          warn(`${objectKey}.${field} has leading or trailing whitespace: "${fieldValue}"`);
        }
        if (fieldValue === 'undefined' || fieldValue === 'null') {
          warn(`${objectKey}.${field} is the string "${fieldValue}" rather than a real value`);
        }
      });
    }
  });
}

/**
 * The only push function. Validates off-production, then pushes to the ACDL.
 * Never throws — tracking must not break the page.
 * @param {object} payload
 */
export function dataLayerPush(payload) {
  try {
    const withProduct = isProductPage() && !('product' in payload)
      && !['pageView', 'pageError'].includes(payload.event);
    const data = withProduct ? { ...payload, product: { ...pdpProduct } } : payload;
    if (!PROD_HOSTS.includes(window.location.hostname)) validate(data);
    window.adobeDataLayer = window.adobeDataLayer || [];
    window.adobeDataLayer.push(data);
  } catch {
    // Swallow deliberately — a tracking failure must never surface to the user.
  }
}

/**
 * componentInteraction for a control that is not a CTA (marked data-ui, so ctaClick skips it).
 * Product pages only, and not for clicks the page made itself (auto-advancing carousel).
 */
export function trackInteraction(el, action, {
  value, previousValue = null, index = null, total = null,
} = {}, event = null) {
  if (!isProductPage() || (event && !event.isTrusted) || !el) return;
  const number = (n) => (Number.isFinite(n) ? n : null);
  dataLayerPush({
    event: 'componentInteraction',
    ui: {
      action,
      value: token(value) || 'not-set',
      previousValue: previousValue === null || previousValue === undefined
        ? null : token(previousValue) || 'not-set',
      index: number(index),
      total: number(total),
    },
    component: componentOf(el, false) || null,
    interaction: interaction('componentInteraction'),
  });
}

/** Returns whether the visitor has just clicked, pressed a key or swiped inside root. */
export function userInput(root, ms = 600) {
  let last = -Infinity;
  const mark = (e) => { if (e.isTrusted) last = performance.now(); };
  ['click', 'keydown', 'touchend'].forEach((type) => root.addEventListener(type, mark, true));
  return () => performance.now() - last < ms;
}
