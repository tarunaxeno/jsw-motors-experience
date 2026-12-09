/*
 * My bookings: Upcoming | Past | Cancelled tabs (a tablist: arrows, Home, End), each with its
 * cards and a count. Reschedule and Cancel open a panel inside an upcoming card (one at a time;
 * Escape closes it). Within 2 hours of the slot neither is offered: the dealer's number is shown
 * instead. Book a new test drive stays under the tabs, whichever is open.
 */

import { reveal, shake } from '../reserve-flow/reserve-motion.js';
import api from './test-drive-api.js';
import createPicker from './test-drive-picker.js';
import {
  h, uid, focusInto, addressLine, formatWhen, slotDate, TWO_HOURS,
} from './test-drive-utils.js';

export const LIMIT = 3;
// online reschedules per booking (the server decides; this is what the card counts down)
export const MAX_RESCHEDULES = 2;
export const isUpcoming = (b) => b.status === 'upcoming' && slotDate(b.date, b.time) > new Date();
const locked = (b) => slotDate(b.date, b.time) - Date.now() < TWO_HOURS;

/**
 * @param {HTMLElement} root the screen
 * @param {object} ctx
 */
export default function renderBookings(root, ctx) {
  const {
    t, toast, announce, track, carOf, getToken,
  } = ctx;
  let openPanel = null; // { card, button, panel }

  const limitId = uid('limit');
  const tabsId = uid('bookings');
  let tab = 'upcoming'; // the open tab, kept across re-renders
  const heading = h('h2', { class: 'td-step-title', tabindex: '-1', text: t('Hi', 'Hi {name}', { name: ctx.firstName() || '' }).trim() });

  const phoneLink = (dealer) => (dealer?.phone
    ? h('a', { href: `tel:${dealer.phone.replace(/\s/g, '')}`, text: dealer.phone })
    : t('YourDealer', 'your dealer'));
  const callLine = (b, key, fallback) => {
    // {dealer} and {phone} are left in by t() and filled with a name and a tel: link
    const parts = t(key, fallback).split(/(\{dealer\}|\{phone\})/);
    return h('p', { class: 'td-note' }, parts.map((p) => {
      if (p === '{dealer}') return b.dealer?.name || t('YourDealer', 'your dealer');
      if (p === '{phone}') return phoneLink(b.dealer);
      return p;
    }));
  };

  const closePanel = (focusButton = true) => {
    if (!openPanel) return;
    const { button, panel } = openPanel;
    panel.remove();
    button.setAttribute('aria-expanded', 'false');
    openPanel = null;
    if (focusButton) button.focus();
  };

  const statusChip = (b) => {
    let key = 'upcoming';
    if (b.status === 'cancelled') key = 'cancelled';
    else if (b.status === 'completed' || (b.status === 'upcoming' && !isUpcoming(b))) key = 'completed';
    else if (locked(b)) key = 'soon';
    const label = {
      upcoming: t('StatusUpcoming', 'Upcoming'),
      soon: t('StatusSoon', 'Starting soon'),
      cancelled: t('StatusCancelled', 'Cancelled'),
      completed: t('StatusCompleted', 'Completed'),
    }[key];
    return h('span', { class: `td-chip td-chip-${key}`, text: label });
  };

  // a home drive's address (not the words "At home"); a showroom by name
  const place = (b) => (b.mode === 'home'
    ? addressLine(b.address) || t('AtHome', 'At home')
    : b.dealer?.name || b.dealerCode);

  // eslint-disable-next-line no-use-before-define
  const rerender = (changedId, focus = true) => render(changedId, focus);

  const sessionEnded = (panel) => {
    panel.querySelector('.td-panel-error')?.remove();
    panel.append(h(
      'div',
      { class: 'td-panel-error' },
      h('p', { class: 'td-error', text: t('SessionEnded', 'Your session has ended. Verify your number again to make changes.') }),
      h('button', {
        type: 'button', class: 'reserve-flow-btn is-outline', text: t('VerifyAgain', 'Verify again'), onClick: ctx.onSessionExpired,
      }),
    ));
  };
  const panelError = (panel, msg, again) => {
    panel.querySelector('.td-panel-error')?.remove();
    const box = h('div', { class: 'td-panel-error' }, h('p', { class: 'td-error', text: msg }));
    if (again) {
      box.append(h('button', {
        type: 'button', class: 'reserve-flow-btn is-outline', text: t('TryAgain', 'Try again'), onClick: again,
      }));
    }
    panel.append(box);
    shake(box);
    announce(msg);
  };

  function reschedulePanel(b, others) {
    const panel = h('div', { class: 'td-panel', id: uid('panel') });
    if ((b.reschedules || 0) >= MAX_RESCHEDULES) {
      panel.append(callLine(b, 'RescheduleLimit', "You've moved this test drive twice already. To change it again, call {dealer} on {phone}."));
      return panel;
    }
    // opens on the booking's own day, so its slot shows as "Current"
    const picker = createPicker({
      t,
      dealerCode: b.dealerCode,
      mode: b.mode,
      value: { date: b.date },
      current: { date: b.date, time: b.time },
      others,
    });
    const save = h('button', { type: 'button', class: 'reserve-flow-btn', text: t('MoveIt', 'Move my test drive') });
    const keep = h('button', {
      type: 'button', class: 'reserve-flow-btn is-outline', text: t('KeepTime', 'Keep current time'), onClick: () => closePanel(),
    });
    async function submit() {
      if (!picker.validate()) { picker.focus(); return; }
      const { date, time } = picker.value;
      save.setAttribute('aria-busy', 'true');
      save.disabled = true;
      const res = await api('booking-reschedule', {
        token: getToken(), bookingId: b.id, date, time,
      });
      save.removeAttribute('aria-busy');
      save.disabled = false;
      if (!res.ok) {
        if (res.code === 'TOKEN_EXPIRED' || res.code === 'TOKEN_INVALID') { sessionEnded(panel); return; }
        if (res.code === 'NETWORK') { panelError(panel, t('Network', "We couldn't reach our service. Check your connection; nothing you entered is lost."), submit); return; }
        if (res.code === 'SLOT_TAKEN') { panelError(panel, t('SlotGone', 'That time has just been taken. Pick another.')); picker.load(); return; }
        if (res.code === 'TOO_LATE') { panel.replaceChildren(callLine(b, 'TooLate', "It's less than 2 hours to go, so it can't be changed online. Call {dealer} on {phone}.")); return; }
        if (res.code === 'RESCHEDULE_LIMIT') { panel.replaceChildren(callLine(b, 'RescheduleLimit', "You've moved this test drive twice already. To change it again, call {dealer} on {phone}.")); return; }
        panelError(panel, t('ChangeFailed', "We couldn't make that change. Try again."), submit);
        return;
      }
      Object.assign(b, res.data);
      track('td_reschedule', { n: b.reschedules });
      openPanel = null;
      toast(t('Moved', 'Moved to {when}', { when: formatWhen(b.date, b.time) }));
      rerender(b.id);
    }
    save.addEventListener('click', submit);
    panel.append(
      h('p', { class: 'reserve-flow-label td-panel-title', text: t('RescheduleTitle', 'Pick a new time') }),
      picker.el,
      h('div', { class: 'reserve-flow-actions' }, save, keep),
    );
    picker.load();
    return panel;
  }

  function cancelPanel(b, switchToReschedule) {
    const panel = h('div', { class: 'td-panel', id: uid('panel') });
    const name = uid('reason');
    const reasons = [
      ['time', t('ReasonTime', "The time doesn't work any more")],
      ['bought', t('ReasonBought', 'I bought another car')],
      ['far', t('ReasonFar', 'The showroom is too far')],
      ['model', t('ReasonModel', 'I want a different model')],
      ['plans', t('ReasonPlans', 'My plans changed')],
      ['other', t('ReasonOther', 'Something else')],
    ];
    const errId = uid('reason-err');
    const err = h('p', { id: errId, class: 'td-error', hidden: true });
    const noteId = uid('note');
    const noteErrId = uid('note-err');
    const note = h('textarea', {
      id: noteId, class: 'td-textarea', rows: '3', maxlength: '300', 'aria-describedby': noteErrId,
    });
    const noteErr = h('p', { id: noteErrId, class: 'td-error', hidden: true });
    const noteField = h(
      'div',
      { class: 'td-field', hidden: true },
      h('label', { for: noteId, class: 'reserve-flow-label', text: t('ReasonTell', 'Tell us a little more') }),
      note,
      noteErr,
    );
    const offer = h('div', { class: 'td-offer', hidden: true, 'aria-live': 'polite' });
    const offerFor = (key) => {
      if (key === 'time' && (b.reschedules || 0) < MAX_RESCHEDULES) {
        return [t('OfferTime', 'You can move it to another time instead.'), t('RescheduleInstead', 'Reschedule instead'), () => {
          track('td_cancel_saved', { via: 'reschedule' });
          switchToReschedule();
        }];
      }
      if (key === 'far' && b.dealer?.homeTestDrive) {
        return [t('OfferHome', 'We can bring the car to you instead.'), t('BookHome', 'Book a home test drive'), () => {
          track('td_cancel_saved', { via: 'home' });
          ctx.onBookHome(b);
        }];
      }
      if (key === 'model') {
        return [t('OfferModel', 'Try another model at the same showroom.'), t('BookOther', 'Book a different model'), () => {
          track('td_cancel_saved', { via: 'model' });
          ctx.onBookOtherModel(b);
        }];
      }
      return null;
    };
    const group = h(
      'fieldset',
      { class: 'td-group td-reasons', 'aria-describedby': errId },
      h('legend', { class: 'reserve-flow-label', text: t('ReasonLegend', 'Why are you cancelling?') }),
      reasons.map(([value, label]) => {
        const id = uid('r');
        const input = h('input', {
          type: 'radio', name, id, value,
        });
        input.addEventListener('change', () => {
          err.hidden = true;
          group.removeAttribute('aria-invalid');
          noteField.hidden = value !== 'other';
          if (value === 'other') reveal([noteField]);
          const o = offerFor(value);
          offer.hidden = !o;
          if (o) {
            offer.replaceChildren(
              h('p', { text: o[0] }),
              h('button', {
                type: 'button', class: 'reserve-flow-btn is-outline', text: o[1], onClick: o[2],
              }),
            );
            reveal([offer]);
          }
        });
        // the pre-reserve form's tick row, with a round mark (test-drive.css)
        return h(
          'label',
          { class: 'reserve-flow-consent td-check', for: id },
          input,
          h('span', { class: 'reserve-flow-check td-radio', 'aria-hidden': 'true' }),
          h('span', { class: 'reserve-flow-consent-text' }, h('span', { class: 'reserve-flow-consent-words', text: label })),
        );
      }),
      err,
    );
    const keep = h('button', {
      type: 'button',
      class: 'reserve-flow-btn',
      text: t('KeepBooking', 'Keep my booking'),
      onClick: () => { track('td_cancel_saved', { via: 'keep' }); closePanel(); },
    });
    const cancel = h('button', { type: 'button', class: 'reserve-flow-btn is-outline td-danger', text: t('CancelIt', 'Cancel test drive') });
    async function submit() {
      const reason = group.querySelector('input:checked')?.value;
      if (!reason) {
        err.textContent = t('ReasonRequired', 'Choose a reason.');
        err.hidden = false;
        group.setAttribute('aria-invalid', 'true');
        shake(err);
        focusInto(group.querySelector('input'));
        return;
      }
      if (reason === 'other' && note.value.trim().length < 5) {
        noteErr.textContent = t('ReasonShort', 'Tell us in a few words (at least 5 characters).');
        noteErr.hidden = false;
        note.setAttribute('aria-invalid', 'true');
        shake(noteErr);
        focusInto(note);
        return;
      }
      noteErr.hidden = true;
      note.removeAttribute('aria-invalid');
      cancel.setAttribute('aria-busy', 'true');
      cancel.disabled = true;
      const res = await api('booking-cancel', {
        token: getToken(), bookingId: b.id, reason, ...(reason === 'other' ? { note: note.value.trim() } : {}),
      });
      cancel.removeAttribute('aria-busy');
      cancel.disabled = false;
      if (!res.ok) {
        if (res.code === 'TOKEN_EXPIRED' || res.code === 'TOKEN_INVALID') { sessionEnded(panel); return; }
        if (res.code === 'TOO_LATE') { panel.replaceChildren(callLine(b, 'TooLate', "It's less than 2 hours to go, so it can't be changed online. Call {dealer} on {phone}.")); return; }
        panelError(panel, res.code === 'NETWORK'
          ? t('Network', "We couldn't reach our service. Check your connection; nothing you entered is lost.")
          : t('ChangeFailed', "We couldn't make that change. Try again."), submit);
        return;
      }
      Object.assign(b, res.data);
      track('td_cancel', { reason });
      openPanel = null;
      toast(t('Cancelled', 'Test drive cancelled'));
      rerender(b.id);
    }
    cancel.addEventListener('click', submit);
    panel.append(group, noteField, offer, h('div', { class: 'reserve-flow-actions' }, keep, cancel));
    return panel;
  }

  function card(b, others, actions) {
    // the booked colour's car, as on the pre-reserve page (its swatch when there's no picture)
    const { src, swatch } = carOf(b.model, b.colour);
    const car = h('div', { class: 'td-card-car', style: `--td-swatch: ${swatch}` }, src ? h('img', {
      src, alt: '', loading: 'lazy', width: '96', height: '64',
    }) : null);
    const body = h(
      'div',
      { class: 'td-card-body' },
      h('div', { class: 'td-card-top' }, h('h3', { class: 'td-card-title', text: [b.model, ctx.colourLabel(b.colour)].filter(Boolean).join(' · ') }), statusChip(b)),
      h('p', { class: 'td-card-when', text: formatWhen(b.date, b.time) }),
      h('p', { class: 'td-card-place', text: place(b) }),
      h('p', { class: 'td-card-id', text: t('BookingId', 'Booking ID {id}', { id: b.id }) }),
    );
    const el = h('li', { class: 'td-card', dataset: { id: b.id } }, car, body);
    if (!actions) return el;
    if (locked(b)) {
      el.append(callLine(b, 'CallDealer', 'Starting soon. To change it, call {dealer} on {phone}.'));
      return el;
    }
    // how many online moves are left, on the card (no need to tap to find out); none left: the
    // dealer's number shows here and Reschedule says why it can't (aria-disabled, focusable)
    const left = Math.max(0, MAX_RESCHEDULES - (b.reschedules || 0));
    const leftId = uid('left');
    let leftLine;
    if (left > 0) {
      leftLine = h('p', {
        id: leftId,
        class: 'td-card-left',
        text: left === 1
          ? t('RescheduleLeftOne', '1 reschedule left')
          : t('RescheduleLeft', '{n} reschedules left', { n: left }),
      });
    } else {
      leftLine = callLine(b, 'RescheduleLimit', "You've moved this test drive twice already. To change it again, call {dealer} on {phone}.");
      leftLine.id = leftId;
      leftLine.classList.add('td-card-left-none');
    }
    if (left > 0) body.append(leftLine);
    const resBtn = h('button', {
      type: 'button',
      class: 'reserve-flow-btn is-outline',
      'aria-expanded': left > 0 ? 'false' : undefined,
      'aria-disabled': left > 0 ? undefined : 'true',
      'aria-describedby': leftId,
      text: t('Reschedule', 'Reschedule'),
    });
    const canBtn = h('button', {
      type: 'button', class: 'reserve-flow-btn is-outline', 'aria-expanded': 'false', text: t('Cancel', 'Cancel'),
    });
    const open = (button, make) => {
      const same = openPanel?.button === button;
      closePanel(false);
      if (same) { button.focus(); return; }
      const panel = make();
      button.setAttribute('aria-controls', panel.id);
      button.setAttribute('aria-expanded', 'true');
      el.append(panel);
      openPanel = { card: el, button, panel };
      reveal([panel]);
      // the panel's first choice in view and focused (a reschedule's day strip, a reason)
      focusInto(panel.querySelector('input:not(:disabled), button'));
    };
    const openReschedule = () => {
      if (left <= 0) {
        announce(leftLine.textContent);
        return;
      }
      open(resBtn, () => reschedulePanel(b, others));
    };
    resBtn.addEventListener('click', openReschedule);
    canBtn.addEventListener('click', () => open(canBtn, () => cancelPanel(b, () => { closePanel(false); openReschedule(); })));
    el.append(h('div', { class: 'reserve-flow-actions td-card-actions' }, resBtn, canBtn));
    if (left <= 0) el.append(leftLine);
    return el;
  }

  function render(changedId, focus) {
    closePanel(false);
    const all = ctx.bookings();
    const when = (x) => slotDate(x.date, x.time);
    const up = all.filter(isUpcoming).sort((x, y) => when(x) - when(y));
    // past: done, or an upcoming one whose time has gone; latest first
    const past = all.filter((b) => b.status !== 'cancelled' && !isUpcoming(b)).sort((x, y) => when(y) - when(x));
    const cancelled = all.filter((b) => b.status === 'cancelled').sort((x, y) => when(y) - when(x));
    const others = (b) => up.filter((x) => x.id !== b.id)
      .map((x) => ({ date: x.date, time: x.time }));
    const full = up.length >= LIMIT;
    const book = h('button', {
      type: 'button',
      class: 'reserve-flow-btn',
      text: t('BookNew', 'Book a new test drive'),
      'aria-disabled': full ? 'true' : undefined,
      'aria-describedby': full ? limitId : undefined,
      onClick: () => {
        if (full) { announce(t('LimitReached', 'You can have up to 3 upcoming test drives. Cancel one to book another.')); return; }
        ctx.onBookNew();
      },
    });

    const tabs = [
      {
        key: 'upcoming', label: t('TabUpcoming', 'Upcoming'), list: up, empty: t('NoUpcoming', 'You have no upcoming test drives.'),
      },
      {
        key: 'past', label: t('TabPast', 'Past'), list: past, empty: t('NoPast', 'No past test drives yet.'),
      },
      {
        key: 'cancelled', label: t('TabCancelled', 'Cancelled'), list: cancelled, empty: t('NoCancelled', 'No cancelled test drives.'),
      },
    ];
    // the changed booking's tab opens (a reschedule stays in Upcoming; a cancel stays put, the
    // toast says it, and Cancelled counts it)
    const changedIn = changedId && tabs.find((x) => x.list.some((b) => b.id === changedId));
    if (changedIn && changedIn.key === 'upcoming') tab = 'upcoming';
    const current = tabs.find((x) => x.key === tab) || tabs[0];
    const tabBtns = tabs.map((x) => h('button', {
      type: 'button',
      role: 'tab',
      id: `${tabsId}-${x.key}`,
      class: 'td-tab',
      'aria-selected': x === current ? 'true' : 'false',
      'aria-controls': `${tabsId}-panel`,
      tabindex: x === current ? '0' : '-1',
      dataset: { tab: x.key },
      // the space keeps "Upcoming 2" apart for screen readers (the flex gap does it on screen)
    }, h('span', { text: x.label }), ' ', h('span', { class: 'td-tab-count', text: String(x.list.length) })));
    const tabList = h('div', {
      class: 'reserve-flow-tabs td-booking-tabs', role: 'tablist', 'aria-label': t('BookingsTabs', 'Your test drives'),
    }, tabBtns);
    const pick = (key) => {
      if (key === tab) return;
      tab = key;
      render();
      root.querySelector(`#${tabsId}-${key}`)?.focus();
      track('td_bookings_tab', { tab: key });
    };
    tabList.addEventListener('click', (e) => {
      const btn = e.target.closest('[role="tab"]');
      if (btn) pick(btn.dataset.tab);
    });
    tabList.addEventListener('keydown', (e) => {
      const i = tabs.indexOf(current);
      const to = {
        ArrowRight: tabs[(i + 1) % tabs.length],
        ArrowLeft: tabs[(i - 1 + tabs.length) % tabs.length],
        Home: tabs[0],
        End: tabs[tabs.length - 1],
      }[e.key];
      if (!to) return;
      e.preventDefault();
      pick(to.key);
    });
    const isUp = current.key === 'upcoming';
    const panel = h(
      'div',
      {
        id: `${tabsId}-panel`, class: 'td-tab-panel', role: 'tabpanel', 'aria-labelledby': `${tabsId}-${current.key}`,
      },
      current.list.length
        ? h('ul', { class: 'td-cards' }, current.list.map((b) => card(b, isUp ? others(b) : [], isUp)))
        : h('p', { class: 'td-note td-tab-empty', text: current.empty }),
    );
    // optional parts are left out, not written as the text "null"
    root.replaceChildren(...[
      // the heading and its line together, as every step's head; the tabs with their list
      h(
        'div',
        { class: 'reserve-flow-head' },
        heading,
        h('p', { class: 'reserve-flow-intro td-intro', text: all.length ? t('BookingsIntro', 'Here are your test drives.') : t('NoUpcoming', 'You have no upcoming test drives.') }),
      ),
      all.length ? h('div', { class: 'td-bookings-list' }, tabList, panel) : null,
      h(
        'div',
        { class: 'td-bookings-cta' },
        book,
        full ? h('p', { id: limitId, class: 'td-note', text: t('LimitReached', 'You can have up to 3 upcoming test drives. Cancel one to book another.') }) : null,
      ),
    ].filter(Boolean));
    if (!changedId) return;
    const changed = panel.querySelector(`.td-card[data-id="${CSS.escape(changedId)}"]`);
    if (changed) {
      changed.classList.add('is-flash');
      setTimeout(() => changed.classList.remove('is-flash'), 1600);
    }
    // the moved card, or else the next upcoming one, or Book a new test drive
    if (focus) focusInto(changed?.querySelector('button, a') || panel.querySelector('.td-card button') || book);
  }

  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openPanel) {
      e.preventDefault();
      closePanel();
    }
  });

  render();
  return { render: () => render(), heading };
}
