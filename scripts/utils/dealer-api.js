// Dealer APIs at /api/v1/web/dealers (CDN-routed; metadata "dealers-api" overrides).

import { getMetadata } from '../aem.js';

const API_PATH = '/api/v1/web/dealers';
const CACHE_PREFIX = 'dealer-locator:';
const CACHE_MS = 30 * 60 * 1000;
const TIMEOUT_MS = 15000;
const MAX_LENGTH = { pincode: 20 };
const DEFAULT_MAX = 100;

/** Collapses spaces and trims; non-strings become ''. */
export const clean = (value) => (typeof value === 'string' || typeof value === 'number'
  ? String(value).replace(/\s+/g, ' ').trim() : '');

/** Case-insensitive matching key. */
export const keyOf = (value) => clean(value).toLowerCase();

/** "lat,lng" when both are valid (and not 0,0), else ''. */
export function toPoint(latitude, longitude) {
  if (latitude === null || longitude === null || latitude === undefined || longitude === undefined) return '';
  const lat = parseFloat(latitude);
  const lng = parseFloat(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return '';
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || (!lat && !lng)) return '';
  return `${lat},${lng}`;
}

/** The address without a trailing city, state or pincode (e.g. "Indore Pin Code - 452001"). */
export function toStreet(address, { city, state, pin }) {
  const esc = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // whole words only, the city before the state ("New Delhi" before "Delhi")
  const tail = (text) => new RegExp(`(?<![\\p{L}\\d])${text}$`, 'iu');
  const tails = [
    pin && tail(`(?:pin\\s*(?:code)?\\s*[-:.]?\\s*)?${esc(pin)}`),
    city && tail(esc(city)),
    state && tail(esc(state)),
  ].filter(Boolean);
  const trim = (text) => {
    const next = tails.reduce((t, re) => t.replace(re, '').replace(/[\s,–-]+$/, '') || t, text);
    return next === text ? text : trim(next);
  };
  return trim(clean(address));
}

/** Google Maps directions to a point, else to an address; '' without either. */
export function directionsTo(point, address) {
  const destination = point || (address && encodeURIComponent(address));
  return destination ? `https://www.google.com/maps/dir/?api=1&destination=${destination}` : '';
}

export class DealerApiError extends Error {
  /**
   * @param {string} message
   * @param {boolean} [notFound] the API found nothing for the search (e.g. "No dealers found"),
   *   rather than failing
   */
  constructor(message, notFound = false) {
    super(message);
    this.notFound = notFound;
  }
}

// the API's answer when a search matches nothing: HTTP 404 and/or status "fail", "No … found"
const NOT_FOUND_RE = /\bno\b.*\bfound\b|\bnot found\b/i;

const base = () => (getMetadata('dealers-api') || API_PATH).trim().replace(/\/+$/, '');

/** Query string of the non-empty params, trimmed to the API's limits. */
function queryOf(params = {}) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([name, raw]) => {
    const value = clean(raw);
    if (value) query.set(name, value.slice(0, MAX_LENGTH[name] || DEFAULT_MAX));
  });
  const text = query.toString();
  return text ? `?${text}` : '';
}

function readCache(url) {
  try {
    const cached = JSON.parse(sessionStorage.getItem(CACHE_PREFIX + url) || 'null');
    return cached && Date.now() - cached.at < CACHE_MS ? cached.data : null;
  } catch {
    return null;
  }
}

function writeCache(url, data) {
  try {
    sessionStorage.setItem(CACHE_PREFIX + url, JSON.stringify({ at: Date.now(), data }));
  } catch {
    // storage unavailable: fetched again next time
  }
}

/** GETs a URL and returns its data; throws on HTTP errors, non-JSON or status other than ok. */
async function getJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
    let json = null;
    try {
      json = await response.json();
    } catch {
      // not JSON
    }
    if (!response.ok || !json || json.status !== 'ok' || !json.data) {
      const message = json?.message || `${url}: ${response.status}`;
      const notFound = json?.status === 'fail' && NOT_FOUND_RE.test(json?.message || '');
      throw new DealerApiError(message, notFound);
    }
    return json.data;
  } catch (error) {
    if (error instanceof DealerApiError) throw error;
    throw new DealerApiError(error.name === 'AbortError' ? `${url}: timed out` : error.message);
  } finally {
    clearTimeout(timer);
  }
}

/** One dealer API call, session-cached unless fresh. */
export async function callDealerApi(endpoint, params = {}, { fresh = false } = {}) {
  const url = `${base()}${endpoint}${queryOf(params)}`;
  const cached = !fresh && readCache(url);
  if (cached) return cached;
  const data = await getJson(url);
  writeCache(url, data);
  return data;
}

/** A dealer by its code: name, street, city, state, pin, point, full address and directions. */
export async function getDealerByCode(code) {
  // GET {base}?dealerCodeSalesUnit={code} → { dealers: [...] }, the exact code's dealer
  const { dealers } = await callDealerApi('', { dealerCodeSalesUnit: code });
  const list = Array.isArray(dealers) ? dealers : [];
  const record = list.find((d) => keyOf(d?.dealerCodeSalesUnit) === keyOf(code)) || list[0];
  if (!record) throw new DealerApiError(`Dealer ${clean(code)} not found`);
  const city = clean(record.city);
  const state = clean(record.state);
  const pin = clean(record.postalCode);
  const street = toStreet(record.address, { city, state, pin });
  const point = toPoint(record.latitude, record.longitude);
  // the API's address as it is; composed only when the API has none
  const full = clean(record.address)
    || [city, [state, pin].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return {
    code: clean(record.dealerCodeSalesUnit) || clean(code),
    name: clean(record.dealerName),
    street,
    city,
    state,
    pin,
    point,
    full,
    directions: directionsTo(point, full),
  };
}

let pageDealer;
/** This page's dealer (page property Dealer Code), fetched once; null if none or on error. */
export function getPageDealer() {
  if (!pageDealer) {
    const code = clean(getMetadata('dealercode'));
    pageDealer = code ? getDealerByCode(code).catch(() => null) : Promise.resolve(null);
  }
  return pageDealer;
}
