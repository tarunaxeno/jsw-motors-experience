// Cards "Pillars" style (About Us): one pillar per scroll step

import { token } from '../../scripts/utils/datalayer.js';
import { attachToSnap, createGestureStepper } from '../../scripts/utils/gesture-stepper.js';
import { ownGestures } from '../../scripts/section-snap/scroll-dom.js';

// step lock: --pl-move in the CSS plus a little (the layout sets its own, e.g. Pillar Horizontal)
const STEP_MS = 1300;
const stepMs = (block) => {
  const move = parseFloat(getComputedStyle(block).getPropertyValue('--pl-move'));
  return Number.isFinite(move) ? move * 1000 + 100 : STEP_MS;
};
// pillars authors may add
const CARDS_MAX = 6;
// a swipe the panel takes steps once it has moved this far up or down (px)
const TOUCH_STEP_PX = 30;
// wheel events this close together (ms) are one gesture
const WHEEL_QUIET_MS = 250;
const IMAGE_TYPES = ['jpg', 'jpeg', 'png'];

/**
 * Builds an alert shown to authors on the canvas.
 * @param {string} text
 * @returns {HTMLParagraphElement}
 */
function note(text) {
  const p = document.createElement('p');
  p.className = 'pl-note';
  p.setAttribute('role', 'alert');
  p.textContent = text;
  return p;
}

/**
 * Whether a card's media cell holds a JPG or PNG image. A video or other
 * asset arrives as a link instead of a picture. Image URLs without an
 * extension (renditions, Dynamic Media) are let through.
 * @param {Element} li the card
 * @returns {boolean}
 */
function hasValidImage(li) {
  if (li.children.length < 2) return true;
  const cell = li.firstElementChild;
  const img = cell.querySelector('picture img');
  if (!img) return !cell.textContent.trim() && !cell.querySelector('a, video');
  const file = new URL(img.src, window.location.href).pathname.split('/').pop();
  const ext = file.includes('.') ? file.split('.').pop().toLowerCase() : '';
  return !ext || IMAGE_TYPES.includes(ext);
}

/**
 * Classes the label, heading and description of a card.
 * @param {Element} li the card
 */
function classCard(li) {
  const body = li.querySelector('.card-body');
  if (!body) return;
  let seenHeading = false;
  body.querySelectorAll('p, h1, h2, h3, h4, h5, h6').forEach((el) => {
    if (el.tagName !== 'P') {
      if (!seenHeading) el.classList.add('pl-title');
      seenHeading = true;
      return;
    }
    // after the heading, a paragraph that is just a link (e.g. Download brochure): the
    // card's link, black and underlined with an arrow
    const link = el.querySelector('a[href]');
    if (seenHeading && link && el.textContent.trim() === link.textContent.trim()) {
      el.classList.add('pl-link');
      return;
    }
    // before the heading: label; after it: description
    el.classList.add(seenHeading ? 'pl-desc' : 'pl-label');
  });
}

/**
 * Decorates the Pillars style.
 * @param {Element} block the cards block
 * @param {HTMLUListElement} ul the card list
 */
/**
 * Scroll steps without the snap engine (a No Snap section): a wheel or swipe that starts over
 * the image steps one pillar per gesture, up or down; before the first or past the last pillar,
 * and outside the image, it scrolls the page. A gesture that stepped never also scrolls the
 * page (its momentum is held), and the snap engine leaves the gestures the panel takes alone.
 * @param {Element} block
 * @param {object} stepper from createGestureStepper
 * @param {function(): boolean} overImage the gesture started over the active image
 */
function stepFreely(block, stepper, overImage) {
  // a wheel gesture lasts until the wheel has been quiet for WHEEL_QUIET_MS: a trackpad's
  // momentum (its speed wobbling) or a spun mouse wheel is one gesture, one step
  let lastWheel = -Infinity;
  let wheelStepped = false;
  const canStep = (way) => (way > 0 ? stepper.canScrollDown() : stepper.canScrollUp());
  // the wheel gesture that stepped is still going: the rest of it stays on the panel
  const holding = () => wheelStepped && performance.now() - lastWheel <= WHEEL_QUIET_MS;
  const takes = (way) => overImage() && (canStep(way) || stepper.isBusy() || holding());
  ownGestures(block, takes);
  const step = (way) => {
    if (stepper.isBusy() || !canStep(way)) return false;
    if (way > 0) stepper.scrollDown();
    else stepper.scrollUp();
    return true;
  };

  block.addEventListener('wheel', (e) => {
    const now = performance.now();
    if (now - lastWheel > WHEEL_QUIET_MS) wheelStepped = false;
    lastWheel = now;
    if (!e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.ctrlKey) return;
    const way = Math.sign(e.deltaY);
    if (!takes(way)) return;
    e.preventDefault();
    if (!wheelStepped && step(way)) wheelStepped = true;
  }, { passive: false });

  // touch: decided on the first clear vertical move; a swipe the panel takes is all its own
  let touch = null;
  block.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    touch = e.touches.length === 1 && overImage()
      ? { x: t.clientX, y: t.clientY, mine: null } : null;
  }, { passive: true });
  block.addEventListener('touchmove', (e) => {
    if (!touch) return;
    const t = e.touches[0];
    const dx = t.clientX - touch.x;
    const dy = t.clientY - touch.y;
    if (touch.mine === null) {
      // on the first move: once the browser scrolls the page, it can't be stopped
      if (!dx && !dy) return;
      if (Math.abs(dy) <= Math.abs(dx)) {
        touch = null;
        return;
      }
      // finger up = the next pillar
      touch.way = dy < 0 ? 1 : -1;
      touch.mine = takes(touch.way);
      if (!touch.mine) {
        touch = null;
        return;
      }
    }
    if (e.cancelable) e.preventDefault();
    if (!touch.stepped && Math.abs(dy) >= TOUCH_STEP_PX) {
      touch.stepped = true;
      step(touch.way);
    }
  }, { passive: false });
  block.addEventListener('touchend', () => { touch = null; }, { passive: true });
  block.addEventListener('touchcancel', () => { touch = null; }, { passive: true });
}

