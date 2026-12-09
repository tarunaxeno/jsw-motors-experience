// Page structured data (JSON-LD), built from the rendered page. Template and scope follow the
// "Schema Opportunity Analysis" workbook; the schema types the workbook marks as not built yet
// (WebSite/SearchAction, Service, CollectionPage, HowTo, OfferCatalog) are deliberately not
// produced.

import { getMetadata } from '../aem.js';
import { fetchPlaceholders, inEditor } from './common.js';
import { parseDate } from './article-data.js';
import { contentTypeFromPath } from '../articles.js';
import { getPageDealer } from './dealer-api.js';

const SCRIPT_ID = 'schema-jsonld';
const HOME_PATH = '/';
const LISTING_PATHS = ['/blogs', '/newsroom', '/newsroom/news'];
// used when neither the placeholders nor the footer give them
const BRAND_NAME = 'JSW Motors';
const ABOUT_PATH = '/about-us';
const CONTACT_PATH = '/contact-us';
// product pages: code-t today, product-page once it is renamed
const PRODUCT_PATHS = ['/code-t', '/combat'];
// dealer pages on this site: this path and every page under it
const DEALERS_PATH = '/dealers';
// the dealer sites (their own content, this code): every page with a Dealer hero is a dealer's
const DEALER_HOSTS = /^(?:(?:dev|stage)-)?dealers\.jswmotors\.com$|--jsw-dealers(?:-[a-z]+)?--[a-z0-9-]+\.aem\.(?:page|live)$/;
// placeholders (placeholders.json) that take the place of the values above, and the car's facts
const PLACEHOLDER_KEYS = {
  brand: 'brandName',
  about: 'aboutPagePath',
  contact: 'contactPagePath',
  product: 'productPagePath',
  dealers: 'dealersPagePath',
  carName: 'carName',
  bodyType: 'carBodyType',
  fuelType: 'carFuelType',
  priceRange: 'dealerPriceRange',
};
// a dealer's opening hours
const DEALER_HOURS = {
  days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  opens: '10:00',
  closes: '19:00',
};
// the FAQ Columns and FAQ Center section styles, and the FAQ style of the Tabs block
const FAQ_SECTIONS = 'main > .section:is(.faq-columns, .faq-center, :has(.tabs.faq))';
const SOCIAL_HOSTS = ['facebook.com', 'instagram.com', 'x.com', 'twitter.com', 'linkedin.com', 'youtube.com'];
const WAIT_MS = 5000;

const { origin } = window.location;
const orgId = `${origin}/#organization`;
const text = (el) => el?.textContent.replace(/\s+/g, ' ').trim() || '';
const absolute = (url) => {
  try {
    return new URL(url, window.location.href).href;
  } catch {
    return '';
  }
};
const iso = (ms) => (ms ? new Date(ms).toISOString() : undefined);

/** @returns {string} the page path without a trailing slash ("/" stays "/") */
function currentPath() {
  const path = window.location.pathname.replace(/\/+$/, '');
  return path || HOME_PATH;
}

const pageUrl = () => `${origin}${currentPath() === HOME_PATH ? HOME_PATH : currentPath()}`;

/**
 * A page path from a placeholder or a link ("about-us", "/about-us/", a full address on this
 * site), without a trailing slash; '' for none or another site's.
 * @param {string} value
 */
function pathOf(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw, `${origin}/`);
    return url.origin === origin ? url.pathname.replace(/\/+$/, '') || HOME_PATH : '';
  } catch {
    return '';
  }
}

// the brand and page paths in use: placeholders first, then the footer, then the defaults above
const site = {
  brand: BRAND_NAME,
  about: ABOUT_PATH,
  contact: CONTACT_PATH,
  product: PRODUCT_PATHS,
  dealers: DEALERS_PATH,
  placeholders: {},
};

/** The brand in the footer's copyright line ("© 2026 JSW Motors"), or ''. */
function footerBrand() {
  const line = [...document.querySelectorAll('footer p, footer span, footer div')]
    .map(text).find((value) => value.startsWith('©'));
  const match = line?.match(/^©\s*(?:\d{4}\s*)?([^.|,]+)/);
  return match ? match[1].trim() : '';
}

/** The path of the footer link whose text starts the way `pattern` says, or ''. */
function footerPath(pattern) {
  const link = [...document.querySelectorAll('footer a[href]')].find((a) => pattern.test(text(a)));
  return link ? pathOf(link.getAttribute('href')) : '';
}

