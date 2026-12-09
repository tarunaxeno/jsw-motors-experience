/*
 * Day strip + time slots, as native radios. Used on Date and time and in the Reschedule panel.
 * The next 10 days scroll sideways (scroll snap); full days, days with nothing left and Sundays
 * for home drives can't be picked and say why. Slots that are full or under 2 hours away are
 * struck through. The earliest open day and slot are picked unless a valid choice is given.
 */

import { reveal } from '../reserve-flow/reserve-motion.js';
import api from './test-drive-api.js';
import {
  h, uid, skeleton, bone, focusInto, bookable, dayParts, time12, today,
} from './test-drive-utils.js';

/**
 * @param {object} o
 * @param {Function} o.t labels
 * @param {string} o.dealerCode
 * @param {'showroom'|'home'} o.mode
 * @param {{date?: string, time?: string}} [o.value] the choice to keep, if still open
 * @param {{date: string, time: string}} [o.current] the booking being moved ("Current")
 * @param {{date: string, time: string}[]} [o.others] the customer's other upcoming bookings
 * @param {(v: {date: string, time: string}) => void} [o.onChange]
 */
export default function createPicker({
  t, dealerCode, mode, value = {}, current = null, others = [], onChange = () => {},
}) {
  const name = uid('slot');
  const dayLegendId = uid('day-legend');
  const noteId = uid('slot-note');
  const errId = uid('slot-err');
  let days = [];
  let date = value.date || '';
  let time = value.time || '';

  const dayList = h('div', { class: 'td-days', role: 'presentation' });
  // a mouse can't scroll the strip sideways: chevrons page it (hidden when every day fits)
  const arrow = (dir, label) => h(
    'button',
    {
      type: 'button', class: `td-days-arrow td-days-${dir}`, 'aria-label': label, 'aria-controls': uid('days'),
    },
    h('span', { class: 'reserve-flow-chevron', 'aria-hidden': 'true' }),
  );
  const prevBtn = arrow('prev', t('EarlierDays', 'Earlier days'));
  const nextBtn = arrow('next', t('LaterDays', 'Later days'));
  dayList.id = prevBtn.getAttribute('aria-controls');
  nextBtn.setAttribute('aria-controls', dayList.id);
  const arrows = h('div', { class: 'td-days-arrows' }, prevBtn, nextBtn);
  const syncArrows = () => {
    const max = dayList.scrollWidth - dayList.clientWidth;
    arrows.hidden = max <= 1;
    prevBtn.disabled = dayList.scrollLeft <= 1;
    nextBtn.disabled = dayList.scrollLeft >= max - 1;
  };
  const page = (dir) => {
    dayList.scrollBy({ left: dir * Math.max(64, dayList.clientWidth - 72), behavior: 'smooth' });
  };
  prevBtn.addEventListener('click', () => page(-1));
  nextBtn.addEventListener('click', () => page(1));
  dayList.addEventListener('scroll', syncArrows, { passive: true });
  window.addEventListener('resize', syncArrows, { passive: true });
  const dayField = h(
    'fieldset',
    { class: 'td-group td-days-group' },
    // the legend names the group for screen readers; the row shows it with the chevrons
    h('legend', { id: dayLegendId, class: 'td-sr', text: t('DayLegend', 'Day') }),
    h('div', { class: 'td-days-head' }, h('p', { class: 'reserve-flow-label', 'aria-hidden': 'true', text: t('DayLegend', 'Day') }), arrows),
    dayList,
  );
  const slotGrid = h('div', { class: 'td-slots' });
  const note = h('p', { id: noteId, class: 'td-note', hidden: true });
  const err = h('p', { id: errId, class: 'td-error', hidden: true });
  const slotField = h(
    'fieldset',
    { class: 'td-group td-slots-group', 'aria-describedby': `${noteId} ${errId}` },
    h('legend', { class: 'reserve-flow-label', text: t('TimeLegend', 'Time') }),
    slotGrid,
    note,
    err,
  );
  const status = h('div', { class: 'td-picker-status' });
  const el = h('div', { class: 'td-picker' }, status, dayField, slotField);

  const isOther = (d, tm) => others.some((o) => o.date === d && (!tm || o.time === tm));
  const isCurrent = (d, tm) => current && current.date === d && current.time === tm;

  const slotReason = (d, s) => {
    if (isCurrent(d, s.time)) return t('SlotCurrent', 'Current');
    if (isOther(d, s.time)) return t('SlotBooked', 'Booked');
    if (s.status === 'full') return t('SlotFull', 'Full');
    if (!bookable(d, s.time)) return t('SlotSoon', 'Too soon');
    return '';
  };
  const openSlots = (day) => day.slots.filter((s) => !slotReason(day.date, s));
  const dayReason = (day) => {
    const sunday = new Date(`${day.date}T00:00:00`).getDay() === 0;
    if (day.closed && mode === 'home' && sunday) return t('DayNoHome', 'No home');
    if (day.closed || !day.slots.length) return t('DayClosed', 'Closed');
    if (day.slots.every((s) => s.status === 'full')) return t('DayFull', 'Full');
    if (!openSlots(day).length) return t('DayClosed', 'Closed');
    return '';
  };

  const emit = () => onChange({ date, time });

  function renderSlots(animate) {
    const day = days.find((d) => d.date === date);
    slotGrid.replaceChildren();
    if (!day) return;
    const items = day.slots.map((s) => {
      const reason = slotReason(day.date, s);
      const id = uid('time');
      const input = h('input', {
        type: 'radio', name: `${name}-time`, id, value: s.time, disabled: !!reason, checked: s.time === time && !reason,
      });
      input.addEventListener('change', () => {
        time = s.time;
        err.hidden = true;
        emit();
      });
      return h(
        'div',
        { class: `td-slot${reason ? ' is-off' : ''}${isCurrent(day.date, s.time) ? ' is-current' : ''}` },
        input,
        h(
          'label',
          { for: id },
          h('span', { class: 'td-slot-time', text: time12(s.time) }),
          reason ? h('span', { class: 'td-slot-why', text: reason }) : null,
        ),
      );
    });
    slotGrid.append(...items);
    const sameDay = isOther(day.date) && !isCurrent(day.date, time);
    note.textContent = sameDay ? t('SameDay', 'You already have a test drive booked on this day.') : '';
    note.hidden = !sameDay;
    if (animate) reveal(items, { stagger: 0.03, duration: 0.45 });
  }

  function pickDay(d, animate = true) {
    date = d;
    const day = days.find((x) => x.date === d);
    const open = day ? openSlots(day) : [];
    if (!open.some((s) => s.time === time)) time = open[0]?.time || '';
    dayList.querySelectorAll('input').forEach((i) => { i.checked = i.value === d; });
    // the chosen day is brought into the strip's view
    const tile = dayList.querySelector(`input[value="${d}"]`)?.parentElement;
    if (tile && dayList.scrollWidth > dayList.clientWidth) tile.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    renderSlots(animate);
    emit();
  }

  function renderDays() {
    dayList.replaceChildren(...days.map((day) => {
      const reason = dayReason(day);
      const { weekday, day: n, month } = dayParts(day.date);
      const id = uid('day');
      const input = h('input', {
        type: 'radio', name: `${name}-day`, id, value: day.date, disabled: !!reason,
      });
      input.addEventListener('change', () => pickDay(day.date));
      return h(
        'div',
        { class: `td-day${reason ? ' is-off' : ''}` },
        input,
        h(
          'label',
          { for: id },
          h('span', { class: 'td-day-name', text: day.date === today() ? t('Today', 'Today') : weekday }),
          h('span', { class: 'td-day-num', text: String(n) }),
          h('span', { class: 'td-day-month', text: reason || month }),
        ),
      );
    }));
  }

  async function load() {
    // the day strip and time grid's outline, in their own classes (10 days, 8 times)
    status.replaceChildren(skeleton(
      'td-picker',
      t('LoadingSlots', 'Finding open times…'),
      h(
        'div',
        {},
        h('div', { class: 'td-days-head' }, bone('label', 'td-skel-day-label'), h('div', { class: 'td-days-arrows' }, bone('dot'), bone('dot'))),
        h('div', { class: 'td-days' }, ...Array.from({ length: 10 }, () => bone('day'))),
      ),
      h(
        'div',
        {},
        bone('label', 'td-skel-legend'),
        h('div', { class: 'td-slots' }, ...Array.from({ length: 8 }, () => bone('slot'))),
      ),
    ));
    dayField.hidden = true;
    slotField.hidden = true;
    const res = await api('slots', {
      dealerCode, mode, from: today(), days: 10,
    });
    if (!res.ok) {
      status.replaceChildren(
        h('p', { class: 'td-error', text: t('SlotsFailed', "We couldn't load the open times.") }),
        h('button', {
          type: 'button', class: 'reserve-flow-btn is-outline', text: t('TryAgain', 'Try again'), onClick: load,
        }),
      );
      return false;
    }
    status.replaceChildren();
    days = res.data || [];
    dayField.hidden = false;
    slotField.hidden = false;
    renderDays();
    const keep = days.find((d) => d.date === date && !dayReason(d));
    const first = keep || days.find((d) => !dayReason(d));
    if (first) pickDay(first.date, true);
    else {
      date = '';
      time = '';
      emit();
      status.replaceChildren(h('p', { class: 'td-note', text: t('NoSlots', 'No open times in the next 10 days. Try another showroom.') }));
    }
    reveal(dayList.children, { stagger: 0.03, duration: 0.45 });
    requestAnimationFrame(syncArrows);
    return true;
  }

  return {
    el,
    load,
    get value() { return { date, time }; },
    /** a slot that's chosen and still at least 2 hours away */
    validate() {
      if (date && time && bookable(date, time) && !isOther(date, time)) {
        err.hidden = true;
        return true;
      }
      err.textContent = date && time
        ? t('SlotTooSoon', 'That time is now less than 2 hours away. Pick another.')
        : t('SlotRequired', 'Pick a day and a time.');
      err.hidden = false;
      return false;
    },
    focus() {
      focusInto(slotGrid.querySelector('input:checked') || slotGrid.querySelector('input:not(:disabled)')
        || dayList.querySelector('input:not(:disabled)'));
    },
  };
}
