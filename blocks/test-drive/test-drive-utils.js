/* Test Drive helpers: DOM building, labels, validation, dates and the car drawing. */

import { fetchPlaceholders } from '../../scripts/utils/common.js';

/* ------------------------------------------------------------------ DOM */

/**
 * Builds an element. attrs: class, text, dataset, on{Event}, boolean props (hidden, disabled,
 * checked, required), anything else as an attribute. Children: nodes, strings, falsy (skipped).
 * Text always goes in as text (no innerHTML).
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  Object.entries(attrs || {}).forEach(([k, v]) => {
    if (v === undefined || v === null || v === false) return;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (['hidden', 'disabled', 'checked', 'required', 'open', 'selected'].includes(k)) el[k] = !!v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  });
  children.flat().forEach((c) => {
    if (c === undefined || c === null || c === false) return;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  });
  return el;
}

let uidSeq = 0;
export const uid = (name) => {
  uidSeq += 1;
  return `td-${name}-${uidSeq}`;
};

/**
 * A skeleton while something loads: the shapes of what's coming, in its own layout classes so
 * nothing moves when it arrives. Screen readers hear `text` (role status); the shapes are hidden.
 * @param {string} cls the layout classes of what it stands for
 * @param {string} text e.g. "Finding showrooms near you…"
 * @param {...Node} shapes made with bone()
 */
export const skeleton = (cls, text, ...shapes) => h(
  'div',
  { class: `td-skel-group ${cls}`, role: 'status' },
  h('span', { class: 'td-sr', text }),
  ...shapes,
);

/**
 * One shape (a shimmering rounded block), sized by its kind: line, label, field, tabs, day,
 * slot or dot; `extra` classes set a width (td-skel-w55) or where it shows (td-skel-phone).
 */
export const bone = (kind, extra = '') => h('span', { class: `td-skel td-skel-${kind} ${extra}`.trim(), 'aria-hidden': 'true' });

/**
 * Brings a field that has just appeared (or needs fixing) to the middle of the screen, clear of
 * the floating header and the pinned Go back | Continue bar, then focuses it, so nobody has to
 * scroll to find it (as the pre-reserve form's focusField). The whole field moves into view: its
 * label, the OTP boxes and resend line, a card's panel.
 * @param {HTMLElement} el what gets focus
 * @param {HTMLElement} [area] what should be in view (default: the field around `el`)
 */
export function focusInto(el, area) {
  if (!el) return;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const box = area || el.closest('.reserve-flow-field, .reserve-flow-consent, .reserve-flow-otp, .reserve-flow-tabs, .td-group') || el;
  box.scrollIntoView({ behavior: calm ? 'instant' : 'smooth', block: 'center' });
  el.focus({ preventScroll: true });
}

/* ------------------------------------------------------------------ labels */

/**
 * Loads the testDrive* placeholders; t('Key', 'English fallback', { name }) fills {name}.
 * @returns {Promise<(key: string, fallback: string, vars?: object) => string>}
 */
export async function loadLabels() {
  const ph = await fetchPlaceholders();
  return (key, fallback, vars = {}) => {
    const raw = ph[`testDrive${key}`] || fallback;
    return raw.replace(/\{(\w+)\}/g, (m, v) => (vars[v] !== undefined ? String(vars[v]) : m));
  };
}

/* ------------------------------------------------------------------ validation */

/**
 * A mobile number as typed or pasted, as the pre-reserve form's (reserve-flow.js cleanMobile):
 * digits only, a pasted +91 / 91 dropped, at most 10.
 */
export function cleanPhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.length > 10 && d.startsWith('91')) d = d.slice(2);
  return d.slice(0, 10);
}

/** '' when valid (10 digits starting 6, 7, 8 or 9, as the pre-reserve form), else 'invalid'. */
export const phoneProblem = (d) => (/^[6-9]\d{9}$/.test(d) ? '' : 'invalid');

export const formatPhone = (d) => (d.length === 10 ? `${d.slice(0, 5)} ${d.slice(5)}` : d);

/* names as the pre-reserve form's (reserve-flow.js NAME_RE, NAME_MAX, cleanName, nameError) */
const NAME_RE = /^\p{L}[\p{L}\p{M}]*(?: \p{L}[\p{L}\p{M}]*)?$/u;
export const NAME_MAX = 50;