async function readSite() {
  const ph = await fetchPlaceholders();
  const value = (key) => String(ph[PLACEHOLDER_KEYS[key]] || '').trim();
  const products = value('product').split(',').map(pathOf).filter(Boolean);
  Object.assign(site, {
    placeholders: ph,
    brand: value('brand') || footerBrand() || BRAND_NAME,
    about: pathOf(value('about')) || footerPath(/^about/i) || ABOUT_PATH,
    contact: pathOf(value('contact')) || footerPath(/^contact/i) || CONTACT_PATH,
    product: products.length ? products : PRODUCT_PATHS,
    dealers: pathOf(value('dealers')) || DEALERS_PATH,
  });
}

/** A car or dealer fact from its placeholder, or ''. */
const fact = (key) => String(site.placeholders[PLACEHOLDER_KEYS[key]] || '').trim();

const onDealerSite = () => DEALER_HOSTS.test(window.location.hostname);

/**
 * Resolves with the first element matching the selector, or null after a timeout. The header
 * and footer load on their own schedule, so the schema waits for what it reads from them.
 * @param {string} selector
 * @returns {Promise<Element|null>}
 */
function whenPresent(selector) {
  const found = document.querySelector(selector);
  if (found) return Promise.resolve(found);
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      const el = document.querySelector(selector);
      if (el) {
        observer.disconnect();
        resolve(el);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => {
      observer.disconnect();
      resolve(null);
    }, WAIT_MS);
  });
}

/**
 * Resolves once every block matching the selector has loaded, or after a timeout, so the schema
 * reads the FAQ and the specs as they show.
 * @param {string} selector
 * @returns {Promise<void>}
 */
function whenLoaded(selector) {
  const pending = () => [...document.querySelectorAll(selector)]
    .some((el) => el.dataset.blockStatus !== 'loaded');
  if (!pending()) return Promise.resolve();
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      if (pending()) return;
      observer.disconnect();
      resolve();
    });
    observer.observe(document.querySelector('main') || document.body, {
      attributes: true, attributeFilter: ['data-block-status'], subtree: true,
    });
    setTimeout(() => {
      observer.disconnect();
      resolve();
    }, WAIT_MS);
  });
}

/**
 * Social profile links in the footer. A link to a platform's bare home page (the footer's
 * placeholder content) is not a profile, so it is left out.
 * @returns {string[]}
 */
