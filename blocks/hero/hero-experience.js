// Hero "Experience Center" style, loaded by hero.js only when the style is used. It builds on
// the Default hero (hero.js has already decorated the Text: heading, subtext and buttons).
// Fields:
//   Background Image (Desktop / Mobile) → the full-screen photo
//   Text, in this order:
//     paragraphs before the title → the eyebrow (e.g. "Experience Center")
//     the title (Heading 1)       → the headline
//     paragraphs after it         → the intro text
//     the links                   → the buttons (the first is the main, white one)
//   See All Events (link)         → the link at the foot of the event list
//   Hero Event items              → the events; the first is the featured one
// The three states:
//   1. on load: the copy bottom left, the buttons bottom right (outlined one first)
//   2. a second later: the featured event's card opens on the right and the buttons move under
//      the intro text (main one first)
//   3. clicking the card: its image shrinks to a banner and the card lists every event; clicking
//      it again, Escape or a click outside goes back to 2
// Under reduced motion it opens on 2 with no movement; in Universal Editor it opens on 3, so
// every Hero Event can be selected.

import { loadCSS } from '../../scripts/aem.js';
import { inEditor } from '../../scripts/utils/common.js';

const OPEN_DELAY_MS = 1000;
const AFTER_OPENING_MS = 300;
const MOVE_MS = 800;
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const LAYOUT_FRAMES = 300;
const BADGE = 'Upcoming event';
const DEFAULT_SEE_ALL = 'See all events';
// event dates are authored in IST, as the Events block reads them
const AUTHOR_TZ = 'Asia/Kolkata';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

let uid = 0;

/**
 * An authored event date as its ISO day and "Sat 7 Nov" label. A plain YYYY-MM-DD is used
 * as-is; a full date-time is read in IST, so a UTC midnight doesn't land on the day before.
 * @param {string} text
 * @returns {{ iso: string, label: string }|null}
 */
function parseDate(text) {
  const value = (text || '').trim();
  let iso = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
  if (!iso) {
    const ms = Date.parse(value);
    if (Number.isNaN(ms)) return null;
    iso = new Intl.DateTimeFormat('en-CA', {
      timeZone: AUTHOR_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date(ms));
  }
  const [y, m, d] = iso.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return { iso, label: `${DAYS[day]} ${d} ${MONTHS[m - 1]}` };
}

/**
 * Reads one Hero Event row: image, alt text, city, date, time, title, venue.
 * @param {Element} row
 */
function readEvent(row) {
  const cells = [...row.children];
  const text = (i) => cells[i]?.textContent.trim() || '';
  const img = cells[0]?.querySelector('img') || null;
  return {
    row,
    img,
    alt: text(1) || img?.alt || '',
    city: text(2),
    date: parseDate(text(3)),
    time: text(4),
    title: text(5),
    venue: text(6),
  };
}

const el = (tag, className, content) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content) node.append(content);
  return node;
};

const timeEl = (date, label) => {
  const t = el('time', '', label);
  t.dateTime = date.iso;
  return t;
};

/** The featured event's card: a toggle (image, badge, summary) over the event list. */
function buildCard(events, seeAll, helpers) {
  const { moveInstrumentation, optimizedPicture } = helpers;
  const [featured] = events;
  uid += 1;
  const listId = `hero-exp-list-${uid}`;

  const card = el('div', 'exp-card');
  const panel = el('div', 'exp-card-panel');
  card.append(panel);

  const toggle = el('button', 'exp-card-toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', listId);

  const media = el('span', 'exp-card-media');
  if (featured.img) {
    const pic = optimizedPicture(featured.img.src, featured.alt, false, [{ width: '750' }]);
    pic.classList.add('exp-card-picture');
    pic.querySelector('img').classList.add('exp-card-img');
    media.append(pic);
  }
  const badge = el('span', 'exp-badge');
  badge.append(el('span', 'exp-badge-dot'), BADGE);
  media.append(badge);

  const summary = el('span', 'exp-card-summary');
  const summaryInner = el('span', 'exp-card-summary-inner');
  if (featured.date || featured.time) {
    const date = el('span', 'exp-card-date');
    if (featured.date) date.append(timeEl(featured.date, featured.date.label));
    if (featured.date && featured.time) date.append(', ');
    if (featured.time) date.append(featured.time);
    summaryInner.append(date);
  }
  if (featured.title) summaryInner.append(el('span', 'exp-card-title', featured.title));
  if (featured.venue) summaryInner.append(el('span', 'exp-card-venue', featured.venue));
  summary.append(summaryInner);
  toggle.append(media, summary);

  const when = [featured.date?.label, featured.time].filter(Boolean).join(', ');
  const name = [featured.title, when].filter(Boolean).join(', ');
  toggle.setAttribute('aria-label', `${BADGE}${name ? `: ${name}` : ''}. Show all events`);

  const list = el('div', 'exp-card-list');
  list.id = listId;
  const listInner = el('div', 'exp-card-list-inner');
  const ul = el('ul', 'exp-events');
  events.forEach((event) => {
    const li = el('li', 'exp-event');
    li.append(el('p', 'exp-event-title', event.title));
    const meta = el('p', 'exp-event-meta');
    if (event.city) meta.append(event.city);
    if (event.city && event.date) meta.append(el('span', 'exp-event-sep', ' · '));
    if (event.date) meta.append(timeEl(event.date, event.date.label));
    if (meta.childNodes.length) li.append(meta);
    // Universal Editor: each Hero Event is selected through its row in the list
    moveInstrumentation(event.row, li);
    ul.append(li);
  });
  listInner.append(ul);
  if (seeAll) listInner.append(seeAll);
  list.append(listInner);

  panel.append(toggle, list);
  return {
    card, toggle, summary, list,
  };
}

