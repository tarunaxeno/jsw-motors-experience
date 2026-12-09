// Pagination: Previous / page numbers / Next, the item count and a go-to-page control, laid out
// by the component's own width (styles/pagination.css). The page maths lives in page-items.js.
//
//   const pagination = await createPagination({
//     totalItems: 1000, pageSize: 10, currentPage: 1,
//     onPageChange: (page) => renderCards(page),
//     scrollTarget: listHeading,
//   });
//   container.append(pagination.element);
//   pagination.update({ totalItems: 42 });          // new total: back to page 1
//   pagination.update({ totalItems: 42, currentPage: 3 }); // a page from the address

import { loadCSS } from '../aem.js';
import {
  GAP, clampPage, getPageItems, pageCount, pageRange,
} from './page-items.js';
import { PAGE_PARAM, writePageParam } from './page-param.js';

// container widths (px) the layout changes at; the same values as styles/pagination.css
const DESKTOP_MIN = 760;
const TABLET_MIN = 480;

const DEFAULT_LABELS = {
  nav: 'Dealer listing pages',
  previous: 'Previous',
  next: 'Next',
  previousPage: 'Previous page',
  nextPage: 'Next page',
  page: 'Page {page}',
  gap: 'Jump to a page',
  showing: 'Showing {start}–{end} of {total} dealer listings',
  showingAll: 'Showing all {total} dealer listings',
  showingOne: 'Showing {total} dealer listing',
  goTo: 'Go to page',
  go: 'Go',
  error: 'Enter a page from 1 to {pages}',
};

const CHEVRONS = {
  prev: 'M10 3.5 5.5 8l4.5 4.5',
  next: 'M6 3.5 10.5 8 6 12.5',
};

const numbers = new Intl.NumberFormat('en-IN');
const formatNumber = (n) => numbers.format(n);
const pad = (n) => String(n).padStart(2, '0');
const fill = (text, values) => text.replace(/\{(\w+)\}/g, (match, key) => (key in values ? values[key] : match));

let instances = 0;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  Object.entries(attrs).forEach(([name, value]) => {
    if (value === undefined || value === null || value === false) return;
    if (name === 'text') node.textContent = value;
    else node.setAttribute(name, value === true ? '' : value);
  });
  node.append(...children.filter(Boolean));
  return node;
}