function socialProfiles() {
  const urls = [...document.querySelectorAll('footer a[href]')]
    .map((a) => {
      try {
        return new URL(a.href);
      } catch {
        return null;
      }
    })
    .filter((url) => url && SOCIAL_HOSTS.some((host) => url.hostname === host
            || url.hostname.endsWith(`.${host}`)) && url.pathname.replace(/\//g, ''))
    .map((url) => url.href);
  return [...new Set(urls)];
}

async function organization({ withContact = false } = {}) {
  const { placeholders } = site;
  const logo = document.querySelector('header img.logo-img, header .logo img');
  const sameAs = socialProfiles();
  const phone = placeholders.customerCarePhone;
  const email = placeholders.supportEmail;
  const node = {
    '@type': 'Organization',
    '@id': orgId,
    name: site.brand,
    url: `${origin}/`,
  };
    // the logoUrl placeholder wins; otherwise the header logo
  if (placeholders.logoUrl) node.logo = absolute(placeholders.logoUrl);
  else if (logo?.getAttribute('src')) node.logo = absolute(logo.currentSrc || logo.src);
  if (sameAs.length) node.sameAs = sameAs;
  if (phone || (withContact && email)) {
    node.contactPoint = {
      '@type': 'ContactPoint',
      contactType: 'customer service',
      ...(phone && { telephone: phone }),
      ...(withContact && email && { email }),
    };
  }
  return { node, logo: node.logo };
}

function breadcrumbList() {
  const items = [...document.querySelectorAll('main .breadcrumb ol > li')];
  const list = items.map((li, i) => {
    const name = text(li);
    const link = li.querySelector('a[href]');
    const last = i === items.length - 1;
    const item = link ? absolute(link.href) : (last && pageUrl());
    return name && item ? { name, item } : null;
  }).filter(Boolean);
  if (!list.length) return null;
  return {
    '@type': 'BreadcrumbList',
    itemListElement: list.map(({ name, item }, i) => ({
      '@type': 'ListItem', position: i + 1, name, item,
    })),
  };
}

function itemList() {
  const items = [...document.querySelectorAll('main .content-listing .cards > li')]
    .map((li) => {
      const link = li.querySelector('a[href]');
      const name = text(li.querySelector('h2, h3, h4')) || text(link);
      return link && name ? { name, url: absolute(link.href) } : null;
    })
    .filter(Boolean);
  if (!items.length) return null;
  return {
    '@type': 'ItemList',
    itemListElement: items.map(({ name, url }, i) => ({
      '@type': 'ListItem', position: i + 1, name, url,
    })),
  };
}

function headline() {
  return text(document.querySelector('main h1')) || getMetadata('og:title') || document.title;
}

/**
 * The page's FAQ accordions as one FAQPage: every question of every tab, repeats included, each
 * filed under its FAQ Tabs tab's label (its category).
 * @returns {object|null}
 */
function faqPage() {
  const questions = [...document.querySelectorAll(`${FAQ_SECTIONS} .accordion`)].flatMap((block) => {
    const tab = block.closest('.accordion-wrapper')?.getAttribute('aria-labelledby');
    const category = tab ? text(document.getElementById(tab)) : '';
    return [...block.querySelectorAll('.accordion-item')].map((item) => {
      const name = text(item.querySelector('.accordion-item-question'));
      const answer = text(item.querySelector('.accordion-item-body'));
      if (!name || !answer) return null;
      return {
        '@type': 'Question',
        name,
        ...(category && { about: { '@type': 'Thing', name: category } }),
        acceptedAnswer: { '@type': 'Answer', text: answer },
      };
    }).filter(Boolean);
  });
  if (!questions.length) return null;
  return { '@type': 'FAQPage', '@id': `${pageUrl()}#faq`, mainEntity: questions };
}

/** The page's words, each heading, paragraph and list item apart (not run together). */
const pageWords = () => [...document.querySelectorAll('main :is(h1, h2, h3, h4, h5, h6, p, li, dt, dd)')]
  .map(text).join(' ');

/**
 * The car's pictures, each once, at their full size: the dealer hero's product card, else the
 * page's share image and the hero's pictures.
 */
function carImages() {
  const card = [...document.querySelectorAll('main .hero .dealer-card img')];
  const urls = (card.length ? card.map((img) => img.getAttribute('src'))
    : [getMetadata('og:image'), ...[...document.querySelectorAll('main .hero img')]
      .map((img) => img.getAttribute('src'))])
    .filter((src) => src && !/\.svg(\?|$)/i.test(src))
    .map((src) => {
      try {
        const url = new URL(src, window.location.href);
        return `${url.origin}${url.pathname}`;
      } catch {
        return '';
      }
    })
    .filter(Boolean);
  return [...new Set(urls)];
}

/** The model's name: the dealer hero's product card ("[ New ] Combat"), else the Floater's. */
function modelName() {
  const card = document.querySelector('main .hero .dealer-card-title');
  return text(card).replace(/^\s*\[[^\]]*\]\s*/, '')
    || text(document.querySelector('.floater .floater-name'))
    || getMetadata('og:title') || headline();
}

/** A spec-table value whose label matches `pattern`, or ''. */
function specValue(pattern) {
  const row = [...document.querySelectorAll('main .spec-table dl > div')]
    .find((el) => pattern.test(text(el.querySelector('dt'))));
  return text(row?.querySelector('dd'));
}

/** A figure as the page writes it, without thousands separators ("1,100 km" to "1100 km"). */
const figure = (value) => value.replace(/(\d),(?=\d{2})/g, '$1').trim();

/** The specs section's side view of the car (its last car drawing), else the hero's picture. */
function carImage() {
  const drawing = [...document.querySelectorAll('main .specs-car img')].pop();
  if (drawing?.getAttribute('src')) {
    const url = new URL(drawing.getAttribute('src'), window.location.href);
    return `${url.origin}${url.pathname}`;
  }
  return carImages()[0] || '';
}

/**
 * The product page's car, as the SEO example has it: name, brand, url, description, image,
 * body and fuel type, its range, power, torque and acceleration, and its boot space.
 * @returns {object}
 */
function productCar() {
  const model = modelName();
  const short = site.brand.split(/\s+/)[0];
  const name = fact('carName')
    || (model.toLowerCase().startsWith(short.toLowerCase()) ? model : `${short} ${model}`);
  const words = pageWords();
  const intro = [...document.querySelectorAll('main .hero p')]
    .map(text).find((line) => line.length > 40 && !line.includes('₹'));
  const description = getMetadata('description') || intro;
  const image = carImage();
  // only as authored (a spec row, else its placeholder): never guessed from the page's wording
  const bodyType = specValue(/^body\s*(?:type|style)$/i) || fact('bodyType');
  const fuelType = specValue(/^fuel(?:\s*type)?$/i) || fact('fuelType');
  const found = (pattern, unit) => {
    const match = words.match(pattern);
    return match ? `${figure(match[1])} ${unit || match[2]}` : '';
  };
  const properties = [
    ['Total Range', specValue(/total range/i) || found(/(\d[\d,.]*)\s*km in all/i, 'km')],
    ['Electric Range', found(/(\d[\d,.]*)\s*km\s+(?:on|of)\s+(?:pure\s+)?electric/i, 'km')],
    ['Combined Power', specValue(/power/i) || found(/\b(\d[\d,.]*)\s*(PS|hp|bhp|kW)\b/i)],
    ['Torque', specValue(/torque/i) || found(/\b(\d[\d,.]*)\s*(Nm)\b/i)],
    ['Acceleration (0-100 km/h)', specValue(/acceleration|0\s*[-–]\s*100/i)
      || found(/0\s*(?:-|–|to)\s*100\s*(?:km\/h)?\D{0,20}?(\d+(?:\.\d+)?)\s*(?:s|sec|seconds)\b/i, 'seconds')],
  ].filter(([, value]) => value)
    .map(([label, value]) => ({ '@type': 'PropertyValue', name: label, value: figure(value) }));
  const boot = (specValue(/boot|cargo|luggage/i) || '').match(/(\d[\d,.]*)\s*(?:l|litres?|liters?)\b/i);
  return {
    '@type': 'Car',
    name,
    brand: { '@type': 'Brand', name: site.brand },
    url: pageUrl(),
    ...(description && { description }),
    ...(image && { image }),
    ...(bodyType && { bodyType }),
    ...(fuelType && { fuelType }),
    ...(properties.length && { additionalProperty: properties }),
    ...(boot && {
      cargoVolume: {
        '@type': 'QuantitativeValue', value: Number(boot[1].replace(/,/g, '')), unitText: 'L',
      },
    }),
  };
}

/** Home, then the page: for a page without a Breadcrumb block (the product page). */
function pageBreadcrumb(name) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/`,
      },
      {
        '@type': 'ListItem', position: 2, name, item: pageUrl(),
      },
    ],
  };
}

/**
 * The dealer hero's address ("Authorised Dealer, Plot 14, Sector 54, Golf Course Road,
 * Gurgaon, Haryana 122011") in its parts: the last is the state and PIN, the one before it the
 * city, the rest the street. An "Authorised Dealer" lead-in isn't part of it.
 * @returns {{street?: string, city?: string, state?: string, pin?: string}}
 */
function heroAddress() {
  const lines = [...document.querySelectorAll('main .hero .dealer-address')].map(text).join(', ');
  const parts = lines.split(',').map((part) => part.trim()).filter(Boolean);
  if (/authori[sz]ed/i.test(parts[0] || '')) parts.shift();
  if (!parts.length) return {};
  let last = parts.pop();
  const pin = last.match(/\b\d{6}\b/)?.[0] || '';
  last = last.replace(pin, '').trim();
  const state = last || (pin && parts.length > 1 ? parts.pop() : '');
  const city = parts.length > 1 ? parts.pop() : '';
  return {
    street: parts.join(', '), city, state, pin,
  };
}

/** The first phone link on the page, the footer's included: its number as shown. */
function dealerPhone() {
  const link = document.querySelector('main a[href^="tel:"]')
    || document.querySelector('footer a[href^="tel:"]');
  if (!link) return '';
  const shown = text(link);
  return (shown.replace(/\D/g, '').length >= 7 ? shown
    : decodeURIComponent(link.getAttribute('href').slice(4))).trim();
}

/**
 * The dealer page's showroom: name, storefront and phone, the address from the hero (or the
 * Dealer API), its point from the map card and its opening hours.
 * @returns {Promise<object|null>}
 */
async function automotiveBusiness() {
  const hero = document.querySelector('main .hero');
  const api = await Promise.race([
    getPageDealer(),
    new Promise((resolve) => { setTimeout(() => resolve(null), WAIT_MS); }),
  ]);
  const name = text(hero?.querySelector('h1')) || api?.name || headline();
  if (!name) return null;
  const storefront = [...(hero?.querySelectorAll('img') || [])]
    .find((img) => !img.closest('.dealer-card') && !/\.svg(\?|$)/i.test(img.getAttribute('src') || ''));
  const storefrontUrl = storefront && new URL(storefront.src);
  const image = storefrontUrl ? `${storefrontUrl.origin}${storefrontUrl.pathname}`
    : getMetadata('og:image') && absolute(getMetadata('og:image'));
  const fromHero = heroAddress();
  const address = {
    street: api?.street || fromHero.street,
    city: api?.city || fromHero.city,
    state: api?.state || fromHero.state,
    pin: api?.pin || fromHero.pin,
  };
  const point = document.querySelector('main [data-map-point]')?.dataset.mapPoint || api?.point || '';
  const [latitude, longitude] = point.split(',').map(Number);
  const card = text(hero?.querySelector('.dealer-card'));
  const priceRange = fact('priceRange')
    || card.match(/(?:starting\s+(?:from|at)\s+)?₹\s*[\d.,]*\d(?:\s*(?:lakh|crore))?/i)?.[0] || '';
  const telephone = dealerPhone();
  return {
    '@type': 'AutomotiveBusiness',
    '@id': `${pageUrl()}#dealer`,
    name,
    ...(image && { image }),
    url: pageUrl(),
    ...(telephone && { telephone }),
    ...(priceRange && { priceRange }),
    address: {
      '@type': 'PostalAddress',
      ...(address.street && { streetAddress: address.street }),
      ...(address.city && { addressLocality: address.city }),
      ...(address.state && { addressRegion: address.state }),
      ...(address.pin && { postalCode: address.pin }),
      addressCountry: 'IN',
    },
    ...(Number.isFinite(latitude) && Number.isFinite(longitude) && {
      geo: { '@type': 'GeoCoordinates', latitude, longitude },
    }),
    openingHoursSpecification: [{
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: DEALER_HOURS.days,
      opens: DEALER_HOURS.opens,
      closes: DEALER_HOURS.closes,
    }],
  };
}