/** The See All Events link, from its field (null when it has no link). */
function buildSeeAll(cell, moveInstrumentation) {
  const a = cell?.querySelector('a[href]');
  if (!a) return null;
  const link = el('a', 'exp-see-all', a.textContent.trim() || DEFAULT_SEE_ALL);
  link.href = a.getAttribute('href');
  link.dataset.cta = 'hero:see-all-events:view';
  link.dataset.ctaText = link.textContent;
  moveInstrumentation(cell, link);
  return link;
}

/**
 * Runs `change` and slides `els` from where they were to where it puts them (FLIP).
 * @param {Element[]} els
 * @param {Function} change
 */
function flip(els, change) {
  const before = els.map((node) => node.getBoundingClientRect());
  change();
  els.forEach((node, i) => {
    const a = before[i];
    const b = node.getBoundingClientRect();
    const dx = a.left - b.left;
    const dy = a.top - b.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    node.animate?.([
      { transform: `translate(${dx}px, ${dy}px)` },
      { transform: 'translate(0, 0)' },
    ], { duration: MOVE_MS, easing: EASE });
  });
}

/** Calls `fn` once the block is laid out (EDS shows a section once its blocks have loaded). */
function whenShown(block, fn) {
  let frames = 0;
  const check = () => {
    frames += 1;
    if (block.getClientRects().length || frames >= LAYOUT_FRAMES) fn();
    else requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
}

/**
 * @param {Element} block the hero
 * @param {object} parts built by hero.js
 */
export default function decorateExperience(block, {
  bg, textCell, firstScreen, eventRows, eventsLinkCell, rest, helpers,
}) {
  const { moveInstrumentation } = helpers;

  if (textCell) {
    // the eyebrow: the paragraphs before the title
    const title = textCell.querySelector(':scope > .heading-group, :scope > .heading');
    const children = [...textCell.children];
    const titleAt = title ? children.indexOf(title) : -1;
    children.slice(0, Math.max(0, titleAt))
      .filter((node) => node.matches('p.subtext'))
      .forEach((p) => p.classList.add('exp-eyebrow'));
    // only the buttons in their row (no emptied <strong> / <em> left from the authoring)
    textCell.querySelectorAll(':scope > .cta-wrapper > :not(.cta)').forEach((node) => {
      if (!node.textContent.trim()) node.remove();
    });
    // the outlined button glitches on hover too (scripts/utils/glitch.js), as the main one
    textCell.querySelectorAll('a.cta-secondary').forEach((a) => { a.dataset.glitch = ''; });
  }

  const events = eventRows.map(readEvent).filter((e) => e.title || e.img);
  const seeAll = buildSeeAll(eventsLinkCell, moveInstrumentation);
  const parts = events.length ? buildCard(events, seeAll, helpers) : null;
  const shown = [bg, textCell, parts?.card].filter(Boolean);
  block.replaceChildren(...shown, ...rest);
  // the clipped photo layer would read as a floating layer to section-snap and swallow scroll
  if (bg) bg.dataset.snapPassthrough = '';

  // Opening Animation: the photo grows from a small card to full screen (hero-opening.js), the
  // copy fading in as it lands; the event card opens once it has played
  const opening = block.classList.contains('opening') && !inEditor();
  let openingDone = Promise.resolve(false);
  if (opening) {
    openingDone = Promise.all([
      loadCSS(`${window.hlx.codeBasePath}/blocks/hero/hero-opening.css`),
      import('./hero-opening.js'),
    ]).then(([, { default: playOpening }]) => new Promise((resolve) => {
      const copy = textCell
        ? [...textCell.querySelectorAll(':scope > p:not(.cta-wrapper)')] : [];
      let played = false;
      played = playOpening(block, {
        firstScreen, lines: [], content: textCell, copy, onDone: () => resolve(played),
      });
    })).catch(() => false);
  }
  if (!parts) return;

  const {
    card, toggle, summary, list,
  } = parts;
  const editing = inEditor();
  const still = !window.matchMedia('(prefers-reduced-motion: no-preference)').matches;
  card.inert = true;
  list.inert = true;

  const setExpanded = (expanded) => {
    toggle.setAttribute('aria-expanded', String(expanded));
    card.classList.toggle('is-expanded', expanded);
    list.inert = !expanded;
    summary.setAttribute('aria-hidden', String(expanded));
  };

  const open = (animate) => {
    const moving = animate && textCell
      ? [...textCell.querySelectorAll(':scope > :not(.cta-wrapper), .cta-wrapper > .cta')]
      : [];
    const show = () => {
      block.classList.add('exp-open');
      card.inert = false;
    };
    if (moving.length) flip(moving, show);
    else show();
  };

  toggle.addEventListener('click', () => {
    setExpanded(toggle.getAttribute('aria-expanded') !== 'true');
  });
  card.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || toggle.getAttribute('aria-expanded') !== 'true') return;
    setExpanded(false);
    toggle.focus();
  });
  document.addEventListener('click', (e) => {
    if (!editing && !card.contains(e.target) && toggle.getAttribute('aria-expanded') === 'true') {
      setExpanded(false);
    }
  });

  if (editing || still) {
    block.classList.add('exp-still');
    open(false);
    if (editing) setExpanded(true);
    return;
  }
  // after the opening (once it has played, a beat later) or a second after the hero shows
  openingDone.then((played) => {
    if (played) setTimeout(() => open(true), AFTER_OPENING_MS);
    else whenShown(block, () => setTimeout(() => open(true), OPEN_DELAY_MS));
  });
}
