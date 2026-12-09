/*
 * Booking and PayU handoff for the reserve flow (JSW Booking APIs, /api/v1/web):
 *   1. POST booking/init                  creates the booking (the amount comes from the
 *                                         product master, never from here) and returns the
 *                                         signed PayU fields
 *   2. the browser POSTs those fields to PayU (redirectToPayU)
 *   3. the booking service redirects the buyer to <website><status path>?payment=<pending|
 *      success|failed>&transactionId=JSW… (status path: placeholder reserveStatusPath); the
 *      status page reads the real status:
 *   4. POST booking/status { transactionId: JSW…, verificationToken } (the OTP verification's
 *      token, so only the buyer can read the booking's status)
 * The browser never sees the PayU salt, and the Salesforce lead is created by the service
 * when the booking is created.
 */

import { getMetadata } from '../../scripts/aem.js';
import { callApi, resolveApiBase, resolveEnv } from '../../scripts/utils/web-api.js';
import { fetchPlaceholders } from '../../scripts/utils/common.js';

const PAYU_URLS = { stage: 'https://test.payu.in/_payment', prod: 'https://secure.payu.in/_payment' };
const PAYU_HOSTS = ['secure.payu.in', 'test.payu.in'];
// booking references: JSW + letters and digits (e.g. JSWX1P4Z5N2QJFM)
const TRANSACTION_ID_RE = /^JSW[A-Z0-9]{8,24}$/i;

// the booking service's payment statuses, by what the customer is shown
const SUCCESS = ['successful', 'confirmed', 'cleared', 'success'];
const PENDING = ['pending', 'pending clearance'];
const FAILED = ['failed', 'bounced', 'refunded', 'void', 'failure', 'error'];

export class PaymentError extends Error {
  constructor(message, code = '', data = {}) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

export const isTransactionId = (value) => TRANSACTION_ID_RE.test(String(value || ''));

/** Any payment status (the service's or the ?payment= hint's) as success | pending | failed. */
export function normaliseStatus(status) {
  const s = String(status || '').trim().toLowerCase();
  if (SUCCESS.includes(s)) return 'success';
  if (FAILED.includes(s)) return 'failed';
  if (PENDING.includes(s)) return 'pending';
  // anything unknown is treated as pending: the buyer is told not to pay again
  return 'pending';
}

/**
 * The API base: metadata "reserve-api" when it's an address (https://… or /…), else the web
 * API's (otp-api-base or /api/v1/web).
 */
export const resolveBase = () => {
  const base = (getMetadata('reserve-api') || '').trim().replace(/\/+$/, '');
  return /^(https?:\/\/|\/)/i.test(base) ? base : resolveApiBase();
};

/** The website address the PayU return URLs are built on: it must match the service's. */
export const websiteOrigin = () => (getMetadata('reserve-website') || window.location.origin)
  .trim().replace(/\/+$/, '');

/** The status page's path (placeholder reserveStatusPath, else /reserve/status). */
export async function statusPath() {
  const { reserveStatusPath } = await fetchPlaceholders();
  return `/${String(reserveStatusPath || '/reserve/status').trim().replace(/^\/+|\/+$/g, '')}`;
}

/**
 * The PayU checkout URL: placeholder payuUrl (authored per environment), else the built-in
 * default for this environment. redirectToPayU still refuses any host that is not a PayU
 * checkout host.
 */
async function payuUrl() {
  const { payuUrl: authored } = await fetchPlaceholders();
  return (authored || '').trim() || PAYU_URLS[resolveEnv()];
}

/**
 * Creates the booking.
 * @param {string} base API base
 * @param {object} body booking/init request (productInfo, mobile, verificationToken, …)
 * @returns {Promise<object>} the PayU fields (data of the response)
 */
export async function createBooking(base, body) {
  const res = await callApi(base, 'booking/init', body);
  if (res.code !== 'BOOKING_INITIATED') {
    throw new PaymentError(res.message || 'Booking failed', res.code, res.data);
  }
  const { data } = res;
  if (!data || !data.hash || !data.transactionId || !data.key) {
    throw new PaymentError('Incomplete payment response', 'INCOMPLETE');
  }
  return data;
}

/**
 * The booking's status from the booking service, which checks the token is this booking's.
 * @param {string} base API base
 * @param {string} transactionId
 * @param {string} [verificationToken] the OTP verification's token (otp-verify)
 * @returns {Promise<{status: string, paymentStatus: string, transactionId: string}>}
 */
export async function getBookingStatus(base, transactionId, verificationToken) {
  if (!isTransactionId(transactionId)) throw new PaymentError('Invalid transaction ID', 'INVALID_PAYLOAD');
  const res = await callApi(base, 'booking/status', { transactionId, verificationToken });
  if (res.code !== 'BOOKING_STATUS' || !res.data) {
    throw new PaymentError(res.message || 'Status unavailable', res.code, res.data);
  }
  return { ...res.data, status: normaliseStatus(res.data.paymentStatus) };
}

/**
 * Sends the buyer to PayU by POSTing the booking's signed fields, each exactly as returned
 * (the hash covers every value). Refuses any action URL that is not a PayU checkout host.
 * @param {object} data the booking/init data
 */
export async function redirectToPayU(data) {
  let url;
  try {
    url = new URL(await payuUrl());
  } catch (e) {
    throw new PaymentError('Invalid payment URL');
  }
  if (url.protocol !== 'https:' || !PAYU_HOSTS.includes(url.hostname)) {
    throw new PaymentError('Unexpected payment URL');
  }
  const site = websiteOrigin();
  const path = await statusPath();
  const fields = {
    key: data.key,
    txnid: data.transactionId,
    amount: data.bookingAmount,
    productinfo: data.productinfo,
    firstname: data.firstname,
    lastname: data.lastname,
    email: data.email,
    phone: data.phone,
    surl: data.surl,
    furl: data.furl,
    hash: data.hash,
    enforce_paymethod: data.enforce_paymethod,
    udf3: `${site}${path}?payment=pending`,
    udf4: `${site}${path}?payment=success`,
    udf5: `${site}${path}?payment=failed`,
  };
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = url.href;
  form.hidden = true;
  Object.entries(fields).forEach(([name, value]) => {
    if (value === undefined || value === null) return;
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = String(value);
    form.append(input);
  });
  document.body.append(form);
  form.submit();
}