// the shared fields of the AboutPage and ContactPage nodes
function webPage(type) {
  const description = getMetadata('description');
  return {
    '@type': type,
    '@id': `${pageUrl()}#webpage`,
    name: headline(),
    url: pageUrl(),
    ...(description && { description }),
  };
}

/**
 * The Article Info block's published and updated dates (its authored dates, else the page's),
 * read from the exact dates it keeps, else from the dates it shows.
 * @returns {{published?: number, modified?: number}}
 */
function articleInfoDates() {
  const block = document.querySelector('main .article-info');
  if (!block) return {};
  const read = (key, selector) => parseDate(block.dataset[key] || '')
        || parseDate(block.querySelector(`${selector} time`)?.dateTime || '');
  return {
    published: read('published', '.article-info-published'),
    modified: read('updated', '.article-info-updated'),
  };
}

function article(type, logo) {
  const info = articleInfoDates();
  const published = info.published
        || ['published-time', 'article-date', 'publication-date', 'publishdate', 'date']
          .map((name) => parseDate(getMetadata(name))).find(Boolean);
  const modified = info.modified || parseDate(getMetadata('modified-time')) || published;
  const author = text(document.querySelector('.article-info-author')).replace(/^By\s+/i, '')
        || getMetadata('author');
  const image = getMetadata('og:image');
  const description = getMetadata('description');
  return {
    '@type': type,
    headline: headline(),
    ...(image && { image: absolute(image) }),
    ...(description && { description }),
    ...(author && { author: { '@type': 'Person', name: author } }),
    publisher: {
      '@type': 'Organization',
      '@id': orgId,
      name: site.brand,
      ...(logo && { logo: { '@type': 'ImageObject', url: logo } }),
    },
    ...(published && { datePublished: iso(published) }),
    ...(modified && { dateModified: iso(modified) }),
    mainEntityOfPage: pageUrl(),
  };
}

