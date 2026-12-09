// Content under the header: wherever a section lays out text or a control (button, link, icon,
// tab) behind the fixed site header, it slides down to just below the header while the header
// shows, and slides back up while a Hide Header section has the header tucked away. What sits
// below it in the way (text, pictures, drawings) slides along by the same amount, so nothing runs
// into anything; a backdrop picture filling the section stays put. The shift is an additive
// animation on `translate`, so it adds to any motion the content has of its own (Combat arrivals,
// CSS transitions) instead of replacing it. Measured from the layout (offsetTop), so transforms
// (the shift included) don't count. Not in Universal Editor.

import { inEditor } from './utils/common.js';

// what can move; one inside another (a <p> in an <li>) moves with the outer one
const CONTENT = [
  'h1, h2, h3, h4, h5, h6, p, ul, ol, dl, blockquote, figure, figcaption, table',
  'a, button, label, input, select, textarea, [role="button"], [role="tab"], .icon',
  'picture, img, video, canvas, iframe',
].join(', ');
// what starts a move when it is behind the header: words or a control, not a picture
const CONTROL = 'a, button, input, select, textarea, [role="button"], [role="tab"], .icon';
const MEDIA = 'picture, img, video, canvas, iframe';
const FIELD = ':has(> :is(input, select, textarea))';
// what keeps room for the header itself (cards.css: the Combat carousel; the reserve journey and
// its status page, whose header floats over the car by design) or is left where it is: an article's
// text, scrolled freely under the header (shifted, it ran over the pictures that stayed put)
const OWN_ROOM = 'body.combat .cards.carousel, .reserve-flow, .reserve-status, .section.article-body';
// sections whose own reveal fades parts in and out (spec-table-showcase.js): only what shows counts
const SELF_FADING = '.specs-scrub';
// gap kept between the header and the text, in px
const GAP = 12;
// as the header's own slide (header-hide.css)
const DURATION = 500;
const EASING = 'cubic-bezier(0.215, 0.61, 0.355, 1)';
const TUCKED = 'header-tucked';

/** Top or left of an element in the page, ignoring transforms. */
const layoutOffset = (el, side) => {
  let value = 0;
  for (let e = el; e; e = e.offsetParent) value += e[side];
  return value;
};

/** Words of the element's own, not only in its children. */
const ownText = (el) => [...el.childNodes]
  .some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());

/** Whether a box starts a move when it is behind the header: words or a control. */
const startsMove = (el) => el.matches(CONTROL) || !!el.textContent.trim();

/** Whether a box fills most of another (a backdrop to it). */
const fills = (el, box) => el.offsetWidth >= 0.8 * box.offsetWidth
  && el.offsetHeight >= 0.6 * box.offsetHeight;
/** Whether a box fills all of another (a section's own background or frame). */
const fillsAll = (el, box) => el.offsetWidth >= 0.95 * box.offsetWidth
  && el.offsetHeight >= 0.9 * box.offsetHeight;

const clear = (color) => color === 'transparent' || /rgba?\([^)]*[,/]\s*0\)$/.test(color);
/** Whether a box shows a surface of its own: a fill, a border or a shadow (a card, a panel). */
const hasSurface = (cs) => !clear(cs.backgroundColor) || cs.backgroundImage !== 'none'
  || cs.boxShadow !== 'none'
  || ['Top', 'Right', 'Bottom', 'Left'].some((side) => parseFloat(cs[`border${side}Width`]) > 0
    && cs[`border${side}Style`] !== 'none' && !clear(cs[`border${side}Color`]));
/** Whether a box cuts off what moves out of it. */
const clips = (cs) => cs.overflowX !== 'visible' || cs.overflowY !== 'visible';

/**
 * The section's content boxes: outermost only, laid out and shown, with the frame they are laid
 * over when out of the flow (the box an absolutely placed one, or one inside it, sits on). A
 * card (a box with a surface of its own) is one box, its words and picture moving with it; a box
 * that clips (a carousel's stage) moves as a whole, so nothing is cut off. Not what is pinned to
 * the screen (position: fixed). No backdrops: a picture filling most of the section or of the
 * frame it is laid over, or anything filling all of the section.
 */