export default function decoratePillars(block, ul) {
  const authoring = !!document.querySelector('[data-aue-resource]');
  [...ul.children].forEach((li) => {
    if (hasValidImage(li)) return;
    // Universal Editor can't restrict the asset type, so tell the author on
    // the card; on the site the card is left out
    if (authoring) {
      li.firstElementChild.className = 'card-image is-invalid';
      li.firstElementChild.prepend(note('Only JPG and PNG images are allowed. Replace this file with a .jpg or .png image.'));
    } else {
      li.remove();
    }
  });

  // Universal Editor can't cap the number of items either: warn the author,
  // and keep cards past the limit off the site
  if (authoring && ul.children.length > CARDS_MAX) {
    const extra = ul.children.length - CARDS_MAX;
    block.prepend(note(`Remove ${extra} card${extra === 1 ? '' : 's'}: Pillars takes at most ${CARDS_MAX} cards (now ${ul.children.length}).`));
  }
  if (!authoring) [...ul.children].slice(CARDS_MAX).forEach((li) => li.remove());

  const cards = [...ul.children];
  cards.forEach(classCard);

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (authoring || reduce || cards.length < 2) {
    block.classList.add('is-static');
    return;
  }

  // the corner marks around the text
  const frame = document.createElement('div');
  frame.className = 'pl-frame';
  frame.setAttribute('aria-hidden', 'true');

  // progress rail, one mark per pillar
  const rail = document.createElement('div');
  rail.className = 'pl-rail';
  rail.style.setProperty('--pl-count', cards.length);
  const marks = cards.map((li, i) => {
    const mark = document.createElement('button');
    mark.type = 'button';
    mark.className = 'pl-mark';
    const label = li.querySelector('.pl-label')?.textContent.trim() || `Pillar ${i + 1}`;
    mark.setAttribute('aria-label', label);
    mark.dataset.cta = `about-pillars:${token(label) || 'not-set'}:filter`;
    mark.dataset.ctaPosition = String(i + 1);
    mark.dataset.ctaText = label;
    rail.append(mark);
    return mark;
  });

  // stack the images: first on top (vertical, each wipes up to the next), or last on top
  // (horizontal, each next one slides in over the current)
  const horizontal = block.classList.contains('pillar-horizontal');
  cards.forEach((li, i) => li.style.setProperty('--pl-z', horizontal ? i + 1 : cards.length - i));

  let active = 0;
  const show = (to) => {
    active = Math.max(0, Math.min(cards.length - 1, to));
    block.style.setProperty('--active', active);
    cards.forEach((li, i) => {
      li.classList.toggle('is-active', i === active);
      li.classList.toggle('is-before', i < active);
      li.classList.toggle('is-next', i === active + 1);
      li.setAttribute('aria-hidden', String(i !== active));
    });
    marks.forEach((mark, i) => {
      if (i === active) mark.setAttribute('aria-current', 'step');
      else mark.removeAttribute('aria-current');
    });
  };
  marks.forEach((mark, i) => mark.addEventListener('click', () => show(i)));

  block.classList.add('is-stepped');
  // let the snap engine treat the block as one screen, not an inner scroller
  block.dataset.snapPassthrough = '';
  block.append(frame, rail);
  show(0);

  // one scroll gesture, one pillar; plain list if the snap engine doesn't start
  let busyUntil = 0;
  const stepper = createGestureStepper({
    count: cards.length,
    current: () => active,
    play: (to) => {
      busyUntil = performance.now() + stepMs(block);
      show(to);
    },
    busy: () => performance.now() < busyUntil,
  });
  // the snap engine asks before it pages (canScrollDown/Up): only a gesture over the image
  // steps the pillars; anywhere else, and upward once the section was reached from the
  // section below, it moves the page on to the next / previous section
  const section = block.closest('.section');
  let overImage = false;
  const onImage = (x, y) => {
    const r = block.querySelector('.card.is-active .card-image')?.getBoundingClientRect();
    return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  };
  window.addEventListener('wheel', (e) => {
    overImage = onImage(e.clientX, e.clientY);
  }, { capture: true, passive: true });
  window.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    overImage = !!t && onImage(t.clientX, t.clientY);
  }, { capture: true, passive: true });
  // authored No Snap: the section stays out of the snap (the engine would make it snap); a
  // gesture over the image steps the pillars itself, anywhere else the page scrolls freely
  if (section?.classList.contains('no-snap')) {
    stepFreely(block, stepper, () => overImage);
    return;
  }
  let fromBelow = false;
  document.addEventListener('snap:start', ({ detail }) => {
    if (detail?.to !== section) return;
    fromBelow = !!detail.from && detail.from.offsetTop > section.offsetTop;
  });
  const controller = {
    ...stepper,
    canScrollDown: () => overImage && stepper.canScrollDown(),
    canScrollUp: () => overImage && !fromBelow && stepper.canScrollUp(),
    scrollDown: () => {
      fromBelow = false;
      stepper.scrollDown();
    },
  };
  attachToSnap(section, controller, () => {
    block.classList.remove('is-stepped');
    block.classList.add('is-static');
    frame.remove();
    rail.remove();
    cards.forEach((li) => li.removeAttribute('aria-hidden'));
  });
}
