// Builds and pushes the per-load pageView event in the eager phase.

import { getMetadata } from '../aem.js';
import {
  dataLayerPush, pageName, token, resetInteractions, isProductPage, setProduct,
} from './datalayer.js';
import { categoryTokenOf, parseDate, contentTypeFromPath } from './article-data.js';

// data-screen value → furthest journey milestone reached.
const SCREEN_TO_MILESTONE = { fields: 'form', otp: 'verification', success: 'registered' };

// The prod domains (the brand site and the dealer sites) always win; elsewhere use page
// metadata, defaulting to dev.
const PROD_HOSTS = ['www.jswmotors.com', 'jswmotors.com', 'dealers.jswmotors.com'];
function environment() {
  const host = window.location.hostname;
  if (PROD_HOSTS.includes(host)) return 'prod';
  return getMetadata('environment') || (host.startsWith('beta.') ? 'beta' : 'dev');
}

// Used when the path is too shallow to supply a section.
const DEFAULT_SITE_SECTION = 'brand';
const DEFAULT_SUBSECTION = 'landing';
// Pages that don't fit the path rules: key = last path segment, value = the values
// to override (the rest come from the path). Authored pagetype still wins over `type`.
const PAGE_OVERRIDES = {
  'thank-you': {
    siteSection: 'brand', subSection: 'registration', page: 'thank-you', type: 'thank-you',
  },
};

// The override for the current page, if any (matched on the last path segment).
function pageOverride() {
  const segments = window.location.pathname.split('/').filter(Boolean);
  return PAGE_OVERRIDES[segments[segments.length - 1]] || {};
}

// Anchored from the end: last = page slug, then subsection, then site section.
// Root is jsw:home:landing:home; a single-segment path (/newsroom) is its own landing
// page, with the authored page type as subSection. Exceptions: PAGE_OVERRIDES.
function pageFromPath(pageType) {
  const segments = window.location.pathname.split('/').filter(Boolean);
  const { length } = segments;

  // /vehicles/combat -> jsw:vehicles:combat:pdp, /code-t -> jsw:code-t:landing:pdp
  if (isProductPage()) {
    const siteSection = token(segments[0]) || DEFAULT_SITE_SECTION;
    const subSection = token(segments[1]) || DEFAULT_SUBSECTION;
    return { pageName: pageName(siteSection, subSection, 'pdp'), siteSection, subSection };
  }

  let page;
  let subSection;
  let siteSection;
  if (length === 0) {
    page = 'home';
    subSection = DEFAULT_SUBSECTION;
    siteSection = 'home';
  } else if (length === 1) {
    [page] = segments;
    [siteSection] = segments;
    subSection = (pageType && !['not-set', 'home'].includes(pageType)) ? pageType : DEFAULT_SUBSECTION;
  } else {
    page = segments[length - 1];
    subSection = segments[length - 2];
    siteSection = length >= 3 ? segments[length - 3] : DEFAULT_SITE_SECTION;
  }

  const override = pageOverride();
  page = override.page || page;
  subSection = override.subSection || subSection;
  siteSection = override.siteSection || siteSection;

  const parts = [siteSection, subSection, page].filter(Boolean);
  return {
    pageName: pageName(...parts),
    siteSection: token(siteSection) || 'not-set',
    subSection: token(subSection) || 'not-set',
  };
}

// Page type: authored pagetype metadata, else inferred so it is never not-set
// on the pages that matter (the paid-media homepage rule depends on "home").
function pageTypeOf() {
  const authored = getMetadata('pagetype');
  if (authored) return authored;
  const segments = window.location.pathname.split('/').filter(Boolean);
  if (pageOverride().type) return pageOverride().type;
  if (segments.length === 0) return 'home';
  if (document.querySelector('.article-info')) return 'article';
  if (segments.length === 1) return 'landing';
  return 'not-set';
}

// Journey milestone: authored "milestone" metadata, else the register-form's
// data-screen, else awareness.
export function milestone() {
  const authored = token(getMetadata('milestone'));
  if (authored) return authored;
  if (isProductPage()) return 'consideration';
  const block = document.querySelector('.register-form[data-screen]');
  return (block && SCREEN_TO_MILESTONE[block.dataset.screen]) || 'awareness';
}

// Campaign from cid (<source>_<channel>_<campaign>_<adgroup>_<creative>), else utm_*.
// Returns undefined when there is no campaign.
export function campaign() {
  const params = new URLSearchParams(window.location.search);
  const cid = params.get('cid');

  if (cid) {
    // Split before tokenising: token() strips underscores.
    const raw = cid.trim().toLowerCase();
    const [source, channel, name, adGroup, creative] = raw.split('_').map((segment) => token(segment));
    return {
      cid: raw,
      source,
      channel,
      name,
      adGroup: adGroup || 'not-set',
      creative: creative || 'not-set',
    };
  }

  const utmSource = params.get('utm_source');
  const utmMedium = params.get('utm_medium');
  const utmCampaign = params.get('utm_campaign');
  if (utmSource && utmMedium) {
    return {
      cid: `utm:${token(utmSource)}_${token(utmMedium)}_${token(utmCampaign) || 'not-set'}`,
      source: token(utmSource),
      channel: token(utmMedium),
      name: token(utmCampaign) || 'not-set',
      adGroup: 'not-set',
      creative: 'not-set',
    };
  }

  return undefined;
}

