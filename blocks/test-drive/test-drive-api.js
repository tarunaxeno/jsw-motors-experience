/*
 * Test Drive API adapter. Every call returns { ok: true, data } or { ok: false, code, message?,
 * data? }; the block switches on `code`, never on `message`.
 *
 * Until the services are switched on, everything runs on the mock below, with any valid mobile
 * number: the OTP takes the golden code 123456, and customers and their bookings are kept in this
 * browser (localStorage), so a number that booked finds its bookings when it comes back.
 * - page metadata `test-drive-otp: live`: otp-send / otp-verify go to the live jsw-otp actions
 *   (as register-form and the reserve flow; jswmotors.com hosts only, no CORS elsewhere);
 * - page metadata `test-drive-api: live`: the booking paths (new contracts, as the mock below
 *   answers them) go to the web API through callApi(resolveApiBase(), path, payload).
 */

import { getMetadata } from '../../scripts/aem.js';
import { callApi, resolveApiBase } from '../../scripts/utils/web-api.js';

const meta = (name) => (getMetadata(name) || '').trim().toLowerCase();
export const isMock = () => meta('test-drive-api') !== 'live';
export const isMockOtp = () => meta('test-drive-otp') !== 'live';
const OTP_PATHS = ['otp-send', 'otp-verify'];

/* ------------------------------------------------------------------ real service */

// the live OTP actions answer with their own success codes; mapped onto the envelope
const SUCCESS = { 'otp-send': 'OTP_SENT', 'otp-verify': 'OTP_VERIFIED' };
// the live service's codes, as the block's
const ALIASES = {
  PHONE_RATE_LIMITED: 'RATE_LIMITED',
  IP_RATE_LIMITED: 'RATE_LIMITED',
  TOO_MANY_ATTEMPTS: 'LOCKED',
  INVALID_OTP: 'INVALID_CODE',
  OTP_EXPIRED: 'CODE_EXPIRED',
};

async function real(path, payload) {
  const res = await callApi(resolveApiBase(), path, payload);
  if (res.ok === true) return { ok: true, data: res.data };
  if (SUCCESS[path] && res.code === SUCCESS[path]) {
    const data = { ...(res.data || {}) };
    if (path === 'otp-verify') data.token = data.token || data.verificationToken;
    return { ok: true, data };
  }
  const code = ALIASES[res.code] || res.code || 'INTERNAL_ERROR';
  return {
    ok: false, code, message: res.message, data: res.data || {},
  };
}

/* ------------------------------------------------------------------ mock */

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
export const MOCK_CODE = '123456';
const EXPIRED_CODE = '000000';
const TIMES = ['10:00', '11:00', '12:00', '14:00', '15:00', '16:00', '17:00', '18:00'];

const pad = (n) => String(n).padStart(2, '0');
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const at = (date, time) => new Date(`${date}T${time}:00`);
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

// clearly made-up dealers: only for the prototype
const DEALERS = {
  560001: {
    city: 'Bengaluru',
    state: 'Karnataka',
    dealers: [
      {
        code: 'DEMO-BLR-1', name: 'Demo Motors MG Road', address: '12 MG Road, Bengaluru 560001', km: 1.8, homeTestDrive: false, phone: '080 4000 0001',
      },
      {
        code: 'DEMO-BLR-2', name: 'Demo Motors Indiranagar', address: '100 Feet Road, Indiranagar, Bengaluru 560038', km: 5.2, homeTestDrive: true, phone: '080 4000 0002',
      },
      {
        code: 'DEMO-BLR-3', name: 'Demo Motors Whitefield', address: 'ITPL Main Road, Whitefield, Bengaluru 560066', km: 14.6, homeTestDrive: true, phone: '080 4000 0003',
      },
    ],
  },
  110001: {
    city: 'New Delhi',
    state: 'Delhi',
    dealers: [{
      code: 'DEMO-DEL-1', name: 'Demo Motors Connaught Place', address: 'Block B, Connaught Place, New Delhi 110001', km: 2.4, homeTestDrive: false, phone: '011 4000 0001',
    }],
  },
  682001: { city: 'Kochi', state: 'Kerala', dealers: [] },
  400001: {
    city: 'Mumbai',
    state: 'Maharashtra',
    dealers: [
      {
        code: 'DEMO-MUM-1', name: 'Demo Motors Fort', address: 'DN Road, Fort, Mumbai 400001', km: 1.1, homeTestDrive: true, phone: '022 4000 0001',
      },
      {
        code: 'DEMO-MUM-2', name: 'Demo Motors Worli', address: 'Annie Besant Road, Worli, Mumbai 400018', km: 9.7, homeTestDrive: true, phone: '022 4000 0002',
      },
    ],
  },
};
const UNKNOWN_PINS = new Set(['999999']);
const ALL_DEALERS = Object.values(DEALERS).flatMap((p) => p.dealers);
export const dealerByCode = (code) => ALL_DEALERS.find((d) => d.code === code);

