/*
 * Mobile number + one-time code, in the pre-reserve form's markup (reserve-flow.css): the
 * "+91" box and the field, then "Enter your OTP" with six boxes opening under it. Used on Verify
 * and again on Confirm when the session has expired. The token is handed to onVerified and
 * never kept here, in the DOM or in storage. Codes come from the live jsw-otp service
 * (test-drive-api.js), the same as the register and reserve forms.
 */

import { captchaLoader, captchaRequired } from '../../scripts/utils/web-api.js';
import { reveal, shake, reduced } from '../reserve-flow/reserve-motion.js';
import api, { isMockOtp } from './test-drive-api.js';
import {
  h, uid, focusInto, cleanPhone, phoneProblem, formatPhone,
} from './test-drive-utils.js';

const LENGTH = 6;
const minutes = (seconds) => Math.max(1, Math.ceil((Number(seconds) || 60) / 60));

let captcha = null;
const loadCaptcha = () => {
  if (isMockOtp() || !captchaRequired()) return null;
  captcha = captcha || captchaLoader();
  captcha.load().catch(() => {});
  return captcha;
};

/**
 * @param {object} o
 * @param {Function} o.t labels
 * @param {Function} o.announce live region
 * @param {Function} o.track analytics
 * @param {string} [o.phone] prefill
 * @param {(token: string, phone: string) => void} o.onVerified
 * @param {(state: string) => void} [o.onState] 'phone' | 'code' | 'done'
 * @param {boolean} [o.readonlyPhone] the number can't be changed (Confirm's re-verify)
 * @param {() => void} [o.onChangeNumber] the verified number is being changed
 * @param {Node[]} [o.extra] shown under the number, in its form (the consents), and locked with it
 * @param {() => boolean} [o.canSend] checked before a code is sent (the consents are ticked)
 */