/**
 * Describes the YouTube/Vimeo address an Embed block was authored with (the block records it
 * in data-embed-url, since it replaces its authored content with the player).
 * @param {URL} url
 * @returns {{embedUrl: string, contentUrl: string, thumbnail?: string}|null}
 */
function videoSource(url) {
  const host = url.hostname;
  const parts = url.pathname.split('/').filter(Boolean);
  if (/(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be)$/.test(host)) {
    let id = url.searchParams.get('v');
    if (host.endsWith('youtu.be')) [id] = parts;
    else if (['embed', 'shorts', 'live', 'v'].includes(parts[0])) [, id] = parts;
    if (!id) return null;
    return {
      embedUrl: `https://www.youtube.com/embed/${id}`,
      contentUrl: `https://www.youtube.com/watch?v=${id}`,
      thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    };
  }
  if (/(^|\.)vimeo\.com$/.test(host)) {
    const id = parts.find((part) => /^\d+$/.test(part));
    if (!id) return null;
    return {
      embedUrl: `https://player.vimeo.com/video/${id}`,
      contentUrl: `https://vimeo.com/${id}`,
    };
  }
  return null;
}

function videoObjects() {
  return [...document.querySelectorAll('main .embed[data-embed-url]')].map((block) => {
    let url;
    try {
      url = new URL(block.dataset.embedUrl);
    } catch {
      return null;
    }
    const source = videoSource(url);
    const thumbnailUrl = block.dataset.embedThumb || source?.thumbnail;
    const uploadDate = iso(parseDate(getMetadata('modified-time'))
            || parseDate(getMetadata('published-time')) || parseDate(document.lastModified));
    // name, thumbnail and upload date are required for a video rich result: no guessing
    if (!source || !thumbnailUrl || !uploadDate) return null;
    const name = block.dataset.embedTitle || text(block.querySelector('iframe')) || headline();
    return {
      '@type': 'VideoObject',
      name,
      description: getMetadata('description') || name,
      thumbnailUrl,
      uploadDate,
      contentUrl: source.contentUrl,
      embedUrl: source.embedUrl,
    };
  }).filter(Boolean);
}

