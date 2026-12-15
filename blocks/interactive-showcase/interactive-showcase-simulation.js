/*
 * interactive-showcase, style Simulation: the car's interior in a choice of scenes.
 *   1. intro: the first item's photo, dimmed, fills the screen as the slide arrives
 *   2. pick: a moment later, "Pick a simulation" (the block's Title) over a row of cards, one
 *      per item (its photo, title, description and an "Enter simulation" button); the side
 *      cards are picked by a click, a swipe or the arrow keys
 *   3. view: Enter opens that scene full screen, "Now viewing" its title; dragging (or the
 *      arrow keys) looks around it, the dial turning with it; a strip of thumbnails with arrows
 *      changes the scene, and the tools reset the view, go full screen or exit to the cards
 * Fields, as the block's other styles: Title; per Showcase Item its Thumbnail (optional, for
 * the strip) and Image, Title and Description (Hotspots and Swatch aren't used).
 * The dragging pans a photo bigger than the screen (PAN_ZOOM): a look around, not a 360°
 * panorama. In Universal Editor it opens on the cards, every item's card shown.
 */

import { createOptimizedPicture } from '../../scripts/aem.js';
import { moveInstrumentation } from '../../scripts/scripts.js';

// how long the dimmed interior shows once the slide has arrived, before the cards
const INTRO_MS = 1400;
// the scene is this much bigger than the screen while viewed, so it can be dragged around
const PAN_ZOOM = 1.3;
// share of the sideways reach the scene can also move up and down
const PAN_Y = 0.45;
// arrow keys move the view by this share of its reach
const KEY_STEP = 0.12;
// px a swipe on the cards needs to go to the next one
const SWIPE_PX = 40;
// how far the dial turns at either end of the drag
const DIAL_DEG = 150;
const ENTER = 'Enter simulation';
const NOW = 'Now viewing';

const el = (tag, className, attrs = {}) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
  return node;
};

const ICONS = {
  prev: '<path d="M15 5l-7 7 7 7"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
  reset: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/>',
  full: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  exit: '<path d="M10 4H5v16h5"/><path d="M14 8l4 4-4 4M18 12H9"/>',
};

const icon = (name) => {
  const span = el('span', 'sim-icon', { 'aria-hidden': 'true' });
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return span;
};

const iconButton = (className, name, label) => {
  const button = el('button', `sim-button ${className}`, { type: 'button', 'aria-label': label });
  button.append(icon(name));
  return button;
};

/** The dial's face: 60 ticks, the long ones every 15, and the needle. */
function buildDial() {
  const ticks = Array.from({ length: 60 }, (_, i) => {
    const long = i % 15 === 0;
    return `<line x1="32" y1="${long ? 6 : 8}" x2="32" y2="${long ? 12 : 10}" transform="rotate(${i * 6} 32 32)"/>`;
  }).join('');
  const face = el('span', 'sim-dial-face', { 'aria-hidden': 'true' });
  face.innerHTML = `<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="30.5"/><g class="sim-dial-ticks">${ticks}</g><g class="sim-dial-needle"><path d="M32 32 L29.5 16 L32 12 L34.5 16 Z"/></g></svg>`;
  return face;
}

/**
 * One Showcase Item: its photo (the Image, else the only picture), the Thumbnail (else the
 * photo), Title and Description; null without a photo.
 */
function readItem(row) {
  const pictures = [...row.querySelectorAll('picture')];
  const image = pictures[pictures.length - 1]?.querySelector('img');
  if (!image) return null;
  const thumb = (pictures.length > 1 ? pictures[0] : pictures[pictures.length - 1]).querySelector('img');
  const cells = [...row.children];
  const named = (name) => cells.find((c) => c.dataset.aueProp === name
    || c.querySelector(`[data-aue-prop="${name}"]`));
  const texts = cells.filter((c) => !c.querySelector('picture'));
  const title = (named('title') || texts[0])?.textContent.trim() || '';
  const description = (named('description') || texts[1])?.textContent.trim() || '';
  return {
    row, image, thumb, title, description,
  };
}

const picture = (img, widths, eager = false) => createOptimizedPicture(
  img.getAttribute('src'),
  img.getAttribute('alt') || '',
  eager,
  widths,
);

/**
 * @param {Element} block the Interactive Showcase, style Simulation
 */
