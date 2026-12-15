/*
 * Test Drive, style Visit: "Book a slot" at an Experience Centre, four steps on one screen.
 *   1. Which centre suits you?  the centres as radio cards; the block's image on the right
 *   2. When works for you?      a date, then the day's slots; the centre on a map on the right
 *   3. Tell us about you        first and last name, email (optional), +91 mobile
 *   4. Check your booking       the choices, then Confirm booking
 *   then "See you at the centre": the booking ID, Add to calendar and Done
 * Block fields used: Heading and intro (the heading: its first line dark, the rest grey), Car
 * image (the centre photo on step 1) and Data-protection notice (steps 3 and 4). Each centre is a
 * Test Drive Option of type Centre: Name (the city), Hint line (its card's line), Centre name,
 * Address and Location ("lat, lng", for the map).
 * Bookings are a demo for now (see submitBooking): nothing is sent, the ID is made here.
 */

import { createOptimizedPicture } from '../../scripts/aem.js';
import { moveInstrumentation } from '../../scripts/scripts.js';
import {
  h, uid, cleanName, nameProblem, NAME_MAX, emailProblem, cleanPhone, phoneProblem, formatPhone,
  time12, isoDate, bookable,
} from './test-drive-utils.js';

const STEPS = [
  { title: 'Which centre suits you?', next: 'Continue' },
  { title: 'When works for you?', next: 'Continue' },
  { title: 'Tell us about you', next: 'Review booking' },
  { title: 'Check your booking', next: 'Confirm booking' },
];
// the slots: every 30 minutes from 10:00 to 16:30, for the next DAYS days
const FIRST_SLOT = 10 * 60;
const LAST_SLOT = 16 * 60 + 30;
const SLOT_MIN = 30;
const DAYS = 30;
// the demo marks about one slot in this many as already booked (the same ones every time)
const DEMO_BOOKED = 7;
const MODAL_OPEN = 'is-modal-open'; // pauses the section snap (scripts/section-snap.js)
const MESSAGES = {
  centre: 'Pick a centre to continue.',
  date: 'Pick a date.',
  time: 'Pick a time slot.',
  first: 'Enter your first name (letters only, at least 2).',
  last: 'Enter your last name (letters only, at least 2).',
  email: 'Enter a valid email address, or leave it empty.',
  phone: 'Enter a 10-digit mobile number starting with 6, 7, 8 or 9.',
};

const text = (cell) => (cell?.textContent || '').trim();
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (minutes) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

/** "Saturday, 7 November 2026, 11:30 AM" */
function longWhen(date, time) {
  const day = new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
  return time ? `${day}, ${time12(time)}` : day;
}

/** "28.4372, 77.1015" as a position, or null. */
function readLocation(value) {
  const [lat, lng] = String(value || '').split(',').map((n) => parseFloat(n));
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

/** The block's fields and its centres. */
function readBlock(block) {
  const fieldRows = [];
  const centres = [];
  [...block.children].forEach((row) => {
    const cells = [...row.children];
    if (cells.length > 2 && text(cells[0]).toLowerCase() === 'test-drive-option') cells.shift();
    if (cells.length < 2) {
      fieldRows.push(row);
      return;
    }
    if (text(cells[0]).toLowerCase() !== 'centre') return;
    const city = text(cells[1]);
    if (!city) return;
    centres.push({
      row,
      city,
      line: text(cells[6]),
      name: text(cells[7]) || `${city} Experience Centre`,
      address: text(cells[8]),
      position: readLocation(text(cells[9])),
    });
  });
  const cell = (row) => row?.firstElementChild || row;
  return {
    heading: cell(fieldRows[0]),
    image: fieldRows.map((r) => r.querySelector('img')).find(Boolean) || null,
    legal: cell(fieldRows[5]),
    centres,
  };
}

/** The demo's booked slots: the same ones for a centre and day every time. */
function demoBooked(city, date, time) {
  const key = `${city}|${date}|${time}`;
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) % 9973;
  return hash % DEMO_BOOKED === 0;
}

/** A day's slots for a centre: { time, open }. */
function slotsFor(centre, date) {
  const slots = [];
  for (let m = FIRST_SLOT; m <= LAST_SLOT; m += SLOT_MIN) {
    const time = hhmm(m);
    slots.push({ time, open: bookable(date, time) && !demoBooked(centre.city, date, time) });
  }
  return slots;
}

/**
 * Sends the booking. A demo for now: nothing is sent and the booking ID is made here. Swap this
 * for the booking service's call once there is one (it gets the same details).
 * @returns {Promise<{id: string}>}
 */
async function submitBooking() {
  const n = Math.floor(10000000 + Math.random() * 90000000);
  return { id: `JSW-XC-${n}` };
}