function chevron(way) {
  const span = el('span', { class: 'pagination-chevron', 'aria-hidden': 'true' });
  span.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="${CHEVRONS[way]}"/></svg>`;
  return span;
}

/**
 * Builds a pagination control.
 * @param {object} options
 * @param {number} options.totalItems
 * @param {number} [options.pageSize=10]
 * @param {number} [options.currentPage=1] clamped to the pages there are
 * @param {function(number): void} [options.onPageChange] called with the new page after a
 *   visitor changes it (also dispatched as a bubbling `pagechange` event, detail { page })
 * @param {number} [options.siblingCount] pages either side of the current one; by default 1,
 *   and 0 when the component is narrower than 480px
 * @param {Element|function(): Element} [options.scrollTarget] scrolled to the top of the view
 *   after a page change (the listing)
 * @param {string|null} [options.param='page'] the address parameter kept in step; null for none
 * @param {object} [options.labels] text overrides (see DEFAULT_LABELS; {page}, {pages}, {start},
 *   {end} and {total} are filled in)
 * @returns {Promise<{ element: HTMLElement, update: function(object): void,
 *   readonly page: number, readonly totalPages: number, destroy: function(): void }>}
 */
export default async function createPagination({
  totalItems = 0,
  pageSize = 10,
  currentPage = 1,
  onPageChange,
  siblingCount,
  scrollTarget,
  param = PAGE_PARAM,
  labels = {},
} = {}) {
  await loadCSS(`${window.hlx.codeBasePath}/styles/pagination.css`);

  const t = { ...DEFAULT_LABELS, ...labels };
  instances += 1;
  const id = `pagination-${instances}`;

  let size = Math.max(1, Math.floor(pageSize) || 10);
  let total = Math.max(0, Math.floor(totalItems) || 0);
  let pages = pageCount(total, size);
  let page = clampPage(currentPage, pages);
  let narrow = false;

  // ----- elements -----
  const nav = el('nav', { class: 'pagination', 'aria-label': t.nav });
  const pagesRow = el('div', { class: 'pagination-pages' });
  const count = el('p', { class: 'pagination-count', 'aria-live': 'polite' });
  const divider = el('span', { class: 'pagination-divider', 'aria-hidden': 'true' });

  const input = el('input', {
    id: `${id}-page`,
    class: 'pagination-input',
    type: 'text',
    inputmode: 'numeric',
    autocomplete: 'off',
    enterkeyhint: 'go',
  });
  const error = el('p', { id: `${id}-error`, class: 'pagination-error', 'aria-live': 'polite' });
  const jump = el(
    'form',
    { class: 'pagination-jump', novalidate: true },
    el('label', { class: 'pagination-jump-label', for: input.id, text: t.goTo }),
    input,
    el('button', { type: 'submit', class: 'pagination-go', text: t.go }),
    error,
  );
  const info = el('div', { class: 'pagination-info' }, count, divider, jump);

  // the order follows the layout, so Tab goes the way the eye does: the row first on phones and
  // tablets (then the input and count), the count and input first on desktop (left of the row)
  const inner = el('div', { class: 'pagination-inner' }, pagesRow, info);
  nav.append(inner);
  const orderFor = (layout) => {
    const first = layout === 'desktop' ? info : pagesRow;
    if (inner.firstElementChild !== first) {
      if (layout === 'desktop') inner.prepend(info);
      else inner.append(info);
    }
  };

  // ----- rendering -----
  const siblings = () => {
    if (Number.isFinite(siblingCount)) return Math.max(0, Math.floor(siblingCount));
    return narrow ? 0 : 1;
  };

  function button(attrs, ...children) {
    return el('button', { type: 'button', ...attrs }, ...children);
  }

  function renderPages() {
    const items = [
      button(
        {
          class: 'pagination-step pagination-prev',
          'data-key': 'prev',
          'aria-label': t.previousPage,
          'aria-disabled': page <= 1 ? 'true' : null,
        },
        chevron('prev'),
        el('span', { class: 'pagination-step-text', text: t.previous }),
      ),
      ...getPageItems(page, pages, siblings()).map((item, i) => {
        if (item === GAP) {
          return button({ class: 'pagination-gap', 'data-key': `gap-${i}`, 'aria-label': t.gap }, '…');
        }
        return button({
          class: 'pagination-page',
          'data-key': `page-${item}`,
          'data-page': item,
          'aria-label': fill(t.page, { page: item }),
          'aria-current': item === page ? 'page' : null,
          text: pad(item),
        });
      }),
      button(
        {
          class: 'pagination-step pagination-next',
          'data-key': 'next',
          'aria-label': t.nextPage,
          'aria-disabled': page >= pages ? 'true' : null,
        },
        el('span', { class: 'pagination-step-text', text: t.next }),
        chevron('next'),
      ),
    ];
    pagesRow.style.setProperty('--pagination-items', items.length);
    pagesRow.replaceChildren(...items);
  }

  function countText() {
    if (total === 1) return fill(t.showingOne, { total: formatNumber(total) });
    if (pages === 1) return fill(t.showingAll, { total: formatNumber(total) });
    const { start, end } = pageRange(page, size, total);
    return fill(t.showing, {
      start: formatNumber(start), end: formatNumber(end), total: formatNumber(total),
    });
  }

  function clearError() {
    error.textContent = '';
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  }

  function showError() {
    error.textContent = fill(t.error, { pages: formatNumber(pages) });
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', error.id);
  }

  /**
   * @param {string} [focusKey] the control a visitor used: keyboard focus stays on it, or on
   *   the active page when it's gone (a page number that slid out of the window)
   */
  function render(focusKey) {
    const restoreFocus = !!focusKey && pagesRow.contains(document.activeElement);
    nav.hidden = total === 0;
    const several = pages > 1;
    nav.classList.toggle('is-single', !several);
    pagesRow.hidden = !several;
    jump.hidden = !several;
    divider.hidden = !several;
    const text = countText();
    if (count.textContent !== text) count.textContent = total ? text : '';
    if (!several) {
      pagesRow.replaceChildren();
      return;
    }
    renderPages();
    if (restoreFocus) {
      const target = pagesRow.querySelector(`[data-key="${focusKey}"]`)
        || pagesRow.querySelector('[aria-current="page"]');
      target?.focus({ preventScroll: true });
    }
  }

  // ----- changing the page -----
  function scrollToTarget() {
    const target = typeof scrollTarget === 'function' ? scrollTarget() : scrollTarget;
    if (!target) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: calm ? 'instant' : 'smooth', block: 'start' });
  }

  function go(to, focusKey) {
    const next = clampPage(to, pages);
    if (next === page) return;
    page = next;
    clearError();
    render(focusKey);
    if (param) writePageParam(page, { param });
    onPageChange?.(page);
    nav.dispatchEvent(new CustomEvent('pagechange', { bubbles: true, detail: { page } }));
    scrollToTarget();
  }

  // "…": the go-to-page input (on phones the number keypad opens)
  const openJump = () => input.focus();

  pagesRow.addEventListener('click', (event) => {
    const target = event.target.closest('button');
    if (!target || target.getAttribute('aria-disabled') === 'true') return;
    const { key } = target.dataset;
    if (key === 'prev') go(page - 1, key);
    else if (key === 'next') go(page + 1, key);
    else if (key.startsWith('gap')) openJump();
    else go(Number(target.dataset.page), key);
  });

  // arrow keys, Home and End move along the row (Tab still visits every button)
  pagesRow.addEventListener('keydown', (event) => {
    const moves = {
      ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity,
    };
    if (!(event.key in moves)) return;
    const buttons = [...pagesRow.querySelectorAll('button')];
    const at = buttons.indexOf(document.activeElement);
    if (at < 0) return;
    event.preventDefault();
    const to = Math.min(buttons.length - 1, Math.max(0, at + moves[event.key]));
    buttons[to].focus();
  });

  jump.addEventListener('submit', (event) => {
    event.preventDefault();
    const raw = input.value.trim();
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || value < 1 || value > pages) {
      showError();
      return;
    }
    input.value = '';
    go(value, 'jump');
  });
  input.addEventListener('input', clearError);

  // the layout follows the component's width; only the sibling count needs the script
  const resized = new ResizeObserver(([entry]) => {
    const width = entry.contentBoxSize?.[0]?.inlineSize ?? entry.contentRect.width;
    if (!width) return;
    const isNarrow = width < TABLET_MIN;
    const layout = (width >= DESKTOP_MIN && 'desktop') || (isNarrow ? 'mobile' : 'tablet');
    nav.dataset.layout = layout;
    orderFor(layout);
    if (isNarrow === narrow) return;
    narrow = isNarrow;
    if (pages > 1) render();
  });
  resized.observe(nav);

  render();

  return {
    element: nav,
    /**
     * New figures for the control (it doesn't call onPageChange).
     * A change of totalItems goes back to page 1 unless currentPage is given.
     * @param {{ totalItems?: number, currentPage?: number, pageSize?: number }} changes
     */
    update({ totalItems: nextTotal, currentPage: nextPage, pageSize: nextSize } = {}) {
      const items = nextTotal === undefined ? total : Math.max(0, Math.floor(nextTotal) || 0);
      const perPage = nextSize === undefined ? size : Math.max(1, Math.floor(nextSize) || 1);
      const changed = items !== total || perPage !== size;
      total = items;
      size = perPage;
      pages = pageCount(total, size);
      if (nextPage !== undefined) page = clampPage(nextPage, pages);
      else page = changed ? 1 : clampPage(page, pages);
      clearError();
      render();
    },
    get page() { return page; },
    get totalPages() { return pages; },
    destroy() {
      resized.disconnect();
      nav.remove();
    },
  };
}