export default function decorateSimulation(block) {
  const editing = !!block.closest('[data-aue-resource]');
  const rows = [...block.children];
  const items = rows.map((row) => (row.querySelector('picture') ? readItem(row) : null))
    .filter(Boolean);
  const headRow = rows.find((row) => !row.querySelector('picture') && row.textContent.trim());
  const heading = el('h2', 'sim-title');
  heading.textContent = headRow?.textContent.trim() || '';
  if (headRow) moveInstrumentation(headRow, heading);
  if (!items.length) {
    block.replaceChildren(heading);
    return;
  }

  // the scenes behind everything: the intro's, the picked card's (blurred) or the viewed one
  const scenes = el('div', 'sim-scenes');
  const sceneEls = items.map((item) => {
    const scene = el('div', 'sim-scene');
    scene.append(picture(item.image, [{ media: '(min-width: 900px)', width: '2000' }, { width: '1000' }]));
    scenes.append(scene);
    return scene;
  });

  // 2. the cards
  const picker = el('div', 'sim-picker');
  const cards = el('div', 'sim-cards', { role: 'group', 'aria-label': heading.textContent || 'Simulations' });
  const cardEls = items.map((item, i) => {
    const card = el('article', 'sim-card');
    const media = el('div', 'sim-card-media');
    media.append(picture(item.image, [{ width: '900' }]));
    const name = el('h3', 'sim-card-title');
    name.textContent = item.title;
    const text = el('p', 'sim-card-text');
    text.textContent = item.description;
    const enter = el('button', 'sim-enter', { type: 'button' });
    enter.textContent = ENTER;
    enter.setAttribute('aria-label', `${ENTER}: ${item.title}`);
    enter.dataset.index = String(i);
    card.append(media, name, text, enter);
    moveInstrumentation(item.row, card);
    cards.append(card);
    return card;
  });
  picker.append(heading, cards);

  // 3. the view
  const view = el('div', 'sim-view');
  const now = el('div', 'sim-now', { 'aria-live': 'polite' });
  const nowLabel = el('p', 'sim-now-label');
  nowLabel.textContent = NOW;
  const nowTitle = el('p', 'sim-now-title');
  now.append(nowLabel, nowTitle);
  const strip = el('div', 'sim-strip');
  const prev = iconButton('sim-prev', 'prev', 'Previous simulation');
  const next = iconButton('sim-next', 'next', 'Next simulation');
  const thumbs = el('div', 'sim-thumbs', { role: 'group', 'aria-label': 'Simulations' });
  const thumbEls = items.map((item, i) => {
    const thumb = el('button', 'sim-thumb', { type: 'button', 'aria-label': item.title });
    thumb.append(picture(item.thumb, [{ width: '160' }]));
    thumb.dataset.index = String(i);
    thumbs.append(thumb);
    return thumb;
  });
  strip.append(prev, thumbs, next);
  const tools = el('div', 'sim-tools');
  const reset = iconButton('sim-reset', 'reset', 'Reset the view');
  const full = iconButton('sim-full', 'full', 'Full screen');
  const exit = iconButton('sim-exit', 'exit', 'Exit the simulation');
  if (!block.requestFullscreen) full.hidden = true;
  tools.append(reset, full, exit);
  const dial = el('div', 'sim-dial');
  const dialText = el('p', 'sim-dial-text');
  const degrees = el('strong', 'sim-dial-deg');
  degrees.textContent = '360°';
  const hint = el('span', 'sim-dial-hint');
  hint.textContent = 'Drag to look around';
  dialText.append(degrees, hint);
  dial.append(buildDial(), dialText);
  // the scene, as a control: dragged with a pointer, or moved with the arrow keys
  const look = el('div', 'sim-look', {
    tabindex: '-1',
    role: 'application',
    'aria-roledescription': 'scene',
    'aria-label': 'Look around: drag, or use the arrow keys',
  });
  view.append(look, now, strip, tools, dial);

  block.replaceChildren(scenes, picker, view);
  // its clipped, absolute layers (scenes, cards) would read as floating layers to section-snap
  // and swallow the page's scroll
  block.dataset.snapPassthrough = '';

  let state = '';
  let current = Math.floor(items.length / 2);
  let viewed = 0;
  let pan = { x: 0, y: 0 };

  const setState = (to) => {
    state = to;
    block.dataset.state = to;
    picker.inert = to !== 'pick';
    view.inert = to !== 'view';
    picker.setAttribute('aria-hidden', String(to !== 'pick'));
    view.setAttribute('aria-hidden', String(to !== 'view'));
  };

  const showScene = (i) => sceneEls.forEach((scene, n) => scene.classList.toggle('is-active', n === i));

  // the cards about the current one: --offset -1 left, 0 centre, 1 right (further ones hidden)
  const placeCards = () => {
    cardEls.forEach((card, i) => {
      const offset = i - current;
      card.style.setProperty('--offset', offset);
      card.classList.toggle('is-current', !offset);
      card.classList.toggle('is-near', Math.abs(offset) === 1);
      card.inert = !!offset && !editing;
    });
    if (state === 'pick') showScene(current);
  };

  const pick = (i) => {
    current = (i + items.length) % items.length;
    placeCards();
  };

  // the view: where it looks, as a share (-1 … 1) of how far the scene can move each way
  const reach = () => ({
    x: ((PAN_ZOOM - 1) / 2) * block.clientWidth,
    y: ((PAN_ZOOM - 1) / 2) * block.clientHeight * PAN_Y * 2,
  });
  const applyPan = (animate = false) => {
    const r = reach();
    block.classList.toggle('is-gliding', animate);
    block.style.setProperty('--sim-pan-x', `${(pan.x * r.x).toFixed(1)}px`);
    block.style.setProperty('--sim-pan-y', `${(pan.y * r.y).toFixed(1)}px`);
    block.style.setProperty('--sim-dial', `${(-pan.x * DIAL_DEG).toFixed(1)}deg`);
  };
  const clampPan = (v) => Math.max(-1, Math.min(1, v));

  const showViewed = (i, animate = true) => {
    viewed = (i + items.length) % items.length;
    nowTitle.textContent = items[viewed].title;
    thumbEls.forEach((thumb, n) => {
      if (n === viewed) thumb.setAttribute('aria-current', 'true');
      else thumb.removeAttribute('aria-current');
    });
    showScene(viewed);
    pan = { x: 0, y: 0 };
    applyPan(animate);
  };

  const enterView = (i) => {
    showViewed(i, false);
    setState('view');
    look.focus({ preventScroll: true });
  };

  const exitView = () => {
    if (document.fullscreenElement === block) document.exitFullscreen?.();
    pick(viewed);
    setState('pick');
    showScene(current);
    cardEls[current].querySelector('.sim-enter')?.focus({ preventScroll: true });
  };

  // the cards: Enter, a side card, a swipe or the arrow keys
  cards.addEventListener('click', (e) => {
    const enter = e.target.closest('.sim-enter');
    if (enter) {
      enterView(Number(enter.dataset.index));
      return;
    }
    const card = e.target.closest('.sim-card');
    if (card && !card.classList.contains('is-current')) pick(cardEls.indexOf(card));
  });
  cards.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      pick(current + (e.key === 'ArrowLeft' ? -1 : 1));
      cardEls[current].querySelector('.sim-enter')?.focus({ preventScroll: true });
    }
  });
  let swipeFrom = null;
  cards.addEventListener('pointerdown', (e) => { swipeFrom = e.clientX; });
  cards.addEventListener('pointerup', (e) => {
    if (swipeFrom === null) return;
    const dx = e.clientX - swipeFrom;
    swipeFrom = null;
    if (Math.abs(dx) >= SWIPE_PX) pick(current + (dx < 0 ? 1 : -1));
  });
  cards.addEventListener('pointercancel', () => { swipeFrom = null; });

  // the view: the strip, the tools, dragging and the keys
  thumbs.addEventListener('click', (e) => {
    const thumb = e.target.closest('.sim-thumb');
    if (thumb) showViewed(Number(thumb.dataset.index));
  });
  prev.addEventListener('click', () => showViewed(viewed - 1));
  next.addEventListener('click', () => showViewed(viewed + 1));
  reset.addEventListener('click', () => {
    pan = { x: 0, y: 0 };
    applyPan(true);
  });
  full.addEventListener('click', () => {
    if (document.fullscreenElement === block) document.exitFullscreen?.();
    else block.requestFullscreen?.().catch(() => {});
  });
  document.addEventListener('fullscreenchange', () => {
    const on = document.fullscreenElement === block;
    block.classList.toggle('is-fullscreen', on);
    full.setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen');
    applyPan();
  });
  exit.addEventListener('click', exitView);
  view.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.fullscreenElement !== block) {
      exitView();
      return;
    }
    if (e.target !== look) return;
    const moves = {
      ArrowLeft: [KEY_STEP, 0],
      ArrowRight: [-KEY_STEP, 0],
      ArrowUp: [0, KEY_STEP],
      ArrowDown: [0, -KEY_STEP],
    };
    const move = moves[e.key];
    if (!move) return;
    e.preventDefault();
    pan = { x: clampPan(pan.x + move[0]), y: clampPan(pan.y + move[1]) };
    applyPan(true);
  });
  let drag = null;
  look.addEventListener('pointerdown', (e) => {
    drag = {
      id: e.pointerId, x: e.clientX, y: e.clientY, from: { ...pan }, r: reach(),
    };
    look.setPointerCapture(e.pointerId);
    block.classList.add('is-dragging');
  });
  look.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    pan = {
      x: clampPan(drag.from.x + (e.clientX - drag.x) / drag.r.x),
      y: clampPan(drag.from.y + (e.clientY - drag.y) / (drag.r.y || 1)),
    };
    applyPan();
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    block.classList.remove('is-dragging');
  };
  look.addEventListener('pointerup', endDrag);
  look.addEventListener('pointercancel', endDrag);
  window.addEventListener('resize', () => applyPan());

  placeCards();
  // the editor: on the cards, each item's card reachable
  if (editing) {
    setState('pick');
    return;
  }
  setState('intro');
  showScene(0);
  showViewed(current, false);
  showScene(0);

  // 1 → 2: a moment after the slide has arrived (most of it on screen)
  let timer = 0;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  new IntersectionObserver(([entry]) => {
    if (state !== 'intro') return;
    clearTimeout(timer);
    if (entry.intersectionRatio >= 0.6) {
      timer = setTimeout(() => {
        setState('pick');
        showScene(current);
      }, reduced ? 0 : INTRO_MS);
    }
  }, { threshold: [0, 0.6] }).observe(block);
}