/** A name as typed or pasted: letters and their marks, one space between two words, no more. */
export const cleanName = (value) => {
  const name = String(value || '')
    .replace(/[^\p{L}\p{M} ]/gu, '')
    .replace(/(^| )\p{M}+/gu, '$1')
    .replace(/ {2,}/g, ' ')
    .replace(/^ /, '');
  const space = name.indexOf(' ');
  return space < 0 ? name : `${name.slice(0, space + 1)}${name.slice(space + 1).replace(/ /g, '')}`;
};

/** '' when valid, else an error key: required, chars, long, short (under 2 letters). */
export function nameProblem(v) {
  const s = String(v || '').trim();
  if (!s) return 'required';
  if (!NAME_RE.test(s)) return 'chars';
  if (s.length > NAME_MAX) return 'long';
  // the space doesn't count
  if (s.replace(/ /g, '').length < 2) return 'short';
  return '';
}

// as the pre-reserve form's (reserve-flow.js EMAIL_RE): a local part (no leading or doubled
// dots), @, then domain labels and a letters-only ending of 2 or more (test@test.123 is refused)
const EMAIL_RE = /^(?!\.)(?!.*\.\.)([A-Z0-9_'+.-]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9-]*\.)+[A-Z]{2,}$/i;
/** '' when valid, else 'invalid' (empty too: the form has one message for both). */
export const emailProblem = (v) => (EMAIL_RE.test(String(v || '').trim()) ? '' : 'invalid');

/*
 * addresses (the pre-reserve and register forms have none): cleaned and checked as their name
 * fields are, with the characters an Indian address uses
 */
/**
 * An address line as typed or pasted: letters, digits, spaces and , . / - # ' ( ) &; one space
 * at a time, none first.
 */
export const cleanAddress = (v) => String(v || '')
  .replace(/[^\p{L}\p{M}\d ,./#'()&-]/gu, '')
  .replace(/ {2,}/g, ' ')
  .replace(/^ /, '');
/**
 * '' when valid, else required or short (under `min` letters and digits: spaces and signs
 * don't count).
 */
export function addressProblem(v, min) {
  const s = String(v || '').trim();
  if (!s) return 'required';
  if (s.replace(/[^\p{L}\d]/gu, '').length < min) return 'short';
  return '';
}

/* pincodes as the site's register form's (register-form.js PINCODE_RE and its input filter) */
const PINCODE_RE = /^[1-9]\d{5}$/;
/** A pincode as typed or pasted: digits only, no leading 0, at most 6 ("560 001" → "560001"). */
export const cleanPincode = (v) => String(v || '').replace(/\D/g, '').replace(/^0+/, '').slice(0, 6);
/** '' when valid (6 digits, not starting with 0), else 'invalid'. */
export const pincodeProblem = (v) => (PINCODE_RE.test(String(v || '').trim()) ? '' : 'invalid');

/* ------------------------------------------------------------------ dates */

const pad = (n) => String(n).padStart(2, '0');
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const slotDate = (date, time) => new Date(`${date}T${time}:00`);
export const TWO_HOURS = 2 * 60 * 60 * 1000;
/** At least two hours away (the client-side check; the server decides). */
export const bookable = (date, time) => slotDate(date, time) - Date.now() >= TWO_HOURS;

export function time12(time) {
  const [hh, mm] = time.split(':').map(Number);
  const suffix = hh >= 12 ? 'PM' : 'AM';
  return `${((hh + 11) % 12) + 1}:${pad(mm)} ${suffix}`;
}

const dayFmt = new Intl.DateTimeFormat('en-IN', { weekday: 'short' });
const monthFmt = new Intl.DateTimeFormat('en-IN', { month: 'short' });
export const dayParts = (date) => {
  const d = new Date(`${date}T00:00:00`);
  return { weekday: dayFmt.format(d), day: d.getDate(), month: monthFmt.format(d) };
};

/** "Tue 8 Dec, 10:00 AM" */
/**
 * A home test drive's address on one line, from the parts there are: flat, street and area, then
 * (unless short) the landmark, and the city with the pincode. "Flat 12B, DN Road, Fort, Mumbai
 * 400001"; short: "Flat 12B, DN Road, Fort".
 */
export function addressLine(a = {}, { city = '', pincode = '', short = false } = {}) {
  const place = [a.city || city, a.pincode || pincode].filter(Boolean).join(' ');
  return [a.line1, a.line2, short ? '' : a.landmark, short ? '' : place]
    .map((x) => String(x || '').trim()).filter(Boolean).join(', ');
}

export function formatWhen(date, time) {
  const { weekday, day, month } = dayParts(date);
  return time ? `${weekday} ${day} ${month}, ${time12(time)}` : `${weekday} ${day} ${month}`;
}

export const today = () => isoDate(new Date());