// any other valid pincode gets two demo showrooms, so a demo never dead-ends
function dealersFor(pincode) {
  if (DEALERS[pincode]) return DEALERS[pincode];
  return {
    city: 'Demo City',
    state: 'Demo State',
    dealers: [
      {
        code: `DEMO-${pincode}-1`, name: 'Demo Motors Central', address: `Main Road, Demo City ${pincode}`, km: 3.2, homeTestDrive: true, phone: '1800 000 0001',
      },
      {
        code: `DEMO-${pincode}-2`, name: 'Demo Motors Ring Road', address: `Ring Road, Demo City ${pincode}`, km: 8.9, homeTestDrive: false, phone: '1800 000 0002',
      },
    ],
  };
}

const state = {
  failNext: false,
  tokenTtl: 15 * MIN,
  tokens: new Map(), // token -> { phone, expires }
  otp: new Map(), // phone -> { code, expires, tries, sends: [time] }
  locks: new Map(), // phone -> until
  customers: null,
  seq: 4100,
  dealers: new Map(), // code -> dealer, for every dealer a lookup has returned
};

// the demo customers and their bookings (and the booking number), kept in this browser
const DB_KEY = 'td-demo-db';
function save() {
  try {
    const db = { customers: state.customers, seq: state.seq };
    window.localStorage.setItem(DB_KEY, JSON.stringify(db));
  } catch { /* private mode: this visit only */ }
}
function load() {
  try {
    const db = JSON.parse(window.localStorage.getItem(DB_KEY) || 'null');
    if (db && db.customers && typeof db.customers === 'object') {
      state.customers = db.customers;
      state.seq = Number(db.seq) || state.seq;
      return true;
    }
  } catch { /* unreadable: start again */ }
  return false;
}

const daysFromNow = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return isoDate(d);
};

// the next open hour slot at least `ahead` ms away, for the "starting soon" booking
function soonSlot(ahead) {
  const d = new Date(Date.now() + ahead);
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return { date: isoDate(d), time: hhmm(d) };
}

function booking(fields) {
  state.seq += 1;
  return {
    id: `TD-${state.seq}`, mode: 'showroom', status: 'upcoming', reschedules: 0, ...fields,
  };
}

function seedCustomers() {
  const soon = soonSlot(30 * MIN);
  state.customers = {
    9123456789: {
      firstName: 'Priya', lastName: 'Nair', email: 'priya.nair@example.com', pincode: '560001', bookings: [],
    },
    9988776655: {
      firstName: 'Arjun',
      lastName: 'Rao',
      email: 'arjun.rao@example.com',
      pincode: '560001',
      bookings: [
        booking({
          model: 'JSW COMBAT PHEV JX7', colour: 'Nubra Grey', dealerCode: 'DEMO-BLR-2', date: soon.date, time: soon.time,
        }),
        booking({
          model: 'JSW COMBAT PHEV JX5', colour: 'Tawang White', dealerCode: 'DEMO-BLR-2', mode: 'home', date: daysFromNow(3), time: '11:00', address: { line1: 'Flat 4B, Lakeview', line2: 'HAL 2nd Stage, Indiranagar', landmark: 'Near the metro' },
        }),
        booking({
          model: 'JSW COMBAT PHEV JX7', colour: 'Nilgiri Green', dealerCode: 'DEMO-BLR-1', date: daysFromNow(-6), time: '15:00', status: 'cancelled',
        }),
        booking({
          model: 'JSW COMBAT PHEV JX7', colour: 'Kinnaur Silver', dealerCode: 'DEMO-BLR-3', date: daysFromNow(-20), time: '12:00', status: 'completed',
        }),
      ],
    },
    9000000003: {
      firstName: 'Meera',
      lastName: 'Shah',
      email: 'meera.shah@example.com',
      pincode: '400001',
      bookings: [
        booking({
          model: 'JSW COMBAT PHEV JX7', colour: 'Nubra Grey', dealerCode: 'DEMO-MUM-1', date: daysFromNow(2), time: '10:00', reschedules: 2,
        }),
        booking({
          model: 'JSW COMBAT PHEV JX5', colour: 'Tawang White', dealerCode: 'DEMO-MUM-2', date: daysFromNow(4), time: '16:00',
        }),
        booking({
          model: 'JSW COMBAT PHEV JX7', colour: 'Nilgiri Green', dealerCode: 'DEMO-MUM-1', mode: 'home', date: daysFromNow(6), time: '12:00', address: { line1: '22 Sea View', line2: 'Marine Drive, Churchgate' },
        }),
      ],
    },
  };
}