function contentBlocks(section) {
  const styles = new Map();
  const style = (el) => {
    if (!styles.has(el)) styles.set(el, getComputedStyle(el));
    return styles.get(el);
  };
  // the nearest box, itself or a parent within the section, placed out of the flow
  const anchorOf = (el) => {
    for (let e = el; e && e !== section; e = e.parentElement) {
      if (['absolute', 'fixed'].includes(style(e).position)) return e;
    }
    return null;
  };
  const backdrop = (el) => (startsMove(el) ? fillsAll(el, section) : fills(el, section));
  // faded out by the section's reveal (it never goes to exactly 0): neither moved nor in the way
  const selfFading = section.matches(SELF_FADING);
  const faded = (el) => {
    for (let e = el; e && e !== section; e = e.parentElement) {
      if (parseFloat(style(e).opacity) < 0.05) return true;
    }
    return false;
  };
  const boxes = [...section.querySelectorAll('*')].filter((el) => {
    if (!(el instanceof HTMLElement) || !el.offsetHeight || !el.offsetWidth) return false;
    if (el.closest(OWN_ROOM)) return false;
    if (selfFading && faded(el)) return false;
    const surface = hasSurface(style(el));
    // a form field (the box around a control) moves as one with its control: a field box left
    // behind would sit over the moved control and take its taps
    const field = el.matches(FIELD);
    if (!(el.matches(CONTENT) || ownText(el) || surface || field)) return false;
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) return false;
    // with something to show: words, a picture, a control or a surface (not an empty paragraph)
    if (!surface && !field && !el.matches(MEDIA) && !el.matches(CONTROL)
      && !el.textContent.trim()) {
      return false;
    }
    return !backdrop(el);
  });
  const outermost = (list) => list.filter((el) => !list.some((o) => o !== el && o.contains(el)));
  // inside a box that clips: that box moves instead, the outermost such one short of the section
  const lifted = outermost(boxes).map((el) => {
    let unit = el;
    for (let e = el.parentElement; e && e !== section; e = e.parentElement) {
      if (clips(style(e)) && !fillsAll(e, section)) unit = e;
    }
    return unit;
  });
  return outermost([...new Set(lifted)])
    .map((el) => {
      const anchor = anchorOf(el);
      return { el, anchor, frame: anchor ? anchor.offsetParent || section : null };
    })
    .filter(({ el, anchor, frame }) => !(anchor && style(anchor).position === 'fixed')
      && !(frame && !startsMove(el) && fills(el, frame)));
}

/** The text that moves together with a block under the header: its cell, or the section text. */
const groupOf = (el) => el.closest('.default-content-wrapper, .block > div > div') || el.parentElement;