/** An .ics file for the visit (one hour, India time). */
function calendarFile(booking) {
  const { centre, date, time } = booking;
  const [y, mo, d] = date.split('-');
  const [hh, mm] = time.split(':').map(Number);
  const start = `${y}${mo}${d}T${pad(hh)}${pad(mm)}00`;
  const end = `${y}${mo}${d}T${pad(hh + 1)}${pad(mm)}00`;
  const esc = (s) => String(s).replace(/([,;\\])/g, '\\$1');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//JSW Motors//Experience Centre//EN',
    'BEGIN:VEVENT',
    `UID:${booking.id}@jswmotors.com`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}`,
    `DTSTART;TZID=Asia/Kolkata:${start}`,
    `DTEND;TZID=Asia/Kolkata:${end}`,
    `SUMMARY:${esc(`Visit: ${centre.name}`)}`,
    `LOCATION:${esc([centre.name, centre.address].filter(Boolean).join(', '))}`,
    `DESCRIPTION:${esc(`Booking ID ${booking.id}`)}`,
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return new Blob([`${lines.join('\r\n')}\r\n`], { type: 'text/calendar' });
}

/**
 * @param {Element} block the Test Drive block, style Visit
 */
export default function decorateVisit(block) {
  const editing = !!document.querySelector('[data-aue-resource]');
  const {
    heading, image, legal, centres,
  } = readBlock(block);

  const state = {
    step: 0, centre: -1, date: '', time: '', first: '', last: '', email: '', phone: '',
  };

  // ---- the left column ----
  const head = h('div', { class: 'tv-head' });
  if (heading) {
    const lines = [...heading.querySelectorAll('h1, h2, h3, h4, h5, h6, p')]
      .map((el) => el.textContent.trim()).filter(Boolean);
    const title = h('h2', { class: 'tv-title' }, h('span', { class: 'tv-title-main', text: lines[0] || '' }));
    lines.slice(1).forEach((line) => title.append(h('span', { class: 'tv-title-sub', text: line })));
    head.append(title);
    moveInstrumentation(heading, head);
  }

  const stepTitleId = uid('tv-step');
  const stepTitle = h('h3', { class: 'tv-step-title', id: stepTitleId, tabindex: '-1' });
  const counter = h('p', { class: 'tv-count' });
  const stepHead = h('div', { class: 'tv-step-head' }, stepTitle, counter);
  const error = h('p', { class: 'tv-error', role: 'alert' });

  // 1. the centres
  const centreName = uid('tv-centre');
  const centreList = h('div', { class: 'tv-centres', role: 'radiogroup', 'aria-labelledby': stepTitleId });
  const centreInputs = centres.map((centre, i) => {
    const input = h('input', {
      type: 'radio', name: centreName, value: String(i), class: 'tv-radio-input',
    });
    const card = h(
      'label',
      { class: 'tv-centre' },
      input,
      h('span', { class: 'tv-centre-text' }, h('span', { class: 'tv-centre-city', text: centre.city }), centre.line ? h('span', { class: 'tv-centre-line', text: centre.line }) : null),
      h('span', { class: 'tv-radio', 'aria-hidden': 'true' }),
    );
    moveInstrumentation(centre.row, card);
    centreList.append(card);
    return input;
  });

  // 2. the date and slots
  const dateId = uid('tv-date');
  const dateInput = h('input', {
    type: 'date', id: dateId, class: 'tv-input tv-date', required: true,
  });
  const slotsLabelId = uid('tv-slots');
  const slotList = h('div', { class: 'tv-slots', role: 'radiogroup', 'aria-labelledby': slotsLabelId });
  const whenStep = h(
    'div',
    { class: 'tv-fields' },
    h('label', { class: 'tv-label', for: dateId, text: 'Date' }),
    dateInput,
    h('p', { class: 'tv-label', id: slotsLabelId, text: 'Available slots' }),
    slotList,
  );

  // 3. the details
  const field = (name, label, attrs = {}) => {
    const id = uid(`tv-${name}`);
    const input = h('input', {
      id, name, class: 'tv-input', placeholder: label, 'aria-label': label.replace('*', ''), ...attrs,
    });
    return { id, input, wrap: h('div', { class: `tv-field tv-field-${name}` }, input) };
  };
  const first = field('first', 'First Name*', { autocomplete: 'given-name', maxlength: String(NAME_MAX), required: true });
  const last = field('last', 'Last Name*', { autocomplete: 'family-name', maxlength: String(NAME_MAX), required: true });
  const email = field('email', 'Email Address', { type: 'email', autocomplete: 'email', inputmode: 'email' });
  const phone = field('phone', 'Mobile Number*', {
    type: 'tel', autocomplete: 'tel-national', inputmode: 'numeric', maxlength: '11', required: true,
  });
  phone.wrap.prepend(h('span', { class: 'tv-prefix', text: '+91', 'aria-hidden': 'true' }));
  const detailsStep = h('div', { class: 'tv-details' }, first.wrap, last.wrap, email.wrap, phone.wrap);

  // 4. the check
  const review = h('dl', { class: 'tv-review' });

  const panes = [centreList, whenStep, detailsStep, review].map((el, i) => h('div', { class: 'tv-pane', dataset: { step: String(i) } }, el));
  const legalEl = legal && text(legal) ? h('div', { class: 'tv-legal' }) : null;
  if (legalEl) {
    legalEl.append(...legal.childNodes);
    moveInstrumentation(legal, legalEl);
  }
  const back = h('button', { type: 'button', class: 'tv-button tv-back', text: 'Back' });
  const next = h('button', { type: 'submit', class: 'tv-button tv-next' });
  const actions = h('div', { class: 'tv-actions' }, back, next);
  const form = h('form', { class: 'tv-form', novalidate: true }, stepHead, ...panes, error, legalEl, actions);
  const main = h('div', { class: 'tv-main' }, head, form);

  // ---- the right column: the centre photo (step 1), then the map ----
  const photo = h('div', { class: 'tv-photo' });
  if (image) {
    photo.append(createOptimizedPicture(image.getAttribute('src'), image.getAttribute('alt') || '', false, [{ media: '(min-width: 900px)', width: '1200' }, { width: '750' }]));
  }
  const map = h('div', { class: 'tv-map' });
  const pinName = h('strong', { class: 'tv-pin-name' });
  const pinAddress = h('span', { class: 'tv-pin-address' });
  map.append(h('div', { class: 'tv-pin', 'aria-hidden': 'true' }, h('span', { class: 'tv-pin-label' }, pinName, pinAddress), h('span', { class: 'tv-pin-dot' })));
  const aside = h('div', { class: 'tv-aside' }, photo, map);

  // ---- the confirmation ----
  const doneTitleId = uid('tv-done');
  const doneText = h('p', { class: 'tv-done-text' });
  const doneId = h('p', { class: 'tv-done-id' });
  const doneList = h('dl', { class: 'tv-review tv-done-review' });
  const calendar = h('button', { type: 'button', class: 'tv-button tv-back', text: 'Add to calendar' });
  const finish = h('button', { type: 'button', class: 'tv-button tv-next', text: 'Done' });
  const dialog = h(
    'dialog',
    { class: 'tv-done', 'aria-labelledby': doneTitleId },
    h('h3', { class: 'tv-done-title', id: doneTitleId, text: 'See you at the centre' }),
    doneText,
    doneId,
    doneList,
    h('div', { class: 'tv-actions' }, calendar, finish),
  );

  block.replaceChildren(main, aside, dialog);
  block.classList.add('is-ready');

  // ---- behaviour ----
  let mover = null;
  let mapStarted = false;
  const centre = () => centres[state.centre];

  const showCentreOnMap = () => {
    const c = centre();
    if (!c) return;
    pinName.textContent = c.name;
    pinAddress.textContent = c.address;
    if (mover && c.position) mover.moveTo(c.position);
    if (!mapStarted && c.position && !editing) {
      mapStarted = true;
      import('../map/map.js').then(({ showPlace }) => showPlace(map, c.position)).then((m) => {
        mover = m;
        block.classList.toggle('has-map', !!m);
        if (m && centre()?.position) m.moveTo(centre().position);
      }).catch(() => {});
    }
  };

  const today = isoDate(new Date());
  const lastDay = isoDate(new Date(Date.now() + (DAYS - 1) * 86400000));
  dateInput.min = today;
  dateInput.max = lastDay;

  const renderSlots = () => {
    slotList.replaceChildren();
    const c = centre();
    if (!c || !state.date) return;
    const name = uid('tv-slot');
    slotsFor(c, state.date).forEach(({ time, open }) => {
      const input = h('input', {
        type: 'radio', name, value: time, class: 'tv-radio-input', disabled: !open, checked: open && time === state.time,
      });
      input.addEventListener('change', () => {
        state.time = time;
        error.textContent = '';
      });
      slotList.append(h('label', { class: 'tv-slot' }, input, h('span', { text: time12(time) })));
    });
    if (!slotsFor(c, state.date).some((s) => s.time === state.time && s.open)) state.time = '';
  };

  // the first day with an open slot, from today
  const firstOpenDay = () => {
    for (let i = 0; i < DAYS; i += 1) {
      const date = isoDate(new Date(Date.now() + i * 86400000));
      if (slotsFor(centre(), date).some((s) => s.open)) return date;
    }
    return today;
  };

  const renderReview = (list) => {
    const c = centre();
    const rows = [
      ['Centre', [c?.name, c?.address].filter(Boolean).join(', ')],
      ['Date and time', state.date && state.time ? longWhen(state.date, state.time) : ''],
      ['Name', `${state.first} ${state.last}`.trim()],
      ['Contact', [`+91 ${formatPhone(state.phone)}`, state.email].filter(Boolean).join(', ')],
    ];
    list.replaceChildren(...rows.flatMap(([dt, dd]) => [h('dt', { text: dt }), h('dd', { text: dd })]));
  };

  const show = (step, focus = true) => {
    state.step = step;
    block.dataset.step = String(step + 1);
    stepTitle.textContent = STEPS[step].title;
    counter.replaceChildren(h('strong', { text: String(step + 1) }), `/${STEPS.length}`);
    counter.setAttribute('aria-label', `Step ${step + 1} of ${STEPS.length}`);
    panes.forEach((pane, i) => {
      pane.hidden = i !== step;
    });
    back.hidden = step === 0;
    next.textContent = STEPS[step].next;
    if (legalEl) legalEl.hidden = step < 2;
    error.textContent = '';
    if (step >= 1) showCentreOnMap();
    if (step === 1) {
      if (!state.date) state.date = firstOpenDay();
      dateInput.value = state.date;
      renderSlots();
    }
    if (step === 3) renderReview(review);
    if (focus) stepTitle.focus({ preventScroll: true });
  };

  // the step's checks: the first problem's message and its field, or null
  const problem = () => {
    if (state.step === 0 && state.centre < 0) return ['centre', centreInputs[0]];
    if (state.step === 1) {
      if (!state.date) return ['date', dateInput];
      if (!state.time) return ['time', slotList.querySelector('input:not(:disabled)')];
    }
    if (state.step === 2) {
      state.first = cleanName(first.input.value);
      state.last = cleanName(last.input.value);
      state.email = email.input.value.trim();
      state.phone = cleanPhone(phone.input.value);
      if (nameProblem(state.first)) return ['first', first.input];
      if (nameProblem(state.last)) return ['last', last.input];
      if (state.email && emailProblem(state.email)) return ['email', email.input];
      if (phoneProblem(state.phone)) return ['phone', phone.input];
    }
    return null;
  };

  const mark = (input, bad) => {
    if (bad) input?.setAttribute('aria-invalid', 'true');
    else input?.removeAttribute('aria-invalid');
  };

  const confirm = async () => {
    next.disabled = true;
    const booking = await submitBooking({ ...state, centre: centre() });
    next.disabled = false;
    const record = {
      id: booking.id, centre: centre(), date: state.date, time: state.time,
    };
    doneText.textContent = state.email
      ? `Confirmation sent to ${state.email}.`
      : `Confirmation sent to +91 ${formatPhone(state.phone)}.`;
    doneId.textContent = `Booking ID ${booking.id}.`;
    renderReview(doneList);
    // the confirmation shows the centre and the time only
    [...doneList.children].slice(4).forEach((el) => el.remove());
    calendar.onclick = () => {
      const url = URL.createObjectURL(calendarFile(record));
      const a = h('a', { href: url, download: `${booking.id}.ics` });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    document.documentElement.classList.add(MODAL_OPEN);
    dialog.showModal();
    finish.focus();
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    [first.input, last.input, email.input, phone.input, dateInput].forEach((i) => mark(i, false));
    const found = problem();
    if (found) {
      const [key, input] = found;
      error.textContent = MESSAGES[key];
      mark(input, true);
      input?.focus();
      return;
    }
    if (state.step < STEPS.length - 1) show(state.step + 1);
    else confirm();
  });
  back.addEventListener('click', () => show(Math.max(0, state.step - 1)));

  centreInputs.forEach((input, i) => input.addEventListener('change', () => {
    if (state.centre !== i) {
      state.centre = i;
      state.date = '';
      state.time = '';
    }
    error.textContent = '';
  }));
  dateInput.addEventListener('change', () => {
    const { value } = dateInput;
    state.date = value && value >= today && value <= lastDay ? value : '';
    renderSlots();
    error.textContent = '';
  });
  phone.input.addEventListener('input', () => {
    const digits = cleanPhone(phone.input.value);
    if (digits !== phone.input.value.replace(/\s/g, '')) phone.input.value = digits;
  });

  // Done (or Escape): close, and start again from the first step
  const reset = () => {
    document.documentElement.classList.remove(MODAL_OPEN);
    Object.assign(state, {
      centre: -1, date: '', time: '', first: '', last: '', email: '', phone: '',
    });
    form.reset();
    show(0);
  };
  finish.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', reset);

  show(0, false);
}