const customers = () => {
  if (!state.customers && !load()) {
    seedCustomers();
    save();
  }
  return state.customers;
};

const upcoming = (c) => c.bookings.filter((b) => b.status === 'upcoming' && at(b.date, b.time) > new Date());
const ok = (data = {}) => ({ ok: true, data });
// a booking as the API returns it: with its dealer's name, phone and home test drive offer
const withDealer = (b) => {
  const d = b.dealerInfo || state.dealers.get(b.dealerCode) || dealerByCode(b.dealerCode) || {};
  return {
    ...b,
    dealer: {
      code: b.dealerCode, name: d.name || b.dealerCode, phone: d.phone || '', homeTestDrive: !!d.homeTestDrive,
    },
  };
};
const fail = (code, data = {}) => ({ ok: false, code, data });

function phoneOf(token) {
  const t = state.tokens.get(token);
  if (!t) return { error: fail('TOKEN_INVALID') };
  if (Date.now() > t.expires) return { error: fail('TOKEN_EXPIRED') };
  return { phone: t.phone };
}

// a slot the mock "loses" between listing and booking: 17:00 on the second day it lists
function takenOnBook(date, time) {
  return date === daysFromNow(1) && time === '17:00';
}

function slotStatus(dealerCode, date, time, index) {
  // the third day is fully booked; a few slots elsewhere are full
  if (index === 2) return 'full';
  const seed = [...`${dealerCode}${date}${time}`].reduce((a, ch) => a + ch.charCodeAt(0), 0);
  return seed % 5 === 0 ? 'full' : 'open';
}