// Article-detail only, read from the raw article-info block markup (present
// before decoration) with the same field order/fallbacks article-info.js
// uses — so content matches whatever the page actually displays.
// category: authored category field, else cq-tags (not the index JSON, which
// isn't available yet in the eager phase).
// publishDate: the "Published" byline date (article-info-published), not the
// separate "date" row — the two can differ and this is the one agreed as the
// source of truth.
// type/id: derived from the URL shape, same convention as findLinkedArticle()
// in articles.js (/newsroom/news/... -> news, /blogs/... -> blog); id is the
// slug, the last path segment.
function articleContent() {
  const block = document.querySelector('.article-info');
  if (!block) return undefined;

  const { pathname } = window.location;
  const type = contentTypeFromPath(pathname);
  const id = pathname.split('/').filter(Boolean).pop() || null;

  const authoredPublished = block.children[1]?.textContent.trim() || '';
  const authoredCategory = block.children[3]?.textContent.trim() || '';
  const category = categoryTokenOf({ tags: authoredCategory })
    || categoryTokenOf({ tags: getMetadata('cq-tags') }) || null;
  const publishMs = parseDate(authoredPublished) || parseDate(getMetadata('published-time'));

  return {
    type,
    category,
    id,
    publishDate: publishMs ? new Date(publishMs).toISOString().slice(0, 10) : null,
  };
}

/* ---- Product page only: the product, from authored page metadata and the page's swatches ---- */

// a Cover showcase's View name and the colour (or trim) it shows on load, decorated or not:
// undecorated, read the way interactive-showcase.js reads its rows (its first item's title)
function coverOnLoad(block) {
  if (block.dataset.blockStatus === 'loaded') {
    const tab = block.querySelector('[role="tab"][aria-selected="true"]');
    return { label: block.dataset.viewLabel || '', swatch: tab?.getAttribute('aria-label') };
  }
  const rows = [...block.children];
  const items = rows.filter((r) => r.dataset.aueModel === 'interactive-showcase-item'
    || (!r.dataset.aueModel && (r.querySelector('picture, li') || r.children.length > 2)));
  const head = rows.find((r) => r.dataset.aueModel === 'interactive-showcase')
    || rows.find((r) => !items.includes(r));
  const fields = rows.filter((r) => r !== head && !items.includes(r));
  const button = fields.find((r) => r.querySelector('[data-aue-prop="link"], a'));
  const labelRow = fields.find((r) => r.querySelector('[data-aue-prop="label"]'))
    || fields.find((r) => r !== button);
  const cells = [...(items[0]?.children || [])];
  const media = cells.find((c) => c.querySelector('picture')) || cells[0];
  const hot = cells.find((c) => c !== media && c.querySelector('li'))
    || (cells.length >= 3 ? cells[cells.length - 1] : null);
  const title = cells.find((c) => c.matches('[data-aue-prop="title"]') || c.querySelector('[data-aue-prop="title"]'))
    || cells.find((c) => c !== media && c !== hot);
  return { label: labelRow?.textContent.trim() || '', swatch: title?.textContent };
}

function swatchesOnLoad() {
  const shown = { exteriorColour: 'not-set', interiorTrim: 'not-set' };
  document.querySelectorAll('main .interactive-showcase.cover').forEach((block) => {
    const { label, swatch } = coverOnLoad(block);
    const key = /interior|trim/i.test(label) ? 'interiorTrim' : 'exteriorColour';
    if (shown[key] === 'not-set') shown[key] = token(swatch) || 'not-set';
  });
  return shown;
}

const metaToken = (name) => token(getMetadata(name)) || 'not-set';

function productOf() {
  const { exteriorColour, interiorTrim } = swatchesOnLoad();
  const product = {
    brand: 'jsw',
    model: metaToken('model'),
    bodyType: metaToken('body-type'),
    powertrain: metaToken('powertrain'),
    variant: metaToken('variant'),
    exteriorColour,
    interiorTrim,
    // the page shows a placeholder price and no availability yet
    priceFrom: 'not-set',
    currency: 'inr',
    availability: 'not-set',
  };
  setProduct({ model: product.model, exteriorColour, interiorTrim });
  return product;
}

// Call once per load, right before decorateMain(). Resets interaction state.
export function pushPageView() {
  resetInteractions();

  // pageName is always built from the path, no authoring needed. template
  // defaults to the page type (same value, per the analytics spec).
  const pageType = pageTypeOf();
  const fromPath = pageFromPath(pageType);
  const page = {
    pageName: fromPath.pageName,
    siteSection: fromPath.siteSection || 'not-set',
    subSection: fromPath.subSection || 'not-set',
    template: getMetadata('template') || pageType,
    type: pageType,
    language: 'en-in',
    environment: environment(),
  };

  const payload = {
    event: 'pageView',
    page,
    journey: { milestone: milestone() },
  };

  const campaignData = campaign();
  if (campaignData) payload.campaign = campaignData;

  const contentData = articleContent();
  if (contentData) payload.content = contentData;

  if (isProductPage()) payload.product = productOf();

  dataLayerPush(payload);
}

// Call once per load, right after pushPageView(), only on error pages.
export function pushPageError(code) {
  dataLayerPush({
    event: 'pageError',
    error: {
      type: 'http',
      code,
      requestUrl: window.location.href,
      referrer: document.referrer || null,
    },
  });
}