export default function initHeaderClear(main) {
  if (!main || inEditor()) return;
  const { body, documentElement: root } = document;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  // element -> { shift: wanted while the header shows, at: px applied now, anim }
  const moved = new Map();
  let nav = null;
  let frame = 0;

  const offsetNow = (state) => {
    const { anim } = state;
    if (!anim || anim.playState !== 'running') return state.at;
    const { progress } = anim.effect.getComputedTiming();
    return state.from + (state.at - state.from) * (progress ?? 1);
  };

  /** Slides the element's extra offset to `to` px. */
  const slide = (el, to) => {
    const state = moved.get(el) || { at: 0 };
    if (state.at === to && state.anim) return;
    const from = offsetNow(state);
    state.anim?.cancel();
    // back in place: no animation left on it; forgotten once it no longer needs a shift at all
    const settle = () => {
      state.anim = null;
      if (!state.shift) moved.delete(el);
    };
    if (!to && !from) {
      state.at = 0;
      settle();
      return;
    }
    const anim = el.animate([{ translate: `0 ${from}px` }, { translate: `0 ${to}px` }], {
      duration: reduced.matches ? 0 : DURATION,
      easing: EASING,
      fill: 'forwards',
      composite: 'add',
    });
    anim.persist();
    Object.assign(state, { from, at: to, anim });
    moved.set(el, state);
    if (!to) {
      anim.finished.then(() => {
        if (state.anim !== anim) return;
        anim.cancel();
        settle();
      }).catch(() => {});
    }
  };

  const apply = () => {
    const tucked = body.classList.contains(TUCKED);
    moved.forEach((state, el) => slide(el, tucked ? 0 : state.shift));
  };

  const measure = () => {
    frame = 0;
    // the open mobile menu covers the page, and changes the header's size meanwhile
    if (!nav || root.classList.contains('is-nav-open')) return;
    // the header's own place, whether or not it is tucked away just now
    const navBottom = nav.offsetTop + nav.offsetHeight;
    const { left: navLeft, right: navRight } = nav.getBoundingClientRect();
    const band = navBottom + GAP;
    const wanted = new Map();
    main.querySelectorAll(':scope > .section').forEach((section) => {
      // its text scrolls inside it, already starting below the header (section-snap.js)
      if (section.classList.contains('has-text-scroll') || !section.offsetHeight) return;
      const sectionTop = layoutOffset(section, 'offsetTop');
      const blocks = contentBlocks(section).map(({ el, frame: over }) => ({
        el,
        frame: over,
        y: layoutOffset(el, 'offsetTop') - sectionTop,
        x: layoutOffset(el, 'offsetLeft'),
        w: el.offsetWidth,
        h: el.offsetHeight,
      }));
      const inBand = (b) => b.y < band && b.y + b.h > 0;
      const besides = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w;
      // what moves as one: content in the flow with the rest of its column; content laid over
      // a frame (labels on a drawing, a title on a video) with all else laid over that frame
      const setOf = (b) => blocks.filter((o) => (b.frame
        ? o.frame === b.frame : !o.frame && groupOf(b.el).contains(o.el)));
      const seeds = blocks.filter((b) => inBand(b) && startsMove(b.el)
        && b.x < navRight && b.x + b.w > navLeft);
      const done = new Set();
      seeds.forEach((seed) => {
        if (done.has(seed)) return;
        const moving = new Set(setOf(seed));
        moving.forEach((m) => done.add(m));
        const highest = Math.min(...[...moving].map((m) => m.y));
        const want = band - highest;
        // whatever is below in the way comes along, and what is below that, and so on
        let grew = true;
        while (grew) {
          grew = false;
          // eslint-disable-next-line no-loop-func
          blocks.filter((o) => !moving.has(o)).forEach((o) => {
            const inWay = [...moving].some((m) => besides(o, m)
              && o.y >= m.y + m.h - 1 && o.y < m.y + m.h + want + 4);
            if (!inWay) return;
            setOf(o).forEach((x) => moving.add(x));
            moving.add(o);
            grew = true;
          });
        }
        // no lower than the section's end
        const room = section.offsetHeight - Math.max(...[...moving].map((m) => m.y + m.h));
        const shift = Math.round(Math.min(want, room));
        if (shift < 1) return;
        moving.forEach((m) => wanted.set(m.el, Math.max(wanted.get(m.el) || 0, shift)));
      });
    });
    moved.forEach((state, el) => {
      if (!wanted.has(el)) state.shift = 0;
    });
    wanted.forEach((shift, el) => {
      const state = moved.get(el) || { at: 0 };
      state.shift = shift;
      moved.set(el, state);
    });
    apply();
  };
  const measureSoon = () => {
    if (!frame) frame = requestAnimationFrame(measure);
  };

  const sized = new ResizeObserver(measureSoon);
  const start = () => {
    nav = document.querySelector('header .nav');
    if (!nav) return false;
    sized.observe(nav);
    main.querySelectorAll(':scope > .section, :scope > .section > div')
      .forEach((el) => sized.observe(el));
    measureSoon();
    return true;
  };
  if (!start()) {
    // the header loads alongside the first section; wait for its bar
    const header = document.querySelector('header');
    if (!header) return;
    const waiting = new MutationObserver(() => {
      if (start()) waiting.disconnect();
    });
    waiting.observe(header, { childList: true, subtree: true });
  }

  window.addEventListener('load', measureSoon);
  document.fonts?.ready.then(measureSoon);
  window.addEventListener('resize', measureSoon);
  document.addEventListener('snap:end', measureSoon);
  // the header sliding away (Hide Header) or back
  let wasTucked = body.classList.contains(TUCKED);
  new MutationObserver(() => {
    const tucked = body.classList.contains(TUCKED);
    if (tucked !== wasTucked) {
      wasTucked = tucked;
      apply();
    }
  }).observe(body, { attributes: true, attributeFilter: ['class'] });
  // the mobile menu closing gives the header its bar size back
  let wasOpen = root.classList.contains('is-nav-open');
  new MutationObserver(() => {
    const open = root.classList.contains('is-nav-open');
    if (open !== wasOpen) {
      wasOpen = open;
      if (!open) measureSoon();
    }
  }).observe(root, { attributes: true, attributeFilter: ['class'] });
}