const handlers = {
  'otp-send': ({ phone, captchaToken }) => {
    if (captchaToken === 'fail') return fail('CAPTCHA_FAILED');
    if (phone === '7000000001') return fail('LOCKED', { retryAfter: 12 * 60 });
    const lock = state.locks.get(phone);
    if (lock && lock > Date.now()) return fail('LOCKED', { retryAfter: Math.ceil((lock - Date.now()) / 1000) });
    const entry = state.otp.get(phone) || { sends: [] };
    entry.sends = entry.sends.filter((t) => Date.now() - t < HOUR);
    if (entry.sends.length >= 3) {
      return fail('RATE_LIMITED', { retryAfter: Math.ceil((HOUR - (Date.now() - entry.sends[0])) / 1000) });
    }
    entry.sends.push(Date.now());
    Object.assign(entry, { code: MOCK_CODE, expires: Date.now() + 5 * MIN, tries: 0 });
    state.otp.set(phone, entry);
    return ok({ resendAfter: 30, maskedPhone: `+91 ${phone.slice(0, 2)}XXX XX${phone.slice(-3)}`, sendsLeft: 3 - entry.sends.length });
  },

  'otp-verify': ({ phone, code }) => {
    const lock = state.locks.get(phone);
    if (lock && lock > Date.now()) return fail('LOCKED', { retryAfter: Math.ceil((lock - Date.now()) / 1000) });
    const entry = state.otp.get(phone);
    if (!entry || code === EXPIRED_CODE || Date.now() > entry.expires) return fail('CODE_EXPIRED');
    if (code !== entry.code) {
      entry.tries += 1;
      if (entry.tries >= 3) {
        state.locks.set(phone, Date.now() + 15 * MIN);
        return fail('LOCKED', { retryAfter: 15 * 60 });
      }
      return fail('INVALID_CODE', { attemptsRemaining: 3 - entry.tries });
    }
    state.otp.delete(phone);
    const token = `mock.${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    state.tokens.set(token, { phone, expires: Date.now() + state.tokenTtl });
    return ok({ token });
  },

  'customer-lookup': ({ token }) => {
    const { phone, error } = phoneOf(token);
    if (error) return error;
    const all = customers();
    const c = all[phone];
    if (!c) return ok({ exists: false, bookings: [] });
    return ok({
      exists: true,
      firstName: c.firstName,
      lastName: c.lastName,
      email: c.email,
      pincode: c.pincode,
      bookings: c.bookings.map(withDealer),
    });
  },

  'dealers-by-pincode': ({ pincode }) => {
    if (UNKNOWN_PINS.has(pincode) || !/^[1-9]\d{5}$/.test(pincode)) return fail('PIN_UNKNOWN');
    const found = dealersFor(pincode);
    found.dealers.forEach((d) => state.dealers.set(d.code, d));
    return ok({ ...found, dealers: [...found.dealers].sort((a, b) => a.km - b.km) });
  },

  slots: ({
    dealerCode, mode, from, days = 10,
  }) => {
    const start = new Date(`${from}T00:00:00`);
    return ok(Array.from({ length: days }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const date = isoDate(d);
      const closed = mode === 'home' && d.getDay() === 0;
      return {
        date,
        closed,
        slots: closed ? [] : TIMES.map((time) => ({
          time, status: slotStatus(dealerCode, date, time, i),
        })),
      };
    }));
  },

  'booking-create': ({
    token, customer, model, colour, dealerCode, mode, address, date, time,
  }) => {
    const { phone, error } = phoneOf(token);
    if (error) return error;
    const all = customers();
    // a new number becomes a customer with its first booking
    const c = all[phone] || { ...(customer || {}), bookings: [] };
    if (at(date, time) - Date.now() < 2 * HOUR || takenOnBook(date, time)) return fail('SLOT_TAKEN');
    if (upcoming(c).length >= 3) return fail('LIMIT_REACHED');
    const when = at(date, time).getTime();
    if (upcoming(c).some((b) => Math.abs(at(b.date, b.time).getTime() - when) < HOUR)) return fail('CLASH');
    const d = state.dealers.get(dealerCode) || dealerByCode(dealerCode);
    const created = booking({
      model,
      colour,
      dealerCode,
      mode,
      address,
      date,
      time,
      // the dealer as it was booked, so its name and number show on the next visit too
      dealerInfo: d ? {
        name: d.name, phone: d.phone, homeTestDrive: d.homeTestDrive, address: d.address,
      } : undefined,
    });
    c.bookings.unshift(created);
    all[phone] = c;
    save();
    return ok(withDealer(created));
  },

  'booking-reschedule': ({
    token, bookingId, date, time,
  }) => {
    const { phone, error } = phoneOf(token);
    if (error) return error;
    const b = customers()[phone]?.bookings.find((x) => x.id === bookingId);
    if (!b) return fail('NOT_FOUND');
    if (at(b.date, b.time) - Date.now() < 2 * HOUR) return fail('TOO_LATE');
    if (b.reschedules >= 2) return fail('RESCHEDULE_LIMIT');
    if (at(date, time) - Date.now() < 2 * HOUR || takenOnBook(date, time)) return fail('SLOT_TAKEN');
    Object.assign(b, { date, time, reschedules: b.reschedules + 1 });
    save();
    return ok(withDealer(b));
  },

  'booking-cancel': ({ token, bookingId }) => {
    const { phone, error } = phoneOf(token);
    if (error) return error;
    const b = customers()[phone]?.bookings.find((x) => x.id === bookingId);
    if (!b) return fail('NOT_FOUND');
    if (at(b.date, b.time) - Date.now() < 2 * HOUR) return fail('TOO_LATE');
    b.status = 'cancelled';
    save();
    return ok(withDealer(b));
  },

  'callback-request': ({ token }) => {
    const { error } = phoneOf(token);
    return error || ok({});
  },
};

async function mock(path, payload = {}) {
  // a little latency, so busy states show as they would live
  await new Promise((r) => { setTimeout(r, 350 + Math.random() * 350); });
  if (state.failNext) {
    state.failNext = false;
    return fail('NETWORK', { reason: 'failed' });
  }
  const handler = handlers[path];
  return handler ? handler(payload) : fail('INTERNAL_ERROR');
}

/** QA hooks for the browser console (no UI): fail the next call, end the session, expire the
 * code, forget the demo customers. */
export const mockControls = {
  failNextRequest() { state.failNext = true; },
  expireSession() { state.tokens.forEach((t) => { t.expires = 0; }); },
  expireCode() { state.otp.forEach((o) => { o.expires = 0; }); },
  reset() {
    state.tokens.clear();
    state.otp.clear();
    state.locks.clear();
    state.customers = null;
    try { window.localStorage.removeItem(DB_KEY); } catch { /* nothing kept */ }
  },
};

/**
 * Calls a Test Drive API path.
 * @param {string} path
 * @param {object} payload
 * @returns {Promise<{ok: boolean, data?: any, code?: string, message?: string}>}
 */
export default async function api(path, payload) {
  if (OTP_PATHS.includes(path)) {
    if (isMockOtp()) return mock(path, payload);
    const res = await real(path, payload);
    // the mocked booking APIs take the real token (this tab only, in memory)
    if (isMock() && path === 'otp-verify' && res.ok && res.data?.token) {
      const expires = Date.now() + state.tokenTtl;
      state.tokens.set(res.data.token, { phone: payload.phone, expires });
    }
    return res;
  }
  return isMock() ? mock(path, payload) : real(path, payload);
}
