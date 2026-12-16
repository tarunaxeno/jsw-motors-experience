/*
 * Test Drive Booking: Verify (OTP first) → Car and place → Date and time → Confirm → Success,
 * plus My bookings for returning customers (test-drive-bookings.js). It wears the pre-reserve
 * form's design: the block also carries the reserve-flow class and loads reserve-flow.css, so
 * the car column, fields, OTP boxes, variant tabs, swatches and buttons are the same ones
 * (test-drive.css adds the parts the reserve flow doesn't have). Browser Back and the visible
 * Back button step back through the flow (history.pushState; no personal data in the URL). The
 * verification token lives in this closure only.
 *
 * Block rows (xwalk, read positionally): single-cell rows: heading + intro (richtext), consent
 * (richtext), thank-you page link, reserve page link, car image; then one row per option
 * (test-drive-option), as the reserve flow's:
 *   type | name | swatch colours | image | code | models | line
 *   type "model": a tab (image optional; line: a hint under the tabs, e.g. the EMI)
 *   type "colour": a swatch (one or two hex values) with its car image; models: the model
 *   names or codes it comes in (comma-separated; empty = every model)
 */

import { createOptimizedPicture, loadCSS } from '../../scripts/aem.js';
import { dataLayerPush } from '../../scripts/utils/datalayer.js';
import { reveal, leave, glitchButtons } from '../reserve-flow/reserve-motion.js';
import api, { isMock, isMockOtp } from './test-drive-api.js';
import createOtp from './test-drive-otp.js';
import createPicker from './test-drive-picker.js';
import dropdown from './test-drive-dropdown.js';
import renderBookings, { isUpcoming } from './test-drive-bookings.js';
import {
  h, uid, skeleton, bone, focusInto, loadLabels, nameProblem, cleanName, NAME_MAX, emailProblem,
  pincodeProblem, cleanPincode, cleanAddress, addressProblem, addressLine, formatWhen,
  formatPhone, cleanPhone, bookable,
} from './test-drive-utils.js';

const FLOW = ['verify', 'car', 'time', 'confirm'];
// home test drive address: the least letters and digits in each required line
const LINE1_MIN = 2;
const LINE2_MIN = 5;
const GREY = '#808080';

/* ------------------------------------------------------------------ authored content */

const cellText = (cell) => (cell?.textContent || '').trim();
const cellLinkHref = (cell) => cell?.querySelector('a')?.getAttribute('href') || cellText(cell);
const list = (cell) => cellText(cell).split(/\s*[,;]\s*/).map((n) => n.toLowerCase()).filter(Boolean);
const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** An option's code as a name: words in capitals become Title Case; others stay as written. */
const nameFromCode = (code) => (/^[A-Z][A-Z ]+[A-Z]$/.test(code) && code.includes(' ')
  ? code.toLowerCase().replace(/\b\p{L}/gu, (c) => c.toUpperCase())
  : code);

