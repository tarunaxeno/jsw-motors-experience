// Shared client for the web APIs (/api/v1/web: otp-send, otp-verify, lead-submit, booking/*):
// API base, JSON calls in the {status, code, message, data} envelope, and the captcha.

import { getMetadata, loadScript } from '../aem.js';

export const API_BASE = '/api/v1/web/';
const SITE_KEYS = { stage: '6LeyxvEtAAAAACXf33K8qUr0S5qT458UbWKjvcBQ', prod: '6Lcgn-wtAAAAANq0RRhn57ZoDktGkrNxB0Gk-a9D' };
const CAPTCHA_PROVIDER = 'recaptcha';

// Explicit list, not a suffix check: dev.jswmotors.com once fell through to prod
const STAGE_HOSTS = [
  'dev.jswmotors.com', 'stage.jswmotors.com',
  // the dealer sites' dev and stage tiers (same code, repoless); dealers.jswmotors.com is prod
  'dev-dealers.jswmotors.com', 'stage-dealers.jswmotors.com',
  'localhost', '127.0.0.1',
];

export const isPreviewHost = (h) => h.endsWith('.aem.page') || h.endsWith('.aem.live');

export function resolveEnv() {
  const h = window.location.hostname;
  return STAGE_HOSTS.includes(h) || isPreviewHost(h) ? 'stage' : 'prod';
}

// No CAPTCHA on *.aem.page / *.aem.live (no reCAPTCHA key can be registered there);
// must match the service's CAPTCHA_EXEMPT_ORIGINS
export const captchaRequired = () => !isPreviewHost(window.location.hostname);

// 'otp-api-base' metadata can point the form at a local stub
export const resolveApiBase = () => (getMetadata('otp-api-base') || API_BASE).replace(/\/+$/, '');

// The reCAPTCHA badge expands on hover, and a tap on touch leaves it open over the
// CTA. Keep it collapsed, toggled by a button over the logo (taps inside Google's
// iframe never reach us); a tap anywhere else collapses it.
function collapsibleBadge(badge) {
  if (badge.querySelector('.grecaptcha-toggle')) return;
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'grecaptcha-toggle';
  toggle.setAttribute('aria-label', 'reCAPTCHA');
  const setOpen = (open) => {
    badge.classList.toggle('is-expanded', open);
    toggle.setAttribute('aria-expanded', String(open));
  };
  setOpen(false);
  toggle.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(!badge.classList.contains('is-expanded'));
  });
  document.addEventListener('click', () => setOpen(false));
  // a touch outside it closes it too (Android sends no click for a tap on an empty area)
  document.addEventListener('pointerdown', (e) => {
    if (!badge.contains(e.target)) setOpen(false);
  }, { passive: true });
  badge.append(toggle);
}

function watchBadge() {
  const found = () => {
    const badge = document.querySelector('.grecaptcha-badge');
    if (badge) collapsibleBadge(badge);
    return !!badge;
  };
  if (found()) return;
  const observer = new MutationObserver(() => { if (found()) observer.disconnect(); });
  observer.observe(document.body, { childList: true, subtree: true });
}

export function captchaLoader() {
  const siteKey = getMetadata('captcha-site-key') || SITE_KEYS[resolveEnv()] || '';
  const provider = (getMetadata('captcha-provider') || CAPTCHA_PROVIDER) === 'recaptcha'
    ? 'recaptcha'
    : 'turnstile';
  let ready = null;
  let host = null;

  function load() {
    if (!ready) {
      ready = siteKey
        ? loadScript(provider === 'recaptcha'
          ? `https://www.google.com/recaptcha/api.js?render=${encodeURIComponent(siteKey)}`
          : 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', { async: '' })
        : Promise.reject(new Error('no captcha site key configured'));
      if (siteKey && provider === 'recaptcha') ready.then(watchBadge, () => {});
    }
    return ready;
  }

  // tokens are single-use, so a fresh one is fetched for every send
  async function token() {
    await load();
    if (provider === 'recaptcha') {
      await new Promise((r) => { window.grecaptcha.ready(r); });
      return window.grecaptcha.execute(siteKey, { action: 'otp_send' });
    }
    if (!host) {
      host = document.createElement('div');
      host.className = 'register-form-captcha';
      host.setAttribute('aria-hidden', 'true');
      document.body.append(host);
    }
    return new Promise((resolve, reject) => {
      window.turnstile.render(host, {
        sitekey: siteKey,
        callback: resolve,
        'error-callback': () => reject(new Error('captcha')),
        'expired-callback': () => reject(new Error('captcha expired')),
        appearance: 'interaction-only',
      });
    });
  }

  return { load, token };
}

const TIMEOUT_MS = 15000;

/**
 * Calls a web API and returns its envelope, always with a code: INTERNAL_ERROR for a body
 * that isn't one, NETWORK for a failed or rejected request (a rejected origin's 403 has no
 * CORS headers) and a timeout, with data.reason 'offline', 'timeout' or 'failed' (for a clearer
 * message; the code stays NETWORK). GET when there is no payload.
 * @param {string} base API base (resolveApiBase())
 * @param {string} path e.g. 'otp-send', 'booking/status'
 * @param {object} [payload] JSON body; a POST
 */
export async function callApi(base, path, payload) {
  if (!base) return { code: 'INTERNAL_ERROR' };
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TIMEOUT_MS);
  try {
    const res = await fetch(`${base}/${path}`, {
      method: payload === undefined ? 'GET' : 'POST',
      headers: payload === undefined
        ? { Accept: 'application/json' }
        : { 'Content-Type': 'application/json' },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      signal: controller.signal,
    });
    const json = await res.json().catch(() => null);
    return json && json.code ? json : { code: 'INTERNAL_ERROR' };
  } catch {
    let reason = 'failed';
    if (navigator.onLine === false) reason = 'offline';
    else if (timedOut) reason = 'timeout';
    return { code: 'NETWORK', data: { reason } };
  } finally {
    clearTimeout(timer);
  }
}