/**
 * Builds the page's schema nodes.
 * @returns {Promise<object[]>}
 */
async function buildGraph() {
  const path = currentPath();
  const graph = [];
  const add = (...nodes) => nodes.flat().filter(Boolean).forEach((node) => graph.push(node));

  await readSite();
  const { node: org, logo } = await organization({ withContact: path === site.contact });
  const dealerPage = onDealerSite() || path === site.dealers
    || path.startsWith(`${site.dealers}/`);
  const articleType = contentTypeFromPath(`${path}/`) && !LISTING_PATHS.includes(path)
    ? { blog: 'BlogPosting', news: 'NewsArticle' }[contentTypeFromPath(`${path}/`)]
    : null;

  if (path === HOME_PATH) {
    add(org);
  } else if (path === site.about) {
    add(org, {
      '@type': 'AboutPage',
      name: `About ${site.brand}`,
      url: pageUrl(),
      mainEntity: { '@type': 'Organization', '@id': orgId },
    });
  } else if (path === site.contact) {
    add(org, {
      ...webPage('ContactPage'),
      name: `Contact ${site.brand}`,
      mainEntity: {
        '@type': 'Organization',
        '@id': orgId,
        ...(org.contactPoint && { contactPoint: org.contactPoint }),
      },
    });
  } else if (site.product.includes(path)) {
    const product = productCar();
    add(org, product, breadcrumbList() || pageBreadcrumb(product.name));
  } else if (dealerPage && document.querySelector('main .hero.dealer')) {
    add(await automotiveBusiness());
  } else if (articleType) {
    add(article(articleType, logo));
  }
  if (LISTING_PATHS.includes(path)) add(itemList());
  if (path !== HOME_PATH && !site.product.includes(path)) add(breadcrumbList());
  add(faqPage());
  add(videoObjects());
  return graph;
}

async function render() {
  const graph = await buildGraph();
  document.getElementById(SCRIPT_ID)?.remove();
  if (!graph.length) return;
  const script = document.createElement('script');
  script.type = 'application/ld+json';
  script.id = SCRIPT_ID;
  script.textContent = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph });
  document.head.append(script);
}

/**
 * Adds the page's JSON-LD to the head. Waits (briefly) for the header and footer it reads
 * from. On listing pages, the list is refreshed as more cards load in.
 */
export default async function initSchema() {
  if (inEditor() || window.isErrorPage) return;
  await Promise.all([
    whenPresent('header img'),
    whenPresent('footer a[href]'),
    whenLoaded(`${FAQ_SECTIONS} .accordion, main .spec-table, main .hero, main .register-form`),
  ]);
  await render();

  if (!LISTING_PATHS.includes(currentPath())) return;
  const cards = document.querySelector('main .content-listing .cards');
  if (!cards) return;
  let timer;
  new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(render, 500);
  }).observe(cards, { childList: true });
}