function readBlock(block) {
  const fieldRows = [];
  const models = [];
  const colours = [];
  [...block.children].forEach((row) => {
    const cells = [...row.children];
    // authored/imported item rows may start with the component id (md2jcr)
    if (cells.length > 2 && cellText(cells[0]).toLowerCase() === 'test-drive-option') cells.shift();
    if (cells.length < 2) {
      fieldRows.push(cells[0]);
      return;
    }
    // a page rendered without this block's model (its branch not yet the content source's) comes
    // without the Name column: type | swatch | image | code | …, a hex where the name goes. The
    // gap is put back, and the name taken from the code below
    if (cells.length < 7 && /^(#?[0-9a-f]{3,8})?$/i.test(cellText(cells[1]))
      && !HEX.test(`#${cellText(cells[2]).replace(/^#/, '')}`)) {
      cells.splice(1, 0, document.createElement('div'));
    }
    const type = cellText(cells[0]).toLowerCase();
    const img = cells[3]?.querySelector('img');
    const option = {
      // the Name field (optionName); left empty, the code stands in ("NILGIRI GREEN" → "Nilgiri
      // Green", "JX7" as it is), so a tab or colour never goes nameless or shows a hex value
      name: cellText(cells[1]) || nameFromCode(cellText(cells[4])),
      // hex values (the # may be left out) split by spaces, commas, semicolons or slashes
      swatch: cellText(cells[2]).split(/[\s,;/]+/).map((v) => v.replace(/^#?/, '#'))
        .filter((v) => HEX.test(v)),
      img: img ? { src: img.currentSrc || img.src, alt: img.alt || '' } : null,
      code: cellText(cells[4]),
      models: list(cells[5]),
      line: cellText(cells[6]),
    };
    if (!option.name) return;
    if (['model', 'variant'].includes(type)) models.push(option);
    else if (['colour', 'color', 'exterior'].includes(type)) colours.push(option);
  });
  const carImg = fieldRows[4]?.querySelector('img');
  return {
    intro: fieldRows[0]?.firstElementChild || null,
    // the consent's paragraphs, as the pre-reserve form's: 1 the Terms, 2 the privacy consent
    consent: [...(fieldRows[1]?.querySelectorAll('p') || [])].filter((para) => para.textContent.trim()),
    // the data-protection notice under the steps (the reserve flow's "legal")
    legal: fieldRows[5]?.querySelector('p') || fieldRows[5]?.firstElementChild || null,
    thankYou: cellLinkHref(fieldRows[2]),
    reserve: cellLinkHref(fieldRows[3]) || '/combat/prereserve',
    carImg: carImg ? { src: carImg.currentSrc || carImg.src, alt: carImg.alt || '' } : null,
    models,
    colours: colours.length ? colours : [{
      name: 'Standard', swatch: [GREY], img: null, code: 'STD', models: [], line: '',
    }],
  };
}

const store = {
  get(k) { try { return window.sessionStorage.getItem(k) || ''; } catch { return ''; } },
  set(k, v) { try { window.sessionStorage.setItem(k, v); } catch { /* private mode */ } },
  getLocal(k) { try { return window.localStorage.getItem(k) || ''; } catch { return ''; } },
  setLocal(k, v) { try { window.localStorage.setItem(k, v); } catch { /* private mode */ } },
};

/**
 * Radio buttons in the reserve flow's pattern (role="radio" buttons, as its variant tabs and
 * swatches): one tab stop, arrow keys move and pick, Home / End.
 */
function radioGroup(group, onPick) {
  const items = () => [...group.querySelectorAll('[role="radio"]')]
    .filter((b) => !b.hidden && b.getAttribute('aria-disabled') !== 'true');
  const sync = () => {
    const all = [...group.querySelectorAll('[role="radio"]')];
    const checked = all.find((b) => b.getAttribute('aria-checked') === 'true' && !b.hidden);
    const first = checked || items()[0];
    all.forEach((b) => { b.tabIndex = b === first ? 0 : -1; });
  };
  const pick = (btn, focus) => {
    if (!btn || btn.getAttribute('aria-disabled') === 'true') return;
    group.querySelectorAll('[role="radio"]').forEach((b) => b.setAttribute('aria-checked', b === btn ? 'true' : 'false'));
    sync();
    if (focus) btn.focus();
    onPick(btn.dataset.value, btn);
  };
  group.addEventListener('click', (e) => {
    const btn = e.target.closest('[role="radio"]');
    if (btn && group.contains(btn)) pick(btn, false);
  });
  group.addEventListener('keydown', (e) => {
    const all = items();
    const at = all.indexOf(document.activeElement);
    if (at < 0) return;
    let next = null;
    if (['ArrowRight', 'ArrowDown'].includes(e.key)) next = all[(at + 1) % all.length];
    if (['ArrowLeft', 'ArrowUp'].includes(e.key)) next = all[(at - 1 + all.length) % all.length];
    if (e.key === 'Home') [next] = all;
    if (e.key === 'End') next = all[all.length - 1];
    if (e.key === ' ' || e.key === 'Enter') next = all[at];
    if (!next) return;
    e.preventDefault();
    pick(next, true);
  });
  sync();
  return { sync, pick };
}

/**
 * @param {Element} block
 */
export default async function decorate(block) {
  // Visit style: "Book a slot" at an Experience Centre, one screen (test-drive-visit.js)
  if (block.classList.contains('visit')) {
    const [{ default: decorateVisit }] = await Promise.all([
      import('./test-drive-visit.js'),
      loadCSS(`${window.hlx.codeBasePath}/blocks/test-drive/test-drive-visit.css`),
    ]);
    decorateVisit(block);
    return;
  }
  const section = block.closest('.section');
  // the form scrolls with the page: its section leaves the snap (set before section snap starts)
  section?.classList.add('no-snap');

  const content = readBlock(block);
  const [t] = await Promise.all([
    loadLabels(),
    // the pre-reserve form's styles: the same fields, car column, tabs and swatches
    loadCSS(`${window.hlx.codeBasePath}/blocks/reserve-flow/reserve-flow.css`),
  ]);
  const models = content.models.length ? content.models : [{
    name: 'Test drive', swatch: [], img: null, code: '', models: [], line: '',
  }];

  /* ---------------------------------------------------------------- state */
  let token = null; // the single-use verification token: this closure only
  const offered = (c, m) => !c.models.length
    || c.models.includes(m.name.toLowerCase())
    || (m.code && c.models.includes(m.code.toLowerCase()));
  const modelOf = (name) => models.find((m) => m.name === name) || models[0];
  const coloursOf = (name) => content.colours.filter((c) => offered(c, modelOf(name)));
  const S = {
    step: 'verify',
    phone: '',
    verified: false,
    customer: null, // { exists, firstName, lastName, email, pincode }
    bookings: [],
    details: { firstName: '', lastName: '', email: '' },
    model: models[0].name,
    colour: '',
    pincode: '',
    place: null, // { city, state, dealers }
    placeStatus: 'idle', // idle | loading | found | none | unknown | error
    homeAsked: false, // tapped At home at a showroom without home drives (shows why, and Switch)
    dealerCode: '',
    mode: 'showroom',
    date: '',
    time: '',
    address: { line1: '', line2: '', landmark: '' },
    addOns: { price: false, exchange: false, whatsapp: false },
    reviewing: false,
    lastBooking: null,
    callbackSent: false,
  };
  S.colour = coloursOf(S.model)[0]?.name || content.colours[0].name;
  // the colour kept when the model changes: the same one if offered, else the model's first
  const keepColour = (want) => {
    const offeredNow = coloursOf(S.model);
    return offeredNow.some((c) => c.name === want) ? want : (offeredNow[0]?.name || want);
  };
  const colourOf = () => coloursOf(S.model).find((c) => c.name === S.colour)
    || coloursOf(S.model)[0] || content.colours[0];
  const colourByName = (name) => content.colours.find((c) => c.name === name);
  // a colour as a booking holds it (its name, its code, or, from an older page, its hex) → the
  // block's colour; shown by name only, never as a hex value
  const same = (a, b) => !!a && a.toLowerCase() === b.toLowerCase();
  const colourFind = (value = '') => colourByName(value)
    || content.colours.find((c) => same(c.code, value))
    || (HEX.test(value) ? content.colours.find((c) => c.swatch.some((x) => same(x, value))) : null);
  const colourLabel = (value = '') => colourFind(value)?.name || (HEX.test(value) ? '' : value);
  // where it happens: a home drive's address (short in the car card and the pinned bar), else
  // the showroom
  const homeAddress = (a, short = false) => addressLine(a || S.address, {
    city: S.place?.city, pincode: S.pincode, short,
  });
  const dealer = () => S.place?.dealers.find((d) => d.code === S.dealerCode) || null;
  const firstName = () => S.customer?.firstName || S.details.firstName;
  const upcoming = () => S.bookings.filter(isUpcoming);

  const track = (event, props = {}) => {
    // never names, numbers, emails or the token
    dataLayerPush({ event, component: 'test-drive', testDrive: props });
  };

  /* ---------------------------------------------------------------- frame */
  const live = h('div', { class: 'td-live', 'aria-live': 'polite' });
  const announce = (msg) => {
    live.textContent = '';
    requestAnimationFrame(() => { live.textContent = msg; });
  };
  const toastEl = h('div', { class: 'td-toast', role: 'status' });
  let toastTimer = 0;
  const toast = (msg) => {
    toastEl.textContent = msg;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), 4000);
  };

  const stepNames = {
    verify: t('StepVerify', 'Verify'),
    car: t('StepCar', 'Car and place'),
    time: t('StepTime', 'Date and time'),
    confirm: t('StepConfirm', 'Confirm'),
    bookings: t('StepBookings', 'My bookings'),
    success: t('StepSuccess', 'Booked'),
  };

  /* the car column: one picture per colour (and per model, and the default), crossfading */
  const media = h('div', { class: 'reserve-flow-media' });
  const pictures = new Map();
  const addPicture = (img, eager) => {
    if (!img || pictures.has(img.src)) return;
    const pic = createOptimizedPicture(img.src, img.alt || '', eager, [
      { media: '(min-width: 900px)', width: '1200' }, { width: '750' },
    ]);
    pic.classList.add('reserve-flow-car');
    pictures.set(img.src, pic);
    media.append(pic);
  };
  const firstCar = colourOf().img || modelOf(S.model).img || content.carImg;
  addPicture(firstCar, true);
  addPicture(content.carImg, false);
  models.forEach((m) => addPicture(m.img, false));
  content.colours.forEach((c) => addPicture(c.img, false));
  const carSrc = () => (colourOf().img || modelOf(S.model).img || content.carImg || firstCar)?.src;
  const showCar = () => {
    const src = carSrc();
    if (!src || !pictures.has(src)) return;
    const img = pictures.get(src).querySelector('img');
    if (img) img.loading = 'eager';
    pictures.forEach((pic, key) => pic.classList.toggle('is-active', key === src));
  };
  const priceLabel = h('p', { class: 'reserve-flow-price-label', text: t('PriceLabel', 'Free test drive') });
  const priceAmount = h('p', { class: 'reserve-flow-price-amount' });
  const priceNote = h('p', { class: 'reserve-flow-price-note' });
  media.append(h('div', { class: 'reserve-flow-price' }, priceLabel, priceAmount, priceNote));

  /* the form column */
  // Go back sits beside the main button, as the pre-reserve form's (Go back | Proceed to pay)
  const backBtn = h('button', {
    type: 'button', class: 'reserve-flow-btn is-outline td-back', 'data-action': 'back', text: t('GoBack', 'Go back'),
  });
  const progress = h('ol', { class: 'td-progress' });
  // phones: "Step 2 of 4 · Car and place" over the circles (the names don't fit beside them)
  const progressCount = h('p', { class: 'td-progress-count', 'aria-hidden': 'true' });
  const progressNav = h('nav', { class: 'td-progress-nav', 'aria-label': t('ProgressLabel', 'Booking steps') }, progressCount, progress);
  // "Book a test drive", the same on every step, above the steps (My bookings and the booked
  // screen have their own heading, and no steps)
  const pageTitle = h('h2', { class: 'td-page-title' });
  const ctaSummary = h('p', { class: 'td-cta-summary' });
  const ctaBtn = h('button', { type: 'button', class: 'reserve-flow-btn td-cta-btn' });
  const cta = h('div', { class: 'td-cta' }, ctaSummary, h('div', { class: 'reserve-flow-actions td-cta-row' }, backBtn, ctaBtn));
  // the data-protection notice, under the button as on the pre-reserve form (Verify, Confirm)
  const legalNote = content.legal ? h('p', { class: 'reserve-flow-legal td-legal' }, ...content.legal.cloneNode(true).childNodes) : null;

  const screens = {};
  ['verify', 'bookings', 'car', 'time', 'confirm', 'success'].forEach((name) => {
    screens[name] = h('section', { class: `reserve-flow-step td-screen td-screen-${name}`, dataset: { screen: name }, hidden: name !== 'verify' });
  });

  /* ---------------------------------------------------------------- readiness */
  const detailsDone = () => !!S.customer?.exists
    || (!nameProblem(S.details.firstName) && !nameProblem(S.details.lastName)
      && !emailProblem(S.details.email));
  const carDone = () => !!(S.model && S.colour && dealer()
    && (S.mode === 'showroom' || dealer().homeTestDrive));
  const addressDone = () => S.mode !== 'home'
    || (!addressProblem(S.address.line1, LINE1_MIN) && !addressProblem(S.address.line2, LINE2_MIN));
  const timeDone = () => !!(S.date && S.time && bookable(S.date, S.time) && addressDone());
  const ready = {
    verify: () => true,
    bookings: () => !!token && !!S.customer?.exists && S.bookings.length > 0,
    car: () => S.verified && !!token && detailsDone(),
    time: () => ready.car() && carDone(),
    confirm: () => ready.time() && timeDone(),
    success: () => !!S.lastBooking,
  };
  const nearestReady = (step) => {
    if (ready[step]()) return step;
    if (step === 'bookings' || step === 'success') return ready.bookings() ? 'bookings' : 'verify';
    for (let i = FLOW.indexOf(step) - 1; i >= 0; i -= 1) if (ready[FLOW[i]]()) return FLOW[i];
    return 'verify';
  };
  const prevOf = (step) => {
    if (step === 'car') return ready.bookings() ? 'bookings' : 'verify';
    return FLOW[FLOW.indexOf(step) - 1] || null;
  };

  /* ---------------------------------------------------------------- shared bits */
  /** A pre-reserve field: the input (placeholder "First Name*"), its error under it. */
  function rfField(name, label, placeholder, {
    autocomplete, type = 'text', inputmode, maxlength, onInput, clean,
  } = {}) {
    const id = uid(name);
    const errId = uid(`${name}-err`);
    const input = h('input', {
      id, name, type, placeholder, autocomplete, inputmode, maxlength, 'aria-describedby': errId,
    });
    const err = h('p', { id: errId, class: 'reserve-flow-error' });
    const wrap = h(
      'div',
      { class: `reserve-flow-field reserve-flow-field-${name}` },
      h('label', { for: id, class: 'td-sr', text: label }),
      input,
      err,
    );
    const setError = (msg) => {
      err.textContent = msg || '';
      wrap.classList.toggle('has-error', !!msg);
      input.setAttribute('aria-invalid', msg ? 'true' : 'false');
    };
    input.addEventListener('input', () => {
      // what typing or pasting keeps (clean), as the pre-reserve form's fields
      if (clean) {
        const kept = clean(input.value);
        if (kept !== input.value) input.value = kept;
      }
      if (onInput) onInput(input.value);
    });
    return {
      wrap, input, err, setError, hasError: () => wrap.classList.contains('has-error'),
    };
  }
  /** A step's head: its title (focused on arrival) and intro, as the pre-reserve steps'. */
  const head = (title, intro) => h(
    'div',
    { class: 'reserve-flow-head' },
    h('h3', { class: 'td-step-title', tabindex: '-1', text: title }),
    intro ? h('p', { class: 'reserve-flow-intro', text: intro }) : null,
  );
  const retryBox = (msg, again) => h(
    'div',
    { class: 'td-retry' },
    h('p', { class: 'td-error', text: msg }),
    h('button', {
      type: 'button', class: 'reserve-flow-btn is-outline', text: t('TryAgain', 'Try again'), onClick: again,
    }),
  );
  const networkMsg = () => t('Network', "We couldn't reach our service. Check your connection; nothing you entered is lost.");
  const focusFirstInvalid = (root) => {
    const bad = root.querySelector('[aria-invalid="true"]');
    if (bad) focusInto(bad);
    return !bad;
  };
  /** A tick box in the pre-reserve consent style. */
  const checkbox = (label, onChange) => {
    const input = h('input', { type: 'checkbox' });
    input.addEventListener('change', () => onChange(input.checked));
    return {
      input,
      el: h(
        'label',
        { class: 'reserve-flow-consent td-check' },
        input,
        h('span', { class: 'reserve-flow-check', 'aria-hidden': 'true' }),
        h('span', { class: 'reserve-flow-consent-text' }, h('span', { class: 'reserve-flow-consent-words', text: label })),
      ),
    };
  };

  /* ---------------------------------------------------------------- the car column's text */
  function placeText() {
    const d = dealer();
    if (!d) return '';
    return S.mode === 'home' ? (homeAddress(S.address, true) || t('AtHome', 'At home')) : d.name;
  }
  function refreshSummary() {
    showCar();
    const when = S.date && S.time ? formatWhen(S.date, S.time) : '';
    priceAmount.textContent = S.model;
    priceNote.textContent = [colourOf().name, placeText(), when].filter(Boolean).join(' · ');
    ctaSummary.textContent = [S.model, placeText(), when].filter(Boolean).join(' · ');
  }

  // these are set further down; declared here so the screens can call each other
  let go = () => {};
  let renderCar = () => {};
  let renderTime = () => {};
  let renderConfirm = () => {};
  let renderSuccess = () => {};
  let showBookings = () => {};
  let lookupPincode = () => {};
  let refreshCta = () => {};
  let panel = null; // the form column (mount)

  /* ---------------------------------------------------------------- 1. verify */
  const prefillPhone = cleanPhone(new URLSearchParams(window.location.search).get('mobile') || store.get('td-phone'));
  const detailsBox = h('div', { class: 'reserve-flow-form td-details', hidden: true });
  const lookupBox = h('div', { class: 'td-lookup' });
  const first = rfField('firstName', t('FirstName', 'First name'), t('FirstNamePlaceholder', 'First Name*'), {
    autocomplete: 'given-name', maxlength: String(NAME_MAX), clean: cleanName, onInput: (v) => { S.details.firstName = v; },
  });
  const last = rfField('lastName', t('LastName', 'Last name'), t('LastNamePlaceholder', 'Last Name*'), {
    autocomplete: 'family-name', maxlength: String(NAME_MAX), clean: cleanName, onInput: (v) => { S.details.lastName = v; },
  });
  const email = rfField('email', t('Email', 'Email address'), t('EmailPlaceholder', 'Email Address*'), {
    // taken as typed, no maxlength, as the pre-reserve form's
    autocomplete: 'email', type: 'email', inputmode: 'email', onInput: (v) => { S.details.email = v; },
  });
  detailsBox.append(
    h('p', { class: 'reserve-flow-intro', text: t('DetailsIntro', 'A few details so the showroom knows who to expect.') }),
    h(
      'div',
      { class: 'reserve-flow-fields' },
      h('div', { class: 'reserve-flow-row reserve-flow-row-name' }, first.wrap, last.wrap),
      email.wrap,
    ),
  );
  // the pre-reserve form's messages
  const nameMsg = (f, p) => {
    const isFirst = f === first;
    return ({
      required: isFirst ? t('FirstNameRequired', 'Enter your first name') : t('LastNameRequired', 'Enter your last name'),
      short: isFirst ? t('FirstNameShort', 'First name must be at least 2 letters') : t('LastNameShort', 'Last name must be at least 2 letters'),
      chars: t('NameChars', 'Use letters only, with at most one space'),
      long: t('NameLong', `Use at most ${NAME_MAX} characters`),
    }[p] || '');
  };
  const checkName = (f) => { f.setError(nameMsg(f, nameProblem(f.input.value))); };
  // the pre-reserve form's message, for empty and wrong alike
  const checkEmail = () => {
    email.setError(emailProblem(email.input.value) ? t('EmailInvalid', 'Enter a valid email') : '');
  };
  [first, last].forEach((f) => {
    // on blur only once something was typed: tabbing past an empty field shows nothing
    f.input.addEventListener('blur', () => { if (f.input.value.trim()) checkName(f); });
    f.input.addEventListener('input', () => { if (f.hasError() && !nameProblem(f.input.value)) f.setError(''); });
  });
  email.input.addEventListener('blur', () => { if (email.input.value.trim()) checkEmail(); });
  email.input.addEventListener('input', () => { if (email.hasError() && !emailProblem(email.input.value)) email.setError(''); });

  let otpMain = null;
  function resetVerify() {
    token = null;
    S.verified = false;
    S.customer = null;
    S.bookings = [];
    detailsBox.hidden = true;
    otpMain.reset(S.phone || otpMain.digits());
    refreshCta();
  }

  async function lookup() {
    // the details form's outline (a new customer's next view): intro, first | last, email
    lookupBox.replaceChildren(skeleton(
      'reserve-flow-form',
      t('LookingUp', 'Checking your details…'),
      h('div', { class: 'td-skel-text' }, bone('line', 'td-skel-w100'), bone('line', 'td-skel-w55 td-skel-phone')),
      h(
        'div',
        { class: 'reserve-flow-fields' },
        h('div', { class: 'reserve-flow-row reserve-flow-row-name' }, bone('field'), bone('field')),
        bone('field'),
      ),
    ));
    const res = await api('customer-lookup', { token });
    lookupBox.replaceChildren();
    if (!res.ok) {
      if (res.code === 'NETWORK') { lookupBox.append(retryBox(networkMsg(), lookup)); return; }
      lookupBox.append(h('p', { class: 'td-error', text: t('SessionEnded', 'Your session has ended. Verify your number again to make changes.') }));
      resetVerify();
      return;
    }
    const data = res.data || {};
    if (data.exists) {
      S.customer = { ...data, exists: true };
      S.bookings = data.bookings || [];
      if (!S.pincode && data.pincode) S.pincode = data.pincode;
      track('td_otp_verified', { returning: true });
      if (S.bookings.length) { go('bookings'); return; }
      toast(t('WelcomeBack', 'Welcome back, {name}', { name: data.firstName || '' }));
      go('car');
      return;
    }
    S.customer = { exists: false };
    S.bookings = [];
    track('td_otp_verified', { returning: false });
    detailsBox.hidden = false;
    reveal(detailsBox.children);
    refreshCta();
    // the new fields in view (intro, names, email), First name focused
    focusInto(first.input, detailsBox);
  }

  // the consents, as the pre-reserve form's: required ticks under the number, checked before a
  // code is sent (only the box and the words tick it; a link in them opens as a link)
  const consentTick = (name, para, message) => {
    const errId = uid(`${name}-err`);
    const input = h('input', { type: 'checkbox', name, 'aria-describedby': errId });
    const label = h(
      'label',
      { class: 'reserve-flow-consent' },
      input,
      h('span', { class: 'reserve-flow-check', 'aria-hidden': 'true' }),
      h('span', { class: 'reserve-flow-consent-text' }, h('span', { class: 'reserve-flow-consent-words' }, ...para.cloneNode(true).childNodes)),
    );
    label.addEventListener('click', (e) => {
      if (!e.target.closest('input, a, .reserve-flow-check, .reserve-flow-consent-words')) e.preventDefault();
    });
    const error = h('div', {
      class: 'reserve-flow-error reserve-flow-consent-error', id: errId, text: message,
    });
    const setError = (on) => {
      label.classList.toggle('has-error', on);
      error.classList.toggle('is-shown', on);
      input.setAttribute('aria-invalid', on ? 'true' : 'false');
    };
    input.addEventListener('change', () => { if (input.checked) setError(false); });
    return {
      input, nodes: [label, error], setError,
    };
  };
  const consents = [
    content.consent[0] && consentTick('consent', content.consent[0], t('ConsentRequired', 'Please accept the Terms & Conditions to continue')),
    content.consent[1] && consentTick('marketingConsent', content.consent[1], t('MarketingRequired', 'Please accept to continue')),
  ].filter(Boolean);
  const consentsGiven = () => {
    const missing = consents.filter((c) => !c.input.checked);
    consents.forEach((c) => c.setError(!c.input.checked));
    if (missing.length) {
      focusInto(missing[0].input);
      announce(t('ConsentRequired', 'Please accept the Terms & Conditions to continue'));
    }
    return !missing.length;
  };

  // back on Verify from a later step: the verification can't be reused, so it's asked again,
  // as on the pre-reserve form (its alert, above the button)
  const verifyAgain = h('p', { class: 'reserve-flow-alert', role: 'alert', hidden: true });
  const askToVerifyAgain = () => {
    resetVerify();
    verifyAgain.textContent = t('VerifyAgainNote', 'Please verify your mobile number again to continue.');
    verifyAgain.hidden = false;
  };

  otpMain = createOtp({
    t,
    announce,
    track,
    phone: prefillPhone,
    extra: [...consents.flatMap((c) => c.nodes), verifyAgain],
    canSend: consentsGiven,
    onVerified: (tok, phone) => {
      token = tok;
      S.phone = phone;
      S.verified = true;
      store.set('td-phone', phone);
      refreshCta();
      lookup();
    },
    onState: (state) => {
      if (state !== 'phone') verifyAgain.hidden = true;
      refreshCta();
    },
    // a verified number changed: its verification and customer go with it
    onChangeNumber: () => {
      token = null;
      S.verified = false;
      S.customer = null;
      S.bookings = [];
      detailsBox.hidden = true;
      lookupBox.replaceChildren();
      refreshCta();
    },
  });

  // the authored heading is the form's own, above the steps on every one (pageTitle, mounted
  // below); the first step gets its own title, with the authored intro under it
  const verifyHead = h('div', { class: 'reserve-flow-head' });
  const introNodes = content.intro ? [...content.intro.cloneNode(true).children] : [];
  const authoredTitle = introNodes.find((n) => /^H[1-6]$/.test(n.tagName));
  pageTitle.textContent = authoredTitle?.textContent.trim() || t('VerifyTitle', 'Book a test drive');
  verifyHead.append(h('h3', {
    class: 'td-step-title', tabindex: '-1', text: t('VerifyStepTitle', 'Your mobile number'),
  }));
  const introParas = introNodes.filter((n) => n.tagName === 'P' && n.textContent.trim());
  (introParas.length ? introParas : [h('p', { text: t('VerifyIntro', "Verify your mobile number. If you've booked with us before, we'll find your bookings.") })])
    .forEach((p) => { p.classList.add('reserve-flow-intro'); verifyHead.append(p); });
  screens.verify.append(
    h('div', { class: 'reserve-flow-group' }, verifyHead, otpMain.el),
    lookupBox,
    detailsBox,
  );

  /* ---------------------------------------------------------------- 2. car and place */
  const modelHint = h('p', { class: 'reserve-flow-hint td-model-line' });
  const modelTabs = h('div', { class: 'reserve-flow-tabs', role: 'radiogroup', 'aria-label': t('ModelLegend', 'Select your model') });
  models.forEach((m) => modelTabs.append(h('button', {
    type: 'button', role: 'radio', 'aria-checked': m.name === S.model ? 'true' : 'false', dataset: { value: m.name }, text: m.name,
  })));
  const swatchName = h('span', { class: 'reserve-flow-swatch-name' });
  const swatches = h('div', { class: 'reserve-flow-swatches', role: 'radiogroup', 'aria-label': t('ColourLegend', 'Exterior Colour') });
  content.colours.forEach((c) => {
    const [c1, c2] = c.swatch.length ? c.swatch : [GREY];
    const btn = h('button', {
      type: 'button',
      role: 'radio',
      class: `reserve-flow-swatch${c2 ? ' is-split' : ''}`,
      'aria-checked': 'false',
      'aria-label': c.name,
      title: c.name,
      dataset: { value: c.name },
    });
    btn.style.setProperty('--swatch-1', c1);
    btn.style.setProperty('--swatch-2', c2 || c1);
    swatches.append(btn);
  });
  const modelGroup = radioGroup(modelTabs, (value) => {
    S.model = value;
    S.colour = keepColour(S.colour);
    track('td_model_selected', { model: modelOf(value).code || value });
    renderCar(false);
  });
  const colourGroup = radioGroup(swatches, (value) => {
    S.colour = value;
    track('td_colour_selected', { model: modelOf(S.model).code || S.model, colour: colourOf().code });
    renderCar(false);
  });
  const pin = rfField('pincode', t('Pincode', 'Pincode'), t('PincodePlaceholder', 'Pincode*'), {
    // no maxlength (as the register form's): it would cut a pasted "560 001" before it's cleaned
    autocomplete: 'postal-code', inputmode: 'numeric',
  });
  const pinMessage = () => t('PinInvalid', 'Enter a valid 6-digit pincode');
  const placeBox = h('div', { class: 'reserve-flow-location td-place', 'aria-live': 'polite' });
  // the pre-reserve form's dealership dropdown: name, then distance and address under it
  const dealerSelect = dropdown({ label: t('Dealer', 'Dealership'), placeholder: t('DealerPlaceholder', 'Select dealership*') });
  dealerSelect.onPick = (item) => {
    S.dealerCode = item.id;
    if (S.mode === 'home' && !dealer().homeTestDrive) S.mode = 'showroom';
    S.time = '';
    // eslint-disable-next-line no-use-before-define
    renderPlace();
    refreshSummary();
    dealerSelect.button.focus();
  };

  function renderPlace() {
    placeBox.replaceChildren();
    if (S.placeStatus === 'loading') {
      // the showroom list's outline: its label and dropdown, then Showroom | At home
      placeBox.append(skeleton(
        'reserve-flow-location',
        t('FindingShowrooms', 'Finding showrooms near you…'),
        bone('label', 'td-skel-w40'),
        bone('field'),
        h('div', { class: 'reserve-flow-variant td-modes' }, bone('label', 'td-skel-w30'), bone('tabs')),
      ));
      return;
    }
    if (S.placeStatus === 'error') {
      placeBox.append(retryBox(networkMsg(), () => lookupPincode(S.pincode)));
      return;
    }
    if (S.placeStatus === 'none') {
      const status = h('p', { class: 'reserve-flow-hint', role: 'status' });
      const btn = h('button', {
        type: 'button', class: 'reserve-flow-btn is-outline', text: t('CallBack', 'Request a call back'), disabled: S.callbackSent,
      });
      btn.addEventListener('click', async () => {
        btn.classList.add('is-busy');
        const res = await api('callback-request', { token, pincode: S.pincode });
        btn.classList.remove('is-busy');
        if (!res.ok) { status.textContent = t('CallBackFailed', "We couldn't send that. Try again."); return; }
        S.callbackSent = true;
        btn.disabled = true;
        status.textContent = t('CallBackSent', "Thanks. We'll call you within one working day.");
      });
      placeBox.append(
        h('p', { class: 'td-note', text: t('NoDealers', "There's no showroom within reach of {pin} yet. We can call you to arrange a test drive.", { pin: S.pincode }) }),
        h('div', { class: 'reserve-flow-actions' }, btn),
        status,
      );
      if (S.callbackSent) status.textContent = t('CallBackSent', "Thanks. We'll call you within one working day.");
      return;
    }
    if (S.placeStatus !== 'found' || !S.place) return;
    const d = dealer();
    // the list says which showrooms come to you, so nobody has to guess
    const homeTag = t('HomeOffered', 'Home test drives');
    const items = S.place.dealers.map((x) => ({
      id: x.code, name: x.name, area: [`${x.km} km`, x.address, x.homeTestDrive ? homeTag : ''].filter(Boolean).join(' · '),
    }));
    dealerSelect.setItems(items);
    dealerSelect.pick(items.find((i) => i.id === S.dealerCode) || null);
    const homeOk = !!d?.homeTestDrive;
    const homeWhyId = uid('home-why');
    // every showroom near the pincode that does come to you, nearest first
    const homeDealers = S.place.dealers.filter((x) => x.homeTestDrive).sort((x, y) => x.km - y.km);
    const modeTabs = h(
      'div',
      { class: 'reserve-flow-tabs', role: 'radiogroup', 'aria-label': t('ModeLegend', 'Where would you like the test drive?') },
      h('button', {
        type: 'button', role: 'radio', 'aria-checked': S.mode === 'showroom' ? 'true' : 'false', dataset: { value: 'showroom' }, text: t('Showroom', 'At the showroom'),
      }),
      h('button', {
        type: 'button',
        role: 'radio',
        'aria-checked': S.mode === 'home' ? 'true' : 'false',
        'aria-disabled': homeOk ? undefined : 'true',
        'aria-describedby': homeOk ? undefined : homeWhyId,
        dataset: { value: 'home' },
        text: t('AtHome', 'At home'),
      }),
    );
    radioGroup(modeTabs, (value) => {
      S.mode = value;
      S.time = '';
      track('td_mode_selected', { mode: value });
      refreshSummary();
    });
    // this showroom has no home drives: At home is greyed out (its reason read with it). Once the
    // customer asks for At home, the reason shows with every nearby showroom that does offer it
    // (nearest first, distance and address); picking one switches to it with At home chosen
    const switchTo = (x) => {
      S.dealerCode = x.code;
      S.mode = 'home';
      S.time = '';
      track('td_dealer_switched_for_home', {});
      renderPlace();
      refreshSummary();
      placeBox.querySelector('[role="radio"][data-value="home"]')?.focus();
      announce(t('Switched', 'Switched to {dealer}. Home test drive selected.', { dealer: x.name }));
    };
    const homeWhy = homeOk ? null : h('p', {
      id: homeWhyId,
      class: `reserve-flow-hint${S.homeAsked ? '' : ' td-sr'}`,
      text: homeDealers.length
        ? t('NoHomePick', "{dealer} doesn't offer home test drives. These showrooms near you do:", { dealer: d?.name || '' })
        : t('NoHomeNear', "{dealer} doesn't offer home test drives, and no showroom near you does yet.", { dealer: d?.name || '' }),
    });
    const homeList = !homeOk && homeDealers.length ? h(
      'ul',
      { class: 'td-home-dealers', hidden: !S.homeAsked, 'aria-labelledby': homeWhyId },
      homeDealers.map((x) => h('li', {}, h(
        'button',
        { type: 'button', class: 'td-home-dealer', onClick: () => switchTo(x) },
        h('span', { class: 'td-home-dealer-name', text: x.name }),
        h('span', { class: 'td-home-dealer-area', text: `${x.km} km · ${x.address}` }),
      ))),
    ) : null;
    if (!homeOk) {
      modeTabs.querySelector('[data-value="home"]').addEventListener('click', () => {
        S.homeAsked = true;
        homeWhy.classList.remove('td-sr');
        announce(homeWhy.textContent);
        track('td_home_unavailable', { alternatives: homeDealers.length });
        if (!homeList) return;
        homeList.hidden = false;
        reveal(homeList.children, { stagger: 0.04 });
        focusInto(homeList.querySelector('button'), homeList);
      });
    }
    placeBox.append(
      h('p', { class: 'reserve-flow-label is-muted', text: t('NearCity', 'Showrooms near {city}, {state}', { city: S.place.city, state: S.place.state }) }),
      dealerSelect.wrap,
      h(
        'div',
        { class: 'reserve-flow-variant td-modes' },
        h('p', { class: 'reserve-flow-label', text: t('ModeLegend', 'Where would you like the test drive?') }),
        modeTabs,
        homeWhy,
        homeList,
      ),
    );
    reveal(placeBox.children, { stagger: 0.05 });
  }

  // typed: what it finds comes into view and the next field is focused (the showroom list, or
  // Request a call back); a restored pincode looks up without moving anything
  lookupPincode = async (value, typed = false) => {
    if (value !== S.pincode) S.homeAsked = false;
    S.pincode = value;
    S.placeStatus = 'loading';
    pin.setError('');
    renderPlace();
    const res = await api('dealers-by-pincode', { pincode: value });
    if (pin.input.value !== value) return; // typed on meanwhile
    if (!res.ok) {
      if (res.code === 'PIN_UNKNOWN') {
        S.placeStatus = 'unknown';
        S.place = null;
        S.dealerCode = '';
        pin.setError(t('PinUnknown', "We don't recognise that pincode. Check it and try again."));
        track('td_pincode_unknown', {});
      } else {
        S.placeStatus = 'error';
      }
      renderPlace();
      refreshSummary();
      return;
    }
    store.setLocal('td-pincode', value);
    S.place = res.data;
    const dealers = S.place.dealers || [];
    track('td_pincode_found', { dealers: dealers.length });
    if (!dealers.length) {
      S.placeStatus = 'none';
      S.dealerCode = '';
    } else {
      S.placeStatus = 'found';
      if (!dealers.some((d) => d.code === S.dealerCode)) {
        S.dealerCode = dealers[0].code;
        S.time = '';
      }
      if (S.mode === 'home' && !dealer().homeTestDrive) S.mode = 'showroom';
    }
    renderPlace();
    refreshSummary();
    // still the pincode typed (not changed meanwhile, nor another step): on to what it found
    if (typed && S.step === 'car' && pin.input.value === value) {
      focusInto(dealers.length ? dealerSelect.button : placeBox.querySelector('button'), placeBox);
    }
  };
  pin.input.addEventListener('input', () => {
    // as the register form's: digits only, no leading 0, at most 6 (typed, pasted or autofilled)
    const v = cleanPincode(pin.input.value);
    if (v !== pin.input.value) pin.input.value = v;
    if (pincodeProblem(v)) {
      if (S.placeStatus !== 'idle') {
        S.placeStatus = 'idle';
        S.place = null;
        S.dealerCode = '';
        renderPlace();
        refreshSummary();
      }
      // re-checked as typed only once it shows an error, so the message goes when it's fixed
      if (pin.hasError()) pin.setError(pinMessage());
      return;
    }
    lookupPincode(v, true); // clears the error
  });
  // on blur only once something was typed: tabbing past an empty field shows nothing
  pin.input.addEventListener('blur', () => {
    const v = pin.input.value.trim();
    if (v && pincodeProblem(v)) pin.setError(pinMessage());
  });

  screens.car.append(
    head(t('CarTitle', 'Choose your car'), t('CarIntro', 'Pick the model and colour you want to drive, and where.')),
    h(
      'div',
      { class: 'reserve-flow-config' },
      h('div', { class: 'reserve-flow-variant' }, h('p', { class: 'reserve-flow-label is-muted', text: t('ModelLegend', 'Select your model') }), modelTabs, modelHint),
      h('div', { class: 'reserve-flow-colours' }, h('div', { class: 'reserve-flow-colour' }, h('p', { class: 'reserve-flow-label' }, `${t('ColourLegend', 'Exterior Colour')} `, swatchName), swatches)),
      h(
        'div',
        { class: 'reserve-flow-location' },
        h('p', { class: 'reserve-flow-label', text: t('PlaceLegend', 'Find a showroom near you') }),
        h('div', { class: 'reserve-flow-fields' }, pin.wrap),
        placeBox,
      ),
    ),
  );
  renderCar = (full = true) => {
    const m = modelOf(S.model);
    modelTabs.querySelectorAll('[role="radio"]').forEach((b) => b.setAttribute('aria-checked', b.dataset.value === S.model ? 'true' : 'false'));
    modelGroup.sync();
    modelHint.textContent = m.line || '';
    const available = coloursOf(S.model);
    swatches.querySelectorAll('[role="radio"]').forEach((b) => {
      b.hidden = !available.some((c) => c.name === b.dataset.value);
      b.setAttribute('aria-checked', b.dataset.value === S.colour ? 'true' : 'false');
    });
    colourGroup.sync();
    swatchName.textContent = colourOf().name;
    if (full && pin.input.value !== S.pincode) pin.input.value = S.pincode;
    if (full && S.pincode && S.pincode.length === 6 && S.placeStatus === 'idle') lookupPincode(S.pincode);
    else if (full) renderPlace();
    refreshSummary();
  };

  /* ---------------------------------------------------------------- 3. date and time */
  let picker = null;
  let pickerKey = '';
  const pickerHolder = h('div', { class: 'td-picker-holder' });
  const timeHead = head(t('TimeTitle', 'Pick a date and time'), '');
  const timeIntro = h('p', { class: 'reserve-flow-intro' });
  timeHead.append(timeIntro);
  const addressBox = h('div', { class: 'reserve-flow-location td-home-address' });
  const line1 = rfField('line1', t('Line1', 'Flat or house number'), t('Line1Placeholder', 'Flat / House No.*'), {
    autocomplete: 'address-line1', maxlength: '80', clean: cleanAddress, onInput: (v) => { S.address.line1 = v; refreshSummary(); },
  });
  const line2 = rfField('line2', t('Line2', 'Street and area'), t('Line2Placeholder', 'Street and Area*'), {
    autocomplete: 'address-line2', maxlength: '120', clean: cleanAddress, onInput: (v) => { S.address.line2 = v; refreshSummary(); },
  });
  const landmarkText = t('Landmark', 'Landmark (optional)');
  const landmark = rfField('landmark', landmarkText, t('LandmarkPlaceholder', landmarkText), {
    maxlength: '80', clean: cleanAddress, onInput: (v) => { S.address.landmark = v; refreshSummary(); },
  });
  // the required lines, their least letters and digits, and messages as the pre-reserve form's
  const addressLines = [
    {
      f: line1,
      min: LINE1_MIN,
      required: t('Line1Required', 'Enter your flat or house number'),
      short: t('Line1Short', `Flat / house number must be at least ${LINE1_MIN} letters or numbers`),
    },
    {
      f: line2,
      min: LINE2_MIN,
      required: t('Line2Required', 'Enter your street and area'),
      short: t('Line2Short', `Street and area must be at least ${LINE2_MIN} letters or numbers`),
    },
  ];
  const checkLine = (line) => {
    const p = addressProblem(line.f.input.value, line.min);
    line.f.setError(p ? line[p] : '');
  };
  addressLines.forEach((line) => {
    // on blur only once something was typed: tabbing past an empty field shows nothing
    line.f.input.addEventListener('blur', () => { if (line.f.input.value.trim()) checkLine(line); });
    // re-checked as typed only once it shows an error, so the message goes when it's fixed (while
    // typing, not on blur: a message vanishing as the button is pressed moved the button out from
    // under the pointer and the click was lost)
    line.f.input.addEventListener('input', () => { if (line.f.hasError()) checkLine(line); });
  });
  const cityLine = h('p', { class: 'reserve-flow-hint td-city-line' });
  addressBox.append(
    h('p', { class: 'reserve-flow-label', text: t('AddressTitle', 'Where should we bring the car?') }),
    h('div', { class: 'reserve-flow-fields' }, line1.wrap, line2.wrap, landmark.wrap),
    cityLine,
  );
  screens.time.append(timeHead, pickerHolder, addressBox);

  renderTime = () => {
    const d = dealer();
    timeIntro.textContent = S.mode === 'home'
      ? t('TimeHome', 'Home test drive from {dealer}', { dealer: d?.name || '' })
      : t('TimeShowroom', 'At {dealer}', { dealer: d?.name || '' });
    const key = `${S.dealerCode}|${S.mode}`;
    if (!picker || key !== pickerKey) {
      pickerKey = key;
      picker = createPicker({
        t,
        dealerCode: S.dealerCode,
        mode: S.mode,
        value: { date: S.date, time: S.time },
        others: upcoming().map((b) => ({ date: b.date, time: b.time })),
        onChange: ({ date, time }) => {
          S.date = date;
          S.time = time;
          if (time) track('td_slot_selected', { mode: S.mode });
          refreshSummary();
        },
      });
      pickerHolder.replaceChildren(picker.el);
      picker.load();
    }
    addressBox.hidden = S.mode !== 'home';
    line1.input.value = S.address.line1;
    line2.input.value = S.address.line2;
    landmark.input.value = S.address.landmark;
    cityLine.replaceChildren(
      `${S.place?.city || ''}, ${S.place?.state || ''} ${S.pincode} · `,
      h('button', {
        type: 'button', class: 'reserve-flow-link', text: t('Change', 'Change'), onClick: () => go('car'),
      }),
    );
  };

  /* ---------------------------------------------------------------- 4. confirm */
  const confirmSummary = h('dl', { class: 'td-summary' });
  const addOnBoxes = {};
  const addOnsBox = h(
    'div',
    { class: 'td-addons', role: 'group', 'aria-label': t('AddOnsLegend', 'Anything else? (optional)') },
    h('p', { class: 'reserve-flow-label', text: t('AddOnsLegend', 'Anything else? (optional)') }),
  );
  [
    ['price', t('AddOnPrice', 'Bring me an on-road price and finance options')],
    ['exchange', t('AddOnExchange', 'Value my current car for exchange')],
    ['whatsapp', t('AddOnWhatsapp', 'Send updates on WhatsApp too')],
  ].forEach(([k, label]) => {
    const box = checkbox(label, (on) => { S.addOns[k] = on; });
    addOnBoxes[k] = box.input;
    addOnsBox.append(box.el);
  });

  const outcome = h('div', { class: 'td-outcome' });
  const reverifyBox = h('div', { class: 'td-reverify', hidden: true });
  let otpConfirm = null;
  screens.confirm.append(...[head(t('ConfirmTitle', 'Check and book'), t('ConfirmIntro', 'Check your test drive, then book it.')), confirmSummary, addOnsBox, reverifyBox, outcome].filter(Boolean));

  renderConfirm = () => {
    const d = dealer();
    const where = S.mode === 'home'
      ? homeAddress(S.address)
      : `${d?.name || ''}, ${d?.address || ''}`;
    const you = S.customer?.exists
      ? `${S.customer.firstName || ''} ${S.customer.lastName || ''} · +91 ${formatPhone(S.phone)}`
      : `${S.details.firstName} ${S.details.lastName} · +91 ${formatPhone(S.phone)} · ${S.details.email}`;
    const row = (label, value, step) => [
      h('dt', { text: label }),
      h('dd', {}, h('span', { text: value }), step ? h('button', {
        type: 'button',
        class: 'reserve-flow-link',
        text: t('Change', 'Change'),
        'aria-label': t('ChangeWhat', 'Change {what}', { what: label.toLowerCase() }),
        onClick: () => { S.reviewing = true; go(step); },
      }) : null),
    ];
    confirmSummary.replaceChildren(
      ...row(t('SumCar', 'Car'), `${S.model} · ${colourOf().name}`, 'car'),
      ...row(t('SumWhen', 'When'), formatWhen(S.date, S.time), 'time'),
      ...row(t('SumWhere', 'Where'), where, S.mode === 'home' ? 'time' : 'car'),
      ...row(t('SumYou', 'You'), you.trim(), S.customer?.exists ? null : 'verify'),
    );
    Object.entries(addOnBoxes).forEach(([k, input]) => { input.checked = !!S.addOns[k]; });
    outcome.replaceChildren();
  };

  let booking = false;
  let showReverify = () => {};
  async function book() {
    if (booking) return;
    outcome.replaceChildren();
    if (!bookable(S.date, S.time)) {
      S.time = '';
      toast(t('SlotTooSoon', 'That time is now less than 2 hours away. Pick another.'));
      go('time');
      return;
    }
    if (!token) { showReverify(); return; }
    booking = true;
    ctaBtn.classList.add('is-busy');
    ctaBtn.setAttribute('aria-busy', 'true');
    const q = new URLSearchParams(window.location.search);
    const attribution = Object.fromEntries(['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content']
      .map((k) => [k, q.get(k) || '']).filter(([, v]) => v));
    const res = await api('booking-create', {
      token,
      ...(S.customer?.exists ? {} : {
        customer: {
          firstName: S.details.firstName.trim(),
          lastName: S.details.lastName.trim(),
          email: S.details.email.trim().toLowerCase(),
          pincode: S.pincode,
        },
      }),
      model: S.model,
      modelCode: modelOf(S.model).code,
      colour: colourOf().name,
      colourCode: colourOf().code,
      dealerCode: S.dealerCode,
      mode: S.mode,
      ...(S.mode === 'home' ? {
        address: {
          ...S.address, city: S.place?.city, state: S.place?.state, pincode: S.pincode,
        },
      } : {}),
      date: S.date,
      time: S.time,
      addOns: { onRoadPrice: S.addOns.price, exchange: S.addOns.exchange },
      whatsapp: S.addOns.whatsapp,
      // as ticked on Verify (the Terms are required to get a code)
      consent: {
        terms: !!consents[0]?.input.checked,
        marketing: !!consents[1]?.input.checked,
      },
      attribution,
    });
    booking = false;
    ctaBtn.classList.remove('is-busy');
    ctaBtn.removeAttribute('aria-busy');
    if (!res.ok) {
      track('td_booking_failed', { code: res.code });
      if (res.code === 'TOKEN_EXPIRED' || res.code === 'TOKEN_INVALID') {
        token = null;
        showReverify();
        return;
      }
      if (res.code === 'SLOT_TAKEN') {
        S.time = '';
        pickerKey = '';
        toast(t('SlotGone', 'That time has just been taken. Pick another.'));
        go('time');
        return;
      }
      if (res.code === 'LIMIT_REACHED') {
        outcome.append(
          h('p', { class: 'td-note', text: t('LimitReached', 'You can have up to 3 upcoming test drives. Cancel one to book another.') }),
          h('div', { class: 'reserve-flow-actions' }, h('button', {
            type: 'button',
            class: 'reserve-flow-btn is-outline',
            text: t('Manage', 'Manage my bookings'),
            onClick: async () => {
              const r = await api('customer-lookup', { token });
              if (r.ok) {
                S.customer = { ...r.data, exists: true };
                S.bookings = r.data.bookings || [];
              }
              go('bookings');
            },
          })),
        );
        outcome.querySelector('button').focus();
        return;
      }
      if (res.code === 'CLASH') {
        outcome.append(
          h('p', { class: 'td-note', text: t('Clash', 'You already have a test drive within an hour of that time.') }),
          h('div', { class: 'reserve-flow-actions' }, h('button', {
            type: 'button', class: 'reserve-flow-btn is-outline', text: t('PickAnother', 'Pick another time'), onClick: () => { S.reviewing = true; go('time'); },
          })),
        );
        outcome.querySelector('button').focus();
        return;
      }
      outcome.append(retryBox(res.code === 'NETWORK' ? networkMsg() : t('BookFailed', "We couldn't book that. Try again."), book));
      outcome.querySelector('button').focus();
      return;
    }
    const created = res.data;
    track('td_booking_confirmed', {
      model: modelOf(S.model).code || S.model, mode: S.mode, addOns: Object.keys(S.addOns).filter((k) => S.addOns[k]).join(',') || 'none',
    });
    if (!S.customer?.exists) {
      S.customer = {
        exists: true,
        firstName: S.details.firstName.trim(),
        lastName: S.details.lastName.trim(),
        email: S.details.email.trim(),
        pincode: S.pincode,
      };
    }
    S.bookings = [created, ...S.bookings.filter((b) => b.id !== created.id)];
    S.lastBooking = { ...created, whatsapp: S.addOns.whatsapp, colourName: colourOf().name };
    // the spent draft: Back can't send it again
    S.date = '';
    S.time = '';
    S.addOns = { price: false, exchange: false, whatsapp: false };
    S.reviewing = false;
    pickerKey = '';
    if (content.thankYou) {
      window.location.assign(`${content.thankYou}${content.thankYou.includes('?') ? '&' : '?'}booking=${encodeURIComponent(created.id)}`);
      return;
    }
    go('success', { replace: true });
  }

  showReverify = () => {
    reverifyBox.hidden = false;
    if (!otpConfirm) {
      otpConfirm = createOtp({
        t,
        announce,
        track,
        phone: S.phone,
        readonlyPhone: true,
        onVerified: (tok) => {
          token = tok;
          reverifyBox.hidden = true;
          otpConfirm.reset(S.phone);
          refreshCta();
          book();
        },
        onState: () => refreshCta(),
      });
      reverifyBox.append(
        h('p', { class: 'td-note', text: t('Reverify', "For your security, your session has timed out. Verify your number again and we'll book straight away.") }),
        otpConfirm.el,
      );
    }
    reveal(reverifyBox.children);
    refreshCta();
    announce(t('ReverifyAnnounce', 'Your session timed out. Get a new code to finish booking.'));
    ctaBtn.focus();
  };

  /* ---------------------------------------------------------------- 5. success */
  const svgEl = (tag, attrs) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
    return node;
  };
  renderSuccess = () => {
    const b = S.lastBooking;
    const placeLine = b.mode === 'home' ? (homeAddress(b.address) || t('AtHome', 'At home')) : (b.dealer?.name || '');
    const colourName = colourLabel(b.colourName || b.colour);
    const reserveUrl = `${content.reserve}${content.reserve.includes('?') ? '&' : '?'}model=${encodeURIComponent(b.model)}${colourName ? `&colour=${encodeURIComponent(colourName)}` : ''}`;
    const tick = svgEl('svg', { viewBox: '0 0 52 52' });
    tick.append(
      svgEl('circle', {
        cx: '26', cy: '26', r: '24', class: 'td-tick-circle',
      }),
      svgEl('path', { d: 'M15 27 l7 7 l15 -16', class: 'td-tick-mark' }),
    );
    screens.success.replaceChildren(
      // the tick beside the heading, then what was booked right under it, as one block
      h(
        'div',
        { class: 'td-success-head' },
        h(
          'div',
          { class: 'td-success-title' },
          h('div', { class: 'td-tick-art', 'aria-hidden': 'true' }, tick),
          h('h2', { class: 'td-step-title', tabindex: '-1', text: t('SuccessTitle', "You're booked, {name}", { name: firstName() || '' }) }),
        ),
        h(
          'div',
          { class: 'td-success-info' },
          h('p', { class: 'reserve-flow-intro td-success-summary', text: [b.model, colourName, formatWhen(b.date, b.time), placeLine].filter(Boolean).join(' · ') }),
          h('p', { class: 'td-booking-id' }, `${t('BookingIdLabel', 'Booking ID')} `, h('strong', { text: b.id })),
        ),
      ),
      h(
        'div',
        { class: 'td-next-box' },
        h('h3', { text: t('NextTitle', 'What happens next') }),
        h(
          'ol',
          { class: 'td-next' },
          h('li', { text: b.whatsapp ? t('Next1Wa', "We've sent your confirmation by SMS and WhatsApp.") : t('Next1', "We've sent your confirmation by SMS.") }),
          h('li', { text: t('Next2', 'The dealer will call you the day before to confirm.') }),
          h('li', { text: t('Next3', 'Bring your driving licence on the day.') }),
        ),
      ),
      h(
        'div',
        { class: 'reserve-flow-actions' },
        h('a', {
          class: 'reserve-flow-btn', href: reserveUrl, text: t('ReserveCar', 'Reserve this car'), onClick: () => track('td_reserve_click', { model: b.model }),
        }),
        h('button', {
          type: 'button', class: 'reserve-flow-btn is-outline', text: t('MyBookings', 'My bookings'), onClick: () => go('bookings'),
        }),
      ),
    );
  };

  /* ---------------------------------------------------------------- my bookings */
  // a new booking at a booking's dealer: its pincode's list is looked up again on Car and place
  function sameDealer(b, mode) {
    S.dealerCode = b.dealerCode;
    S.mode = mode;
    S.time = '';
    if (!S.place?.dealers.some((d) => d.code === b.dealerCode)) {
      S.pincode = S.customer?.pincode || S.pincode;
      S.placeStatus = 'idle';
      S.place = null;
    }
    go('car');
  }
  let bookingsView = null;
  showBookings = () => {
    bookingsView = renderBookings(screens.bookings, {
      t,
      toast,
      announce,
      track,
      // a booking's car: its colour's picture (else its model's, else the default) and swatch
      carOf: (model, colour) => {
        const c = colourFind(colour);
        const img = c?.img || models.find((m) => m.name === model)?.img || content.carImg;
        return { src: img?.src || '', swatch: c?.swatch?.[0] || GREY };
      },
      getToken: () => token,
      colourLabel,
      firstName,
      bookings: () => S.bookings,
      onBookNew: () => { S.reviewing = false; go('car'); },
      onBookHome: (b) => {
        S.reviewing = false;
        S.model = modelOf(b.model).name;
        S.colour = keepColour(b.colour);
        sameDealer(b, 'home');
      },
      onBookOtherModel: (b) => {
        S.reviewing = false;
        S.model = (models.find((m) => m.name !== b.model) || models[0]).name;
        S.colour = coloursOf(S.model)[0]?.name || S.colour;
        sameDealer(b, b.mode);
      },
      onSessionExpired: () => {
        resetVerify();
        go('verify');
      },
    });
  };

  /* ---------------------------------------------------------------- the main button */
  refreshCta = () => {
    const { step } = S;
    let label = '';
    if (step === 'verify') {
      if (otpMain.mode === 'phone') label = t('GetOtp', 'Get OTP');
      else if (otpMain.mode === 'code') label = t('VerifyCode', 'Verify OTP');
      else label = t('Continue', 'Continue');
    } else if (step === 'car' || step === 'time') {
      label = S.reviewing ? t('SaveReview', 'Save and review') : t('Continue', 'Continue');
    } else if (step === 'confirm') {
      if (!reverifyBox.hidden && otpConfirm) label = otpConfirm.mode === 'code' ? t('VerifyAndBook', 'Verify and book') : t('GetOtp', 'Get OTP');
      else label = t('Book', 'Book test drive');
    }
    cta.hidden = !label;
    ctaBtn.textContent = label;
    ctaBtn.disabled = step === 'verify' && otpMain.mode === 'done' && !S.customer;
    ctaSummary.hidden = step === 'verify';
    if (legalNote) legalNote.hidden = step !== 'verify' && step !== 'confirm';
  };

  async function primary() {
    const { step } = S;
    if (step === 'verify') {
      if (otpMain.mode !== 'done') { otpMain.primary(); return; }
      if (S.customer?.exists) { go(ready.bookings() ? 'bookings' : 'car'); return; }
      checkName(first);
      checkName(last);
      checkEmail();
      if (!focusFirstInvalid(detailsBox)) return;
      track('td_details_completed', {});
      go(S.reviewing && ready.confirm() ? 'confirm' : 'car');
      return;
    }
    if (step === 'car') {
      if (!dealer()) {
        if (pincodeProblem(pin.input.value)) pin.setError(pinMessage());
        if (S.placeStatus === 'loading') return;
        if (!focusFirstInvalid(screens.car)) return;
        focusInto(placeBox.querySelector('button'), placeBox);
        announce(t('NeedShowroom', 'Choose a showroom to continue.'));
        return;
      }
      if (S.mode === 'home' && !dealer().homeTestDrive) S.mode = 'showroom';
      // back to Confirm only when the chosen slot still fits this dealer and place
      if (S.reviewing && ready.confirm()) { go('confirm'); return; }
      go('time');
      return;
    }
    if (step === 'time') {
      if (!picker || !picker.validate()) { picker?.focus(); return; }
      if (S.mode === 'home') {
        addressLines.forEach(checkLine);
        if (!focusFirstInvalid(addressBox)) return;
      }
      go('confirm');
      return;
    }
    if (step === 'confirm') {
      if (!reverifyBox.hidden && otpConfirm && !token) { otpConfirm.primary(); return; }
      book();
    }
  }
  ctaBtn.addEventListener('click', primary);

  /* ---------------------------------------------------------------- navigation */
  let pushed = 0;
  function renderProgress() {
    const at = FLOW.indexOf(S.step);
    progressNav.hidden = S.step === 'success' || S.step === 'bookings';
    pageTitle.hidden = progressNav.hidden;
    if (at >= 0) {
      progressCount.textContent = t('StepCount', 'Step {n} of {total} · {name}', { n: at + 1, total: FLOW.length, name: stepNames[S.step] });
    }
    // a numbered circle per step, joined by a line: done (a tick, and a way back), current, next
    progress.replaceChildren(...FLOW.map((step, i) => {
      const done = i < at && ready[step]();
      const state = (done && 'is-done') || (i === at && 'is-current') || (i < at ? 'is-past' : 'is-next');
      const parts = [
        h('span', { class: 'td-progress-dot', 'aria-hidden': 'true' }, h('span', { class: 'td-progress-num', text: String(i + 1) })),
        h('span', { class: 'td-progress-name', text: stepNames[step] }),
        done ? h('span', { class: 'td-sr', text: ` (${t('StepDone', 'done')})` }) : null,
      ];
      const inner = done
        ? h('button', {
          type: 'button', class: 'td-progress-item td-progress-btn', title: t('GoToStep', 'Go back to {step}', { step: stepNames[step] }), onClick: () => go(step),
        }, parts)
        : h('span', { class: 'td-progress-item' }, parts);
      return h('li', {
        class: `td-progress-step ${state}`,
        'aria-current': i === at ? 'step' : undefined,
      }, inner);
    }));
  }
  function renderBack() {
    const prev = prevOf(S.step);
    const show = ['car', 'time', 'confirm'].includes(S.step) && prev;
    backBtn.hidden = !show;
    // the visible words stay "Go back"; the name also says where to (and starts with them)
    if (show) backBtn.setAttribute('aria-label', t('BackTo', 'Go back to {step}', { step: stepNames[prev].toLowerCase() }));
  }

  let navSeq = 0;
  go = async (want, { push = true, replace = false } = {}) => {
    const step = nearestReady(want);
    const from = S.step;
    navSeq += 1;
    const nav = navSeq;
    otpMain.stop();
    otpConfirm?.stop();
    if (from !== step) {
      const oldScreen = screens[from];
      // the step never waits on its animation (a throttled tab can stall it)
      await Promise.race([leave(oldScreen), new Promise((r) => { setTimeout(r, 450); })]);
      if (nav !== navSeq) return; // a newer step change has taken over
      oldScreen.getAnimations?.().forEach((anim) => anim.cancel());
      oldScreen.hidden = true;
    }
    // leaving a later step for Verify: verify the number again (everything entered stays)
    if (step === 'verify' && from !== 'verify' && S.verified) askToVerifyAgain();
    S.step = step;
    block.dataset.step = step;
    // "Save and review" lasts until Confirm is reached again
    if (step !== 'car' && step !== 'time' && step !== 'verify') S.reviewing = false;
    if (step === 'car') renderCar();
    if (step === 'time') renderTime();
    if (step === 'confirm') renderConfirm();
    if (step === 'success') renderSuccess();
    if (step === 'bookings') showBookings();
    const screen = screens[step];
    screen.getAnimations?.().forEach((anim) => anim.cancel());
    screen.hidden = false;
    reveal([...screen.children].filter((c) => !c.hidden), { stagger: 0.05 });
    renderProgress();
    renderBack();
    refreshCta();
    refreshSummary();
    if (push && from !== step) {
      pushed += 1;
      const entry = { td: step, n: pushed };
      if (replace) window.history.replaceState(entry, '');
      else window.history.pushState(entry, '');
    }
    const title = (step === 'bookings' ? bookingsView?.heading : null) || screen.querySelector('.td-step-title');
    title?.focus({ preventScroll: true });
    // a new step starts at its top
    if (panel && panel.getBoundingClientRect().top < 0) panel.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    const n = FLOW.indexOf(step);
    announce(n >= 0
      ? t('StepAnnounce', 'Step {n} of 4: {name}', { n: n + 1, name: stepNames[step] })
      : stepNames[step]);
  };

  backBtn.addEventListener('click', () => {
    const prev = prevOf(S.step);
    track('td_back', { from: S.step, to: prev });
    if (window.history.state?.td && pushed > 0) window.history.back();
    else go(prev);
  });
  window.addEventListener('popstate', (e) => {
    const step = e.state?.td;
    if (!step) {
      if (S.step !== 'verify') go('verify', { push: false });
      return;
    }
    // never back into a spent booking
    const target = S.step === 'success' && step === 'confirm' ? 'car' : step;
    track('td_back', { from: S.step, to: target });
    go(target, { push: false });
  });

  /* ---------------------------------------------------------------- mount */
  panel = h(
    'div',
    { class: 'reserve-flow-panel td-panel-col' },
    h('div', { class: 'td-top' }, pageTitle, progressNav),
    ...Object.values(screens),
    cta,
    ...(legalNote ? [legalNote] : []),
  );
  block.classList.add('reserve-flow');
  block.replaceChildren(media, panel, live, toastEl);
  block.dataset.step = 'verify';
  S.pincode = store.getLocal('td-pincode');
  glitchButtons(block, '.reserve-flow-btn');
  renderCar(false);
  renderProgress();
  renderBack();
  refreshCta();
  refreshSummary();
  window.history.replaceState({ ...(window.history.state || {}), td: 'verify', n: 0 }, '');
  track('td_view', { models: models.length, mock: isMock(), mockOtp: isMockOtp() });
}
