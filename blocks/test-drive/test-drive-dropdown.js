/*
 * The pre-reserve form's dropdown (reserve-flow.js dropdown(), same classes, so reserve-flow.css
 * styles it): a button and its listbox, which opens below the button, or above it when there's
 * more room there. Keys as in a select: arrows, Home/End, Enter/Space, Escape, and a letter jumps
 * to the next option starting with it. Items are { id, name, area? } (area: the line under the
 * name, e.g. a dealer's distance and address).
 */

import { dropIn } from '../reserve-flow/reserve-motion.js';
import { h, uid } from './test-drive-utils.js';

const LIST_GAP = 4;
const LIST_EDGE = 12;
const LIST_MIN = 160;
const LIST_MAX = 320;

/**
 * @param {{label: string, placeholder: string}} o
 * @returns {{wrap: HTMLElement, button: HTMLButtonElement, setItems: Function, pick: Function,
 *   onPick: Function, current: object|null}}
 */
export default function dropdown({ label, placeholder }) {
  const listId = uid('list');
  const value = h('span', { class: 'reserve-flow-select-value', text: placeholder });
  const button = h(
    'button',
    {
      type: 'button',
      class: 'reserve-flow-select',
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
      'aria-controls': listId,
      'aria-label': placeholder,
      disabled: true,
    },
    value,
    h('span', { class: 'reserve-flow-chevron', 'aria-hidden': 'true' }),
  );
  const list = h('ul', {
    class: 'reserve-flow-listbox', id: listId, role: 'listbox', 'aria-label': label, tabindex: '-1', hidden: true,
  });
  const wrap = h('div', { class: 'reserve-flow-field td-dropdown' }, button, list);
  const api = {
    wrap, button, items: [], current: null, onPick: () => {},
  };

  const place = () => {
    if (list.hidden) return;
    const box = button.getBoundingClientRect();
    const view = window.visualViewport?.height || window.innerHeight;
    const ceiling = document.querySelector('header .nav')?.getBoundingClientRect().bottom || 0;
    // the room below ends at the pinned Go back | Continue bar, not the screen's edge
    const bar = wrap.closest('.test-drive')?.querySelector('.td-cta:not([hidden])');
    const floor = bar ? Math.min(view, bar.getBoundingClientRect().top) : view;
    const below = floor - box.bottom - LIST_GAP - LIST_EDGE;
    const above = box.top - Math.max(0, ceiling) - LIST_GAP - LIST_EDGE;
    list.style.maxHeight = '';
    const wanted = Math.min(list.scrollHeight, LIST_MAX);
    let up = false;
    if (wanted > below) up = wanted <= above || above > below;
    list.classList.toggle('is-above', up);
    const room = up ? above : below;
    list.style.maxHeight = `${Math.round(Math.max(LIST_MIN, Math.min(LIST_MAX, room)))}px`;
  };
  const close = () => {
    list.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    window.removeEventListener('scroll', place);
    window.removeEventListener('resize', place);
  };
  const open = () => {
    if (button.disabled || !api.items.length) return;
    list.hidden = false;
    place();
    dropIn(list);
    button.setAttribute('aria-expanded', 'true');
    window.addEventListener('scroll', place, { passive: true });
    window.addEventListener('resize', place, { passive: true });
    const current = list.querySelector('[aria-selected="true"]') || list.firstElementChild;
    if (current) current.focus({ preventScroll: true });
    current?.scrollIntoView({ block: 'nearest' });
  };

  /** Shows an item as the chosen one (null: none). */
  api.pick = (item) => {
    api.current = item || null;
    value.textContent = item ? item.name : placeholder;
    button.setAttribute('aria-label', item ? `${label}: ${item.name}` : placeholder);
    list.querySelectorAll('[role="option"]').forEach((o) => {
      o.setAttribute('aria-selected', item && o.dataset.id === item.id ? 'true' : 'false');
    });
  };
  /** New options, none chosen; it's disabled without any. */
  api.setItems = (items) => {
    close();
    api.items = items || [];
    list.replaceChildren(...api.items.map((item) => h(
      'li',
      {
        role: 'option', tabindex: '-1', dataset: { id: item.id }, 'aria-selected': 'false',
      },
      h('span', { text: item.name }),
      item.area ? h('span', { class: 'reserve-flow-distance', text: item.area }) : null,
    )));
    button.disabled = !api.items.length;
    api.pick(null);
  };

  button.addEventListener('click', () => {
    if (list.hidden) open(); else close();
  });
  button.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      open();
    }
  });
  list.addEventListener('click', (e) => {
    const opt = e.target.closest('[role="option"]');
    if (!opt) return;
    const item = api.items.find((i) => i.id === opt.dataset.id);
    close();
    button.focus();
    if (item) {
      api.pick(item);
      api.onPick(item);
    }
  });
  list.addEventListener('keydown', (e) => {
    const options = [...list.children];
    const idx = options.indexOf(document.activeElement);
    const go = (option) => {
      if (!option) return;
      option.focus({ preventScroll: true });
      option.scrollIntoView({ block: 'nearest' });
    };
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      go(options[(idx + step + options.length) % options.length]);
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      go(options[e.key === 'Home' ? 0 : options.length - 1]);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (options[idx]) options[idx].click();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      // the open list's Escape is its own (not the bookings panel's)
      e.stopPropagation();
      close();
      if (e.key === 'Escape') button.focus();
    } else if (e.key.length === 1 && /\S/.test(e.key)) {
      const letter = e.key.toLowerCase();
      go([...options.slice(idx + 1), ...options.slice(0, idx + 1)]
        .find((o) => o.textContent.trim().toLowerCase().startsWith(letter)));
    }
  });
  document.addEventListener('click', (e) => {
    if (!wrap.contains(e.target)) close();
  });
  return api;
}