export default function createOtp({
  t, announce, track, phone = '', onVerified, onState = () => {}, readonlyPhone = false,
  onChangeNumber = () => {}, extra = [], canSend = () => true,
}) {
  const ids = { phone: uid('phone'), phoneErr: uid('phone-err'), status: uid('otp-status') };
  let mode = 'phone';
  let busy = false;
  let timer = 0;
  let locked = false;
  let noMoreResends = false;

  /* the number */
  const input = h('input', {
    id: ids.phone,
    type: 'tel',
    inputmode: 'numeric',
    autocomplete: 'tel-national',
    // no maxlength (as the pre-reserve form): a pasted "+91 98765 43210" is cut to its 10 digits
    placeholder: t('MobilePlaceholder', 'Mobile Number*'),
    value: cleanPhone(phone),
    'aria-describedby': ids.phoneErr,
    readonly: readonlyPhone || undefined,
  });
  const phoneErr = h('p', { id: ids.phoneErr, class: 'reserve-flow-error' });
  const phoneField = h(
    'div',
    { class: 'reserve-flow-field reserve-flow-field-mobile' },
    h('label', { for: ids.phone, class: 'td-sr', text: t('MobileLabel', 'Mobile number') }),
    input,
    phoneErr,
  );
  const fields = h(
    'div',
    { class: 'reserve-flow-form td-otp-form' },
    h(
      'div',
      { class: 'reserve-flow-fields' },
      h('div', { class: 'reserve-flow-row reserve-flow-row-phone' }, h('span', { class: 'reserve-flow-code', 'aria-hidden': 'true', text: '+91' }), phoneField),
    ),
    ...extra,
  );
  const digits = () => cleanPhone(input.value);

  /* the code */
  const boxes = Array.from({ length: LENGTH }, (_, i) => h('input', {
    class: 'reserve-flow-otp-box',
    type: 'text',
    inputmode: 'numeric',
    maxlength: '1',
    pattern: '[0-9]*',
    placeholder: '-',
    autocomplete: i === 0 ? 'one-time-code' : 'off',
    'aria-label': t('OtpDigit', 'Digit {n} of {total}', { n: i + 1, total: LENGTH }),
    'aria-describedby': ids.status,
  }));
  const numberBtn = h('button', {
    type: 'button',
    class: 'reserve-flow-otp-number',
    'aria-label': t('ChangeNumber', 'Change mobile number'),
  });
  const status = h('p', { id: ids.status, class: 'reserve-flow-otp-status' });
  const countdown = h('span', { class: 'td-resend-timer' });
  const resendBtn = h('button', {
    type: 'button', class: 'reserve-flow-link', text: t('Resend', 'Resend OTP'), hidden: true,
  });
  const resendRow = h('p', { class: 'reserve-flow-resend' }, countdown, resendBtn);
  const codeArea = h(
    'div',
    { class: 'reserve-flow-otp', hidden: true },
    h(
      'div',
      { class: 'reserve-flow-head' },
      h('h3', { text: t('OtpTitle', 'Enter your OTP') }),
      h('p', { class: 'reserve-flow-intro' }, `${t('OtpSentOn', 'Enter the 6 digit code sent on')} `, numberBtn),
    ),
    h(
      'div',
      { class: 'reserve-flow-otp-group' },
      h('div', { class: 'reserve-flow-otp-boxes', role: 'group', 'aria-label': t('OtpLegend', 'One-time password') }, boxes),
      status,
    ),
    resendRow,
  );

  const retry = h('div', { class: 'td-retry', hidden: true });
  const el = h('div', { class: 'td-verify' }, fields, codeArea, retry);

  const setState = (next) => {
    mode = next;
    codeArea.dataset.state = next === 'done' ? 'verified' : '';
    onState(next);
  };
  const phoneError = (msg) => {
    phoneErr.textContent = msg || '';
    phoneField.classList.toggle('has-error', !!msg);
    input.setAttribute('aria-invalid', msg ? 'true' : 'false');
    if (msg) {
      shake(phoneField);
      announce(msg);
    }
  };
  const codeError = (msg) => {
    status.textContent = msg || '';
    codeArea.dataset.state = msg ? 'error' : '';
    boxes.forEach((b) => {
      b.classList.toggle('is-error', !!msg);
      b.setAttribute('aria-invalid', msg ? 'true' : 'false');
    });
    if (msg) announce(msg);
  };
  // the pre-reserve form's message
  const phoneMessage = (problem) => (problem
    ? t('PhoneInvalid', 'Enter a valid 10-digit mobile number starting with 6, 7, 8 or 9')
    : '');
  const validatePhone = () => {
    const msg = phoneMessage(phoneProblem(digits()));
    phoneError(msg);
    return !msg;
  };
  const code = () => boxes.map((b) => b.value).join('');
  const clearBoxes = () => boxes.forEach((b) => { b.value = ''; b.classList.remove('is-verified'); });
  const setBoxesDisabled = (on) => boxes.forEach((b) => { b.disabled = on; });
  // while a code is out the number and the consents hold, as the pre-reserve form's
  const lockFields = (on) => {
    fields.classList.toggle('is-locked', on);
    fields.querySelectorAll('input[type="checkbox"]').forEach((box) => { box.disabled = on; });
  };

  const stop = () => {
    clearInterval(timer);
    timer = 0;
  };
  const canResend = () => {
    stop();
    countdown.textContent = noMoreResends ? '' : t('NoCode', "Didn't get the code?");
    resendBtn.hidden = noMoreResends;
    resendBtn.disabled = false;
  };
  const startTimer = (seconds) => {
    stop();
    let left = seconds;
    resendBtn.hidden = true;
    const tick = () => {
      countdown.textContent = t('ResendIn', 'Resend OTP in {time}', { time: `0:${String(left).padStart(2, '0')}` });
      if (left <= 0) {
        canResend();
        announce(t('ResendReady', 'You can ask for a new code now.'));
      }
      left -= 1;
    };
    tick();
    announce(t('ResendAnnounce', 'You can ask for a new code in {n} seconds.', { n: seconds }));
    timer = setInterval(tick, 1000);
  };

  const showRetry = (msg, again) => {
    retry.replaceChildren(
      h('p', { class: 'td-error', text: msg }),
      h('button', {
        type: 'button',
        class: 'reserve-flow-btn is-outline',
        text: t('TryAgain', 'Try again'),
        onClick: () => { retry.hidden = true; again(); },
      }),
    );
    retry.hidden = false;
    announce(msg);
  };
  const networkMsg = () => t('Network', "We couldn't reach our service. Check your connection; nothing you entered is lost.");

  const setBusy = (on, btn) => {
    busy = on;
    el.setAttribute('aria-busy', on ? 'true' : 'false');
    if (btn) btn.classList.toggle('is-busy', on);
  };

  async function send(isResend = false) {
    if (busy) return;
    const phoneOk = validatePhone();
    // a resend doesn't ask for the consents again (they're locked while the code is out)
    const consentOk = isResend || canSend();
    if (!phoneOk) {
      focusInto(input);
      return;
    }
    if (!consentOk) return;
    setBusy(true, isResend ? resendBtn : null);
    retry.hidden = true;
    let captchaToken;
    const loader = loadCaptcha();
    if (loader) {
      try {
        captchaToken = await loader.token();
      } catch {
        setBusy(false);
        phoneError(t('Captcha', "We couldn't confirm you're not a robot. Try again."));
        track('td_otp_failed', { code: 'CAPTCHA_FAILED' });
        return;
      }
    }
    track('td_otp_requested', { resend: isResend });
    const res = await api('otp-send', { phone: digits(), ...(captchaToken ? { captchaToken } : {}) });
    setBusy(false);
    if (!res.ok) {
      track('td_otp_failed', { code: res.code });
      const show = mode === 'code' ? codeError : phoneError;
      const wait = minutes(res.data?.retryAfter);
      if (res.code === 'NETWORK') { showRetry(networkMsg(), () => send(isResend)); return; }
      if (res.code === 'LOCKED') { show(t('Locked', 'Too many attempts. Try again in {n} minutes.', { n: wait })); return; }
      if (res.code === 'RATE_LIMITED') {
        noMoreResends = true;
        resendBtn.hidden = true;
        show(t('NoMoreCodes', "You've had 3 codes in the last hour. Try again in {n} minutes.", { n: wait }));
        return;
      }
      if (res.code === 'RESEND_TOO_SOON') { show(t('TooSoon', 'Please wait a moment before asking for another code.')); return; }
      if (res.code === 'INVALID_PHONE') { phoneError(phoneMessage('invalid')); return; }
      if (res.code === 'CAPTCHA_FAILED') { show(t('Captcha', "We couldn't confirm you're not a robot. Try again.")); return; }
      show(t('SendFailed', "We couldn't send a code. Try again in a moment."));
      return;
    }
    locked = false;
    setBoxesDisabled(false);
    codeError('');
    clearBoxes();
    numberBtn.textContent = res.data?.maskedPhone || `+91 ${formatPhone(digits())}`;
    // the name carries the number shown (WCAG 2.5.3), then what a tap does
    numberBtn.setAttribute('aria-label', `${numberBtn.textContent}, ${t('ChangeNumberLower', 'change mobile number')}`);
    const first = codeArea.hidden;
    codeArea.hidden = false;
    input.readOnly = true;
    lockFields(true);
    if (first) reveal([codeArea]);
    setState('code');
    startTimer(res.data?.resendAfter || 30);
    if (res.data?.sendsLeft === 0) noMoreResends = true;
    announce(t('CodeSentAnnounce', 'We sent a 6-digit code to your mobile.'));
    // the boxes and the resend line come into view, the first box focused
    focusInto(boxes[0], codeArea);
  }

  async function verify() {
    if (busy || locked) return;
    if (code().length !== LENGTH) {
      codeError(t('CodeIncomplete', 'Enter all 6 digits of the code.'));
      boxes[code().length]?.focus();
      return;
    }
    setBusy(true);
    retry.hidden = true;
    // as the pre-reserve form: the boxes hold while the code is checked
    codeArea.dataset.state = 'verifying';
    status.textContent = t('Verifying', 'Verifying your code...');
    boxes.forEach((b) => { b.readOnly = true; });
    const res = await api('otp-verify', { phone: digits(), code: code() });
    setBusy(false);
    boxes.forEach((b) => { b.readOnly = false; });
    if (!res.ok) status.textContent = '';
    if (!res.ok) {
      track('td_otp_failed', { code: res.code });
      if (res.code === 'NETWORK') { showRetry(networkMsg(), verify); return; }
      if (res.code === 'INVALID_CODE') {
        const n = res.data?.attemptsRemaining ?? res.data?.attemptsLeft;
        let msg = t('WrongCodePlain', "That code isn't right. Check it and try again.");
        if (n === 1) msg = t('WrongCodeOne', "That code isn't right. 1 try left.");
        else if (n > 1) msg = t('WrongCode', "That code isn't right. {n} tries left.", { n });
        codeError(msg);
        shake(codeArea.querySelector('.reserve-flow-otp-boxes'));
        clearBoxes();
        boxes[0].focus();
        return;
      }
      if (res.code === 'CODE_EXPIRED') {
        codeError(t('CodeExpired', 'That code has expired. Ask for a new one.'));
        clearBoxes();
        canResend();
        (resendBtn.hidden ? numberBtn : resendBtn).focus();
        return;
      }
      if (res.code === 'LOCKED') {
        locked = true;
        setBoxesDisabled(true);
        stop();
        countdown.textContent = '';
        resendBtn.hidden = true;
        codeError(t('LockedCode', 'Too many wrong codes. Try again in {n} minutes.', { n: minutes(res.data?.retryAfter) }));
        numberBtn.focus();
        return;
      }
      codeError(t('VerifyFailed', "We couldn't check the code. Try again."));
      return;
    }
    // the pre-reserve form's verified state: the boxes stay, green and read-only, and the status
    // says so; the number above them still changes the number
    stop();
    boxes.forEach((b) => {
      b.classList.remove('is-error');
      b.classList.add('is-verified');
      b.readOnly = true;
      b.setAttribute('aria-invalid', 'false');
    });
    countdown.textContent = '';
    resendBtn.hidden = true;
    status.replaceChildren(h('span', { class: 'reserve-flow-verified', text: t('NumberVerified', 'Number verified') }));
    reveal([status], { y: 6, duration: 0.45 });
    setState('done');
    announce(t('NumberVerified', 'Number verified'));
    onVerified(res.data.token, digits());
  }

  /* events */
  input.addEventListener('focus', loadCaptcha, { once: true });
  input.addEventListener('input', () => {
    // as the pre-reserve form: only digits stay, at most 10 (typed, pasted or autofilled)
    const clean = cleanPhone(input.value);
    if (clean !== input.value) input.value = clean;
    // re-checked as typed only once it shows an error, so the message goes when it's fixed
    if (phoneField.classList.contains('has-error') && !phoneProblem(digits())) phoneError('');
  });
  // on blur only once something was typed: tabbing past an empty field shows nothing
  input.addEventListener('blur', () => {
    if (!input.value.trim() || input.readOnly) return;
    validatePhone();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); send(); }
  });

  const pop = (box) => {
    if (!reduced()) box.animate([{ transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 220, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
  };
  const fillFrom = (start, str) => {
    [...str].slice(0, LENGTH - start).forEach((ch, k) => {
      boxes[start + k].value = ch;
      pop(boxes[start + k]);
    });
    const next = Math.min(start + str.length, LENGTH - 1);
    boxes[next].focus();
    if (code().length === LENGTH) verify();
  };
  boxes.forEach((box, i) => {
    box.addEventListener('input', () => {
      const d = box.value.replace(/\D/g, '');
      if (d.length > 1) { box.value = ''; fillFrom(i, d); return; }
      box.value = d;
      if (!d) return;
      pop(box);
      if (codeArea.dataset.state === 'error') codeError('');
      if (mode === 'done') return;
      if (i < LENGTH - 1) boxes[i + 1].focus();
      else if (code().length === LENGTH) verify();
    });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !box.value && i > 0) { boxes[i - 1].focus(); boxes[i - 1].value = ''; e.preventDefault(); }
      if (e.key === 'ArrowLeft' && i > 0) { boxes[i - 1].focus(); e.preventDefault(); }
      if (e.key === 'ArrowRight' && i < LENGTH - 1) { boxes[i + 1].focus(); e.preventDefault(); }
      if (e.key === 'Enter') { e.preventDefault(); verify(); }
    });
    box.addEventListener('paste', (e) => {
      e.preventDefault();
      const d = ((e.clipboardData || window.clipboardData).getData('text') || '').replace(/\D/g, '');
      fillFrom(d.length >= LENGTH ? 0 : i, d);
    });
    box.addEventListener('focus', () => box.select());
  });
  const changeNumber = () => {
    if (readonlyPhone) return;
    const wasVerified = mode === 'done';
    stop();
    clearBoxes();
    codeArea.hidden = true;
    input.readOnly = false;
    lockFields(false);
    codeError('');
    boxes.forEach((b) => { b.readOnly = false; });
    setState('phone');
    if (wasVerified) onChangeNumber();
    focusInto(input);
  };
  numberBtn.addEventListener('click', changeNumber);
  resendBtn.addEventListener('click', () => send(true));

  return {
    el,
    input,
    /** the step's main button: send the code, or check it */
    primary: () => (mode === 'code' ? verify() : send()),
    get mode() { return mode; },
    get busy() { return busy; },
    digits,
    stop,
    changeNumber,
    reset(next = '') {
      stop();
      clearBoxes();
      boxes.forEach((b) => { b.readOnly = false; });
      status.textContent = '';
      codeArea.hidden = true;
      input.readOnly = readonlyPhone;
      lockFields(false);
      if (next) input.value = cleanPhone(next);
      setState('phone');
    },
  };
}
