// Section snap-scroll using GSAP Observer + ScrollToPlugin; skipped under prefers-reduced-motion.

// The parts that stand on their own are in section-snap/.

import createBarCover from './section-snap/bar-cover.js';
import createGeometry from './section-snap/geometry.js';
import createKeyboardSettle, { typingField } from './section-snap/keyboard-settle.js';
import { loadGsap, guardScrollUntilReady } from './section-snap/loader.js';
import { blockScrollRegistry } from './section-snap/registry.js';
import {
  canScrollFurther, eventOrigin, isSelfScrollable, keepsScroll, resolveGesture, sidewaysScroller,
  verticalScroller,
} from './section-snap/scroll-dom.js';
import createTextScroll, { textArea } from './section-snap/text-scroll.js';
import isCombat from './section-snap/theme.js';
import createWheelSpeed, { QUIET_MS } from './section-snap/wheel-speed.js';

export { default as initBarTint } from './section-snap/bar-tint.js';
export { preloadSectionSnap } from './section-snap/loader.js';
export { registerBlockScroll, unregisterBlockScroll } from './section-snap/registry.js';

/** Wire up section-by-section snapping with GSAP */
export default async function initSectionSnap(main) {
  const sections = [...main.querySelectorAll(':scope > .section')];
  if (sections.length < 2) return;
  // every section is No Snap (not a runway): the browser scrolls the page freely
  if (sections.every((section) => section.classList.contains('no-snap')
    && !section.classList.contains('scroll-runway'))) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // not in Universal Editor: snapping fights authors scrolling the canvas
  if (document.querySelector('[data-aue-resource]')) return;

  const guard = window.gsap && window.Observer && window.ScrollToPlugin
    ? null
    : guardScrollUntilReady();

  let gsap;
  try {
    gsap = await loadGsap();
  } catch (err) {
    guard?.release(); // never leave the page stuck without scroll
    throw err;
  }
  const { Observer, ScrollToPlugin } = window;
  if (!gsap || !Observer || !ScrollToPlugin) {
    guard?.release();
    return;
  }
  gsap.registerPlugin(Observer, ScrollToPlugin);
  const combat = isCombat();

  const footer = document.querySelector('footer');
  const {
    viewH, getStops, runways, runwayEnd, footerIndex, footerTall, activeRunways,
    runwayTop, withinRunway,
  } = createGeometry({
    sections,
    footer,
    // hairlines showed on phones only: on desktop the rounding left stops a pixel off
    wholePixels: combat && window.matchMedia('(pointer: coarse)').matches,
  });
  // a phone's momentum can't be stopped: moves out of native scroll wait until it slows
  const FAST_SCROLL = 0.4; // px/ms: an iPhone's momentum still runs on long above this
  const CALM_WAIT_MS = 80; // checked again this often while it is fast
  let nativeSpeed = 0;
  let nativeY = window.scrollY;
  let nativeAt = performance.now();
  let goingUp = false; // the page's last move (of a pixel or more) was up
  window.addEventListener('scroll', () => {
    const now = performance.now();
    const y = window.scrollY;
    nativeSpeed = Math.abs(y - nativeY) / Math.max(1, now - nativeAt);
    if (Math.abs(y - nativeY) >= 1) goingUp = y < nativeY;
    nativeY = y;
    nativeAt = now;
  }, { capture: true, passive: true });
  // native scroll still moving fast
  // eslint-disable-next-line no-use-before-define
  const coasting = () => !animating && nativeSpeed > FAST_SCROLL
    && performance.now() - nativeAt < CALM_WAIT_MS;

  let index = 0;
  let animating = false;
  let inRunway = false;

  const { barCover, placeBarCover } = createBarCover({
    sections, footer, combat, viewH, runwayTop,
  });

  // nearest stop to the current scroll position
  const syncIndex = () => {
    const stops = getStops();
    const y = window.scrollY;
    let nearest = 0;
    let best = Infinity;
    stops.forEach((top, i) => {
      // a runway rests anywhere from its top to its end
      const end = runways.includes(sections[i]) ? Math.max(top, runwayEnd(sections[i])) : top;
      const d = Math.max(0, top - y, y - end);
      if (d < best) { best = d; nearest = i; }
    });
    index = nearest;
  };
  syncIndex();

  // a section can hold up navigation with `section.dataset.snapBusy = 'true'` (unused today)
  const isSectionBusy = () => sections[index]?.dataset.snapBusy === 'true';

  // the element a stop belongs to: a section, or the footer for the final stop
  const stopElement = (i) => sections[i] || footer;

  // touch screens: a swipe is answered faster and the move starts at speed (it carries on the
  // keep the slower glide
  const touchScreen = window.matchMedia('(pointer: coarse)');
  const SNAP = () => (touchScreen.matches
    ? { duration: 0.75, ease: 'power3.out' }
    : { duration: 1.2, ease: 'power2.inOut' });

  // `align` (anchor links) also re-aligns a page that arrived off-stop at the same section
  const goTo = (target, align = false, motion = {}) => {
    const stops = getStops();
    const clamped = Math.min(Math.max(target, 0), stops.length - 1);
    if (animating || isSectionBusy()) return;
    if (clamped === index && !(align && Math.abs(window.scrollY - stops[clamped]) >= 2)) return;
    // stepping back up into a runway lands at its end, so it scrubs back from the last frame
    const y = motion.step && clamped < index && runways.includes(sections[clamped])
      ? runwayEnd(sections[clamped])
      : stops[clamped];
    // view: the screen height runway ends are measured with (wave-cut.js)
    const move = { from: stopElement(index), to: stopElement(clamped), view: viewH() };
    index = clamped;
    animating = true;
    // eslint-disable-next-line no-use-before-define
    syncLock();
    document.dispatchEvent(new CustomEvent('snap:start', { detail: move }));
    // the Observer stays enabled through the tween so native scroll can't fight it
    gsap.to(window, {
      scrollTo: { y, autoKill: false },
      duration: motion.duration ?? SNAP().duration,
      ease: motion.ease ?? SNAP().ease,
      onUpdate: placeBarCover,
      onComplete: () => {
        animating = false;
        document.dispatchEvent(new CustomEvent('snap:end', { detail: move }));
      },
    });
  };

  // a glide to a point in a No Snap section (an anchor link, the side nav): the snap's own
  // tween, so the free-scroll rules stand still while it runs; no snap:start / snap:end, as it
  // lands on no stop (blocks read those as a snap arriving)
  const glideTo = (y, i) => {
    if (animating) return;
    index = i;
    animating = true;
    // eslint-disable-next-line no-use-before-define
    syncLock();
    const full = SNAP().duration;
    const screens = Math.abs(y - window.scrollY) / viewH();
    gsap.to(window, {
      scrollTo: { y, autoKill: false },
      duration: Math.min(full * 1.25, Math.max(full * 0.6, full * (0.4 + 0.2 * screens))),
      ease: SNAP().ease,
      onUpdate: placeBarCover,
      onComplete: () => {
        animating = false;
        // eslint-disable-next-line no-use-before-define
        syncLock();
      },
    });
  };

  // trackpad/wheel momentum keeps firing after a step, which would read as a second gesture
  const NEW_GESTURE_MIN = 10; // ignore the tiny deltas at the end of a momentum tail
  const NOTCH_MIN = 50; // a single mouse-wheel notch is ~100, well above any decayed tail
  const NOTCH_GAP_MS = 100; // momentum events come much closer together than this
  let lastMag = 0;
  let lastNativeAt = -Infinity; // last wheel event handled by an inner scroller
  // A wheel delta that continues a momentum tail
  const isDecaying = (mag, prev) => (mag < NOTCH_MIN ? mag <= prev + 1 : mag < prev);
  const { swipeRose, waitForRise } = createWheelSpeed();
  let locked = false;
  // after leaving a .runway-stop runway, each step needs a new swipe
  let tailHold = false;
  let unlockTimer;
  const armUnlock = () => {
    clearTimeout(unlockTimer);
    unlockTimer = setTimeout(() => { locked = false; tailHold = false; }, QUIET_MS);
  };
  const lock = () => {
    locked = true;
    armUnlock();
  };
  // a new touch is always a new gesture, and one swipe takes one step at most
  let touchDown = false;
  let touchStepped = false;
  window.addEventListener('touchstart', () => {
    clearTimeout(unlockTimer);
    locked = false;
    tailHold = false;
    touchDown = true;
    touchStepped = false;
  }, { capture: true, passive: true });
  ['touchend', 'touchcancel'].forEach((type) => {
    window.addEventListener(type, (e) => {
      if (!e.touches.length) touchDown = false;
    }, { capture: true, passive: true });
  });

  // the mobile menu or a modal is open: the page behind it stays put
  const navOpen = () => document.documentElement.matches('.is-nav-open, .is-modal-open');

  // a block's step can open or close the way into a No Snap neighbour (boundaryFree), so the
  // scroll lock is checked again once the step has settled
  let relockTimer;
  const relockAfterStep = (controller) => {
    clearTimeout(relockTimer);
    const check = () => {
      if (controller.isBusy?.()) relockTimer = setTimeout(check, 50);
      // eslint-disable-next-line no-use-before-define
      else syncLock();
    };
    relockTimer = setTimeout(check, 0);
  };

  // a gesture steps the current section's registered block first, while it has steps
  const handleDirection = (direction) => {
    if (animating || locked || navOpen() || (touchDown && touchStepped)) return;
    // a swipe into a No Snap section is the browser's
    // eslint-disable-next-line no-use-before-define
    if (boundaryFree(direction)) return;
    lock();
    const controller = blockScrollRegistry.get(sections[index]);
    if (controller) {
      if (controller.isBusy?.()) {
        if (direction > 0) controller.hurryDown?.();
        return;
      }
      touchStepped = touchDown;
      if (direction > 0 && controller.canScrollDown?.()) {
        controller.scrollDown();
        relockAfterStep(controller);
        return;
      }
      if (direction < 0 && controller.canScrollUp?.()) {
        controller.scrollUp();
        relockAfterStep(controller);
        return;
      }
    }
    touchStepped = touchDown;
    // never a snap move into a No Snap section
    // eslint-disable-next-line no-use-before-define
    if (noSnapSections.includes(sections[index + direction])) return;
    goTo(index + direction, false, { step: true });
  };

  // Observer collapses a gesture into one onUp/onDown; the `animating` guard caps it to one step
  const observer = Observer.create({
    target: window,
    type: 'wheel,touch',
    wheelSpeed: -1,
    tolerance: 10,
    preventDefault: true,
    onUp: () => handleDirection(1),
    onDown: () => handleDirection(-1),
  });

  // independent reasons to keep the Observer off, so clearing one can't re-enable it early
  let overOverlay = false;
  let selecting = false;
  let mouseDown = false;
  let inHorizontalWheel = false;
  let inFreeWheel = false;
  let freeWheelTimer;

  // "No Snap" sections scroll natively, in and out
  const noSnapSections = sections.filter((section) => section.classList.contains('no-snap')
    && !section.classList.contains('scroll-runway'));
  const noSnapVisible = new Set();
  // in or beside one, an inner scroll at its end carries on into the page (styles.css):
  // otherwise a swipe on it into the free scroll moved nothing
  sections.forEach((section, i) => {
    const near = [sections[i - 1], section, sections[i + 1]];
    section.classList.toggle('chains-scroll', near.some((s) => noSnapSections.includes(s)));
  });

  createTextScroll({ sections, noSnapSections, runways });

  // the current section's text scroll area, if it has one
  const currentTextArea = () => (sections[index]?.classList.contains('has-text-scroll')
    ? textArea(sections[index]) : null);

  const EXIT_HOLD_MS = 250;
  const RUNWAY_END_SLACK = 12; // px
  let exitHoldUntil = 0;
  const boundaryFree = (direction) => {
    if (animating || inRunway || noSnapVisible.size > 0 || navOpen()
      || performance.now() < exitHoldUntil) return false;
    if (!noSnapSections.includes(sections[index + direction])) return false;
    const controller = blockScrollRegistry.get(sections[index]);
    if (controller?.isBusy?.()) return false;
    if (direction > 0 ? controller?.canScrollDown?.() : controller?.canScrollUp?.()) return false;
    // a runway opens downwards at its end (its own scroll can stop a few px short)
    if (direction > 0 && runways.includes(sections[index])) {
      return Math.abs(window.scrollY - runwayEnd(sections[index])) < RUNWAY_END_SLACK;
    }
    return Math.abs(window.scrollY - getStops()[index]) < 2;
  };

  const html = document.documentElement;
  // locked through every snap move too, so native momentum can't fight it
  const syncLock = () => html.classList.toggle(
    'snap-locked',
    animating || (!inRunway && noSnapVisible.size === 0 && !boundaryFree(1) && !boundaryFree(-1)),
  );
  document.addEventListener('snap:end', () => syncLock());
  const updateObserverState = () => {
    syncLock();
    if (overOverlay || selecting || mouseDown || inHorizontalWheel || inFreeWheel || inRunway
      || noSnapVisible.size > 0) {
      observer.disable();
    } else if (!observer.isEnabled) {
      // native scroll may have moved the page meanwhile: resync (not mid-tween)
      if (!animating) syncIndex();
      observer.enable();
    }
  };
  const setOverlayState = (next) => {
    if (next === overOverlay) return;
    overOverlay = next;
    updateObserverState();
  };

  // inside a runway, wheel/trackpad input is applied here (preventDefault + scrollTo), not natively
  if (runways.length || footer) {
    const SMOOTH_MIN = 40; // wheel notches (~100px) glide; trackpad pixel deltas apply directly
    let lastY = window.scrollY;
    let runwayIndex = -1;
    let targetY = null;
    let glide = 0;

    const stopGlide = () => {
      cancelAnimationFrame(glide);
      glide = 0;
      targetY = null;
    };
    // the section next to the runway that way is No Snap: it scrolls natively, so there is
    // no stop to glide to (a glide would fight the native scroll and the page would jump)
    const intoNoSnap = (direction) => noSnapSections.includes(sections[runwayIndex + direction]);
    const release = () => {
      stopGlide();
      inRunway = false;
      updateObserverState();
    };
    const handOver = (direction) => {
      if (intoNoSnap(direction)) { release(); return; }
      stopGlide();
      inRunway = false;
      updateObserverState();
      // step from the runway, not from the stop updateObserverState resynced to
      index = runwayIndex;
      lock();
      if (stopElement(runwayIndex)?.classList.contains('runway-stop')) tailHold = true;
      const stops = getStops();
      const target = Math.min(Math.max(runwayIndex + direction, 0), stops.length - 1);
      const remaining = Math.abs(stops[target] - window.scrollY) / viewH();
      const full = SNAP().duration;
      goTo(target, false, { duration: Math.min(full, Math.max(full / 2, remaining * full)) });
    };
    const glideStep = () => {
      const y = window.scrollY;
      const d = targetY - y;
      // the page scrolls in whole pixels, so a step under half a pixel rounds away
      if (Math.abs(d * 0.2) < 0.5) {
        window.scrollTo(0, targetY);
        placeBarCover();
        stopGlide();
        return;
      }
      window.scrollTo(0, y + d * 0.2);
      placeBarCover();
      glide = requestAnimationFrame(glideStep);
    };

    let lastWheelAt = -Infinity;
    // a trackpad swipe can open on deltas too small to leave an edge: its first larger one
    // still counts as the new gesture
    const OPENING_MAX = 2; // px
    let anyWheelAt = -Infinity; // any wheel event, in a runway or not
    let opening = false; // after a pause, only such small deltas so far
    window.addEventListener('wheel', (e) => {
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const now = performance.now();
      // tracked outside the runway too, so the momentum of the swipe into one isn't "new"
      if (now - anyWheelAt > QUIET_MS) opening = true;
      anyWheelAt = now;
      const opened = opening && Math.abs(delta) > OPENING_MAX;
      if (opened) opening = false;
      if (!inRunway || animating || e.ctrlKey || navOpen()) return;
      const section = stopElement(runwayIndex);
      const top = runwayTop(section);
      const end = runwayEnd(section);
      // a new gesture: after a pause, or the speed rising again; in a FAQ section also a
      // separate mouse wheel notch (with accordion.js, so scrolling on doesn't leave it stuck)
      const gap = now - lastWheelAt;
      const notch = gap > NOTCH_GAP_MS && Math.abs(delta) >= NOTCH_MIN
        && !!section.matches?.('.faq-columns, .faq-center');
      const fresh = gap > QUIET_MS || opened || swipeRose() || notch;
      lastWheelAt = now;
      const from = targetY ?? window.scrollY;
      const next = from + delta;
      // into a No Snap section: let go only once the page reaches the runway's edge
      const way = (next > end + 1 && 1) || (next < top - 1 && -1);
      // measured from the page, not from the glide target
      const toFree = !!way && intoNoSnap(way);
      if (toFree && Math.abs(window.scrollY - (way > 0 ? end : top)) < RUNWAY_END_SLACK) {
        release();
        return;
      }
      if (e.cancelable) e.preventDefault();
      else return; // already latched natively (rare): left to the scroll listener
      // a .runway-stop section holds a swipe at its edge; only a new one leaves it
      const holds = section.classList?.contains('runway-stop');
      const atEdge = (edge) => Math.abs(from - edge) <= 1;
      const leaves = (edge) => !holds || (fresh && atEdge(edge));
      // the footer ends the page: past its end there is nothing to hand over to
      if (way > 0 && !toFree && runwayIndex < footerIndex && leaves(end)) {
        waitForRise();
        handOver(1);
        return;
      }
      if (way < 0 && !toFree && runwayIndex > 0 && leaves(top)) {
        waitForRise();
        handOver(-1);
        return;
      }
      // the swipe that reaches the edge stops there
      if (holds && way && !atEdge(way > 0 ? end : top)) waitForRise();
      const clamped = Math.min(Math.max(next, top), end);
      if (!glide && Math.abs(delta) < SMOOTH_MIN) {
        window.scrollTo(0, clamped);
        placeBarCover();
        return;
      }
      targetY = clamped;
      if (!glide) glide = requestAnimationFrame(glideStep);
    }, { capture: true, passive: false });

    // touch in a .runway-stop runway is driven here too, so iOS momentum can't carry past its edge
    const TOUCH_SLOP = 6;
    let drag = null;
    let coast = 0;
    const stopCoast = () => { cancelAnimationFrame(coast); coast = 0; };
    // a footer taller than the screen too: native momentum fought the snap out of it
    const holdsTouch = () => {
      const el = stopElement(runwayIndex);
      return inRunway && !animating && !navOpen()
        && (el === footer || !!el?.classList?.contains('runway-stop'));
    };
    window.addEventListener('touchstart', (e) => {
      stopCoast();
      drag = null;
      const el = e.composedPath ? e.composedPath()[0] : e.target;
      if (e.touches.length !== 1 || !holdsTouch() || isSelfScrollable(el)
        || sidewaysScroller(el)) return;
      const t = e.touches[0];
      drag = {
        x: t.clientX, y: t.clientY, lastY: t.clientY, from: window.scrollY, at: performance.now(), v: 0, axis: '',
      };
    }, { capture: true, passive: true });
    window.addEventListener('touchmove', (e) => {
      if (!drag || e.touches.length !== 1) return;
      if (!holdsTouch() || (!e.cancelable && !drag.axis)) { drag = null; return; }
      const t = e.touches[0];
      if (!drag.axis) {
        const dx = Math.abs(t.clientX - drag.x);
        const dy = Math.abs(t.clientY - drag.y);
        if (dx < TOUCH_SLOP && dy < TOUCH_SLOP) { e.preventDefault(); return; }
        drag.axis = dy > dx ? 'y' : 'x';
      }
      if (drag.axis !== 'y') return;
      if (e.cancelable) e.preventDefault();
      const section = stopElement(runwayIndex);
      const top = runwayTop(section);
      const end = runwayEnd(section);
      const now = performance.now();
      const delta = drag.lastY - t.clientY; // finger up = page down
      const v = delta / Math.max(1, now - drag.at);
      drag.v = drag.v * 0.2 + v * 0.8;
      drag.lastY = t.clientY;
      drag.at = now;
      const next = window.scrollY + delta;
      const way = (next > end + 1 && 1) || (next < top - 1 && -1);
      // only a swipe that started at the edge leaves
      const edge = way > 0 ? end : top;
      const canLeave = way > 0 ? runwayIndex < footerIndex : runwayIndex > 0;
      if (way && canLeave && Math.abs(drag.from - edge) <= 1) {
        drag = null;
        handOver(way);
        return;
      }
      window.scrollTo(0, Math.min(Math.max(next, top), end));
      placeBarCover();
    }, { capture: true, passive: false });
    const endDrag = () => {
      if (!drag) return;
      // momentum, stopping at the edge
      let v = performance.now() - drag.at > 80 || drag.axis !== 'y' ? 0 : drag.v;
      drag = null;
      let last = performance.now();
      const run = (now) => {
        const dt = Math.max(1, now - last);
        last = now;
        v *= 0.995 ** dt;
        if (Math.abs(v) < 0.02 || !holdsTouch()) { stopCoast(); return; }
        const section = stopElement(runwayIndex);
        const top = runwayTop(section);
        const end = runwayEnd(section);
        const y = Math.min(Math.max(window.scrollY + v * dt, top), end);
        window.scrollTo(0, y);
        placeBarCover();
        if (y === top || y === end) { stopCoast(); return; }
        coast = requestAnimationFrame(run);
      };
      coast = requestAnimationFrame(run);
    };
    window.addEventListener('touchend', endDrag, { capture: true, passive: true });
    window.addEventListener('touchcancel', () => { drag = null; }, { capture: true, passive: true });

    const onRunwayScroll = () => {
      const y = window.scrollY;
      const direction = y >= lastY ? 1 : -1;
      lastY = y;
      // A snap tween may pass through a runway's edge on its way out
      if (animating) return;
      const active = activeRunways().find((section) => withinRunway(section, y, 1));
      if (active) {
        runwayIndex = active === footer ? footerIndex : sections.indexOf(active);
        index = runwayIndex;
        if (!inRunway) {
          inRunway = true;
          updateObserverState();
        }
        return;
      }
      if (!inRunway || animating) return;
      // the footer shrank to fit the screen (its accordion closed): rest on its stop
      if (runwayIndex === footerIndex && !footerTall()) {
        stopGlide();
        inRunway = false;
        updateObserverState();
        index = footerIndex;
        const stop = getStops()[footerIndex];
        if (Math.abs(window.scrollY - stop) >= 2) window.scrollTo({ top: stop, behavior: 'instant' });
        return;
      }
      // a finger still on the screen drags the page natively, and a touch scroll can't be
      if (touchDown) return;
      if (coasting()) {
        setTimeout(onRunwayScroll, CALM_WAIT_MS);
        return;
      }
      handOver(direction);
    };
    window.addEventListener('scroll', onRunwayScroll, { passive: true });
    document.addEventListener('snap:end', onRunwayScroll);
    onRunwayScroll();

    // a move started from outside the runway code (a link, the side navigation, window.snap)
    // leaves the runway too: still marked inside it, the page was sent on again on arrival
    document.addEventListener('snap:start', () => {
      if (!inRunway) return;
      release();
    });

    // the finger lifted outside the runway it was dragging: snap on, the way it left. The page
    ['touchend', 'touchcancel'].forEach((type) => {
      window.addEventListener(type, (e) => {
        // eslint-disable-next-line no-use-before-define
        if (e.touches.length || !inRunway || animating || wallCoast) return;
        const y = window.scrollY;
        const section = stopElement(runwayIndex);
        if (!section || withinRunway(section, y, 1)) return;
        html.classList.add('snap-locked');
        window.scrollTo({ top: y, behavior: 'instant' });
        handOver(y < runwayTop(section) ? -1 : 1);
      }, { passive: true });
    });

    // the footer changes height (it loads late, its accordion opens and closes)
    if (footer) {
      new ResizeObserver(() => {
        if (animating) return;
        onRunwayScroll();
        // eslint-disable-next-line no-use-before-define
        if (!inRunway && index === footerIndex) realign();
      }).observe(footer);
    }
  }

  // the Observer preventDefaults every pointerdown, which blocks mouse drag-to-select
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse') return;
    mouseDown = true;
    updateObserverState();
  }, { capture: true });
  const clearMouseDown = (e) => {
    if (e.pointerType !== 'mouse') return;
    mouseDown = false;
    updateObserverState();
  };
  document.addEventListener('pointerup', clearMouseDown, { capture: true });
  document.addEventListener('pointercancel', clearMouseDown, { capture: true });

  // touch long-press-to-select
  document.addEventListener('selectstart', () => {
    selecting = true;
    updateObserverState();
  });
  const clearSelecting = () => {
    if (!selecting) return;
    selecting = false;
    updateObserverState();
  };
  ['pointerup', 'pointercancel', 'touchend', 'touchcancel'].forEach((type) => {
    document.addEventListener(type, clearSelecting);
  });
  // capture, so the Observer is re-enabled before its own window listener sees this touch
  document.addEventListener('touchstart', clearSelecting, { capture: true, passive: true });

  document.addEventListener('pointermove', (e) => setOverlayState(isSelfScrollable(eventOrigin(e))), { passive: true });
  document.addEventListener('touchstart', (e) => setOverlayState(isSelfScrollable(eventOrigin(e))), { capture: true, passive: true });
  // A sideways swipe always drifts vertically too, and the Observer would page on that drift
  const AXIS_LOCK = 6; // px of travel before the axis is decided
  const VERTICAL_BIAS = 1.8; // vertical must beat horizontal by this factor to count as vertical
  let zoneAxis = '';
  let zoneX = 0;
  let zoneY = 0;
  let zoneScroller = null;
  // this touch scrolls natively into a No Snap section (see boundaryFree)
  let zoneFree = false;
  let zoneFirstMove = false;
  let zoneVScroller = null;
  let zonePaged = false;
  // a No Snap section partly on screen (`index` is stale there): the stop a swipe on `scroller`
  // pages to, -1 when the browser scrolls it. Back to its section's own stop first; resting on
  // that stop with the list at its end, on to a snapping neighbour
  const freePageTarget = (scroller, direction) => {
    const own = sections.findIndex((section) => section.contains(scroller));
    if (own < 0 || noSnapSections.includes(sections[own])) return -1;
    const ahead = (getStops()[own] - window.scrollY) * direction;
    if (ahead >= 2) return own;
    const next = sections[own + direction];
    if (ahead <= -2 || canScrollFurther(scroller, direction)
      || !next || noSnapSections.includes(next)) return -1;
    return own + direction;
  };
  window.addEventListener('touchstart', (e) => {
    zoneAxis = '';
    zoneScroller = null;
    zoneVScroller = null;
    zoneFree = false;
    zonePaged = false;
    zoneFirstMove = true;
    if (e.touches.length !== 1) return;
    zoneX = e.touches[0].clientX;
    zoneY = e.touches[0].clientY;
    zoneScroller = sidewaysScroller(eventOrigin(e));
    zoneVScroller = verticalScroller(eventOrigin(e));
  }, { capture: true, passive: true });
  window.addEventListener('touchmove', (e) => {
    if (e.touches.length !== 1) return;
    if (zoneFree) { e.stopPropagation(); return; }
    if (zonePaged) {
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
      return;
    }
    const towards = zoneY > e.touches[0].clientY ? 1 : -1; // finger up = page down
    if (zoneFirstMove) {
      zoneFirstMove = false;
      const onBoundary = boundaryFree(1) || boundaryFree(-1);
      // (not a list with room that way: preventing the first move would freeze it)
      const listMoves = zoneVScroller && canScrollFurther(zoneVScroller, towards);
      if (onBoundary && !boundaryFree(towards) && !zoneScroller && !listMoves
        && e.cancelable) e.preventDefault();
    }
    if (!zoneAxis) {
      const dx = Math.abs(e.touches[0].clientX - zoneX);
      const dy = Math.abs(e.touches[0].clientY - zoneY);
      if (dx < AXIS_LOCK && dy < AXIS_LOCK) { e.stopPropagation(); return; }
      zoneAxis = dy > dx * VERTICAL_BIAS ? 'y' : 'x';
      // a vertical swipe into a No Snap section: left to the browser
      if (zoneAxis === 'y' && boundaryFree(towards)) {
        zoneFree = true;
        e.stopPropagation();
        return;
      }
      if (zoneAxis === 'y' && zoneVScroller && overOverlay) {
        const free = noSnapVisible.size > 0;
        const target = free ? freePageTarget(zoneVScroller, towards) : -1;
        if (free ? target >= 0 : !canScrollFurther(zoneVScroller, towards)) {
          zonePaged = true;
          e.stopPropagation();
          if (e.cancelable) e.preventDefault();
          if (free) goTo(target, true);
          else handleDirection(towards);
          return;
        }
      }
    }
    if (zoneAxis === 'x') {
      e.stopPropagation();
      if (e.cancelable && !zoneScroller) e.preventDefault();
    }
  }, { capture: true, passive: false });

  // a sideways swipe keeps its drift and zero-delta end/momentum events, or Safari's snap shakes
  let sidewaysUntil = 0;
  let sidewaysTimer;
  const endSideways = () => {
    clearTimeout(sidewaysTimer);
    sidewaysUntil = 0;
    inHorizontalWheel = false;
    updateObserverState();
  };
  // not passive: the 'swallow' case calls preventDefault() directly
  document.addEventListener('wheel', (e) => {
    const now = performance.now();
    const sideways = !(Math.abs(e.deltaY) > Math.abs(e.deltaX) * VERTICAL_BIAS) && e.deltaX;
    if (sideways || (now < sidewaysUntil && Math.abs(e.deltaY) < NEW_GESTURE_MIN)) {
      sidewaysUntil = now + QUIET_MS;
      inHorizontalWheel = true;
      updateObserverState();
      clearTimeout(sidewaysTimer);
      sidewaysTimer = setTimeout(endSideways, QUIET_MS);
      return;
    }
    if (sidewaysUntil) endSideways();
    const mag = Math.abs(e.deltaY);
    if (locked) {
      // momentum only decays, so after the tween a strong or growing delta is a new gesture
      const isNew = tailHold ? swipeRose() : (mag >= NOTCH_MIN || mag > lastMag * 1.5);
      if (!animating && mag >= NEW_GESTURE_MIN && isNew) {
        if (tailHold) waitForRise();
        clearTimeout(unlockTimer);
        locked = false;
      } else {
        armUnlock(); // momentum tail of the previous gesture: extend the lock
      }
    }
    const prevMag = lastMag;
    lastMag = mag;
    const direction = e.deltaY > 0 ? 1 : -1;
    const result = resolveGesture(eventOrigin(e), direction);
    if (result?.mode === 'native') {
      lastNativeAt = now;
      // an inner scroll (a long text, the register form) took this
      clearTimeout(unlockTimer);
      locked = false;
    }
    let isNativeTail = result === null && now - lastNativeAt < QUIET_MS;
    if (isNativeTail && !isDecaying(mag, prevMag)) {
      isNativeTail = false;
      lastNativeAt = -Infinity;
    }
    if (isNativeTail) lastNativeAt = now;
    setOverlayState(result !== null || isNativeTail);
    if (result?.mode === 'swallow' || isNativeTail) e.preventDefault();
    // into a No Snap section from the stop next to it
    if (result === null && !isNativeTail && !locked && boundaryFree(direction)) {
      inFreeWheel = true;
      updateObserverState();
      clearTimeout(freeWheelTimer);
      freeWheelTimer = setTimeout(() => { inFreeWheel = false; updateObserverState(); }, QUIET_MS);
    }
  }, { capture: true, passive: false });

  // keyboard paging; not in form fields, runways or No Snap sections (native scroll)
  const isFormField = (el) => el?.closest?.('input, textarea, select, [contenteditable="true"]');
  // Space (Shift+Space) pages too, unless it belongs to the focused control
  const usesSpace = (el) => el?.closest?.('button, a[href], summary, video, audio, [role="button"], [role="tab"], [role="checkbox"], [role="menuitem"]');
  const keyDirection = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) return 1;
    if (e.key === 'ArrowUp' || e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) return -1;
    return 0;
  };
  window.addEventListener('keydown', (e) => {
    if (isFormField(e.target) || inRunway || noSnapVisible.size > 0 || navOpen()) return;
    // into a No Snap section: the browser scrolls
    const keyDir = keyDirection(e);
    if (keyDir && boundaryFree(keyDir)) return;
    // text scrolling inside the current section reads on before the page moves
    const area = keyDir && !(e.key === ' ' && usesSpace(e.target)) ? currentTextArea() : null;
    if (area && canScrollFurther(area, keyDir)) {
      e.preventDefault();
      const step = e.key.startsWith('Arrow') ? 60 : area.clientHeight * 0.85;
      area.scrollBy({ top: keyDir * step, behavior: 'smooth' });
      return;
    }
    if (e.key === ' ' && !e.repeat && !usesSpace(e.target)) {
      e.preventDefault();
      handleDirection(e.shiftKey ? -1 : 1);
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'PageDown') { e.preventDefault(); handleDirection(1); return; }
    if (e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); handleDirection(-1); return; }
    if (e.key === 'Home') { e.preventDefault(); goTo(0); return; }
    if (e.key === 'End') { e.preventDefault(); goTo(getStops().length - 1); }
  });

  // snap to an anchor's section; `instant` (a deep link on load) jumps into a No Snap one
  const snapToHash = (hash, instant = false) => {
    if (!hash || hash === '#') return false;
    let target;
    try {
      target = document.getElementById(decodeURIComponent(hash.slice(1)));
    } catch {
      target = document.getElementById(hash.slice(1));
    }
    if (!target) return false;
    const targetSection = target.closest('.section');
    const sectionIndex = targetSection ? sections.indexOf(targetSection) : -1;
    // in a No Snap section
    if (noSnapSections.includes(targetSection)) {
      const sectionTop = targetSection.offsetTop;
      const targetTop = target.getBoundingClientRect().top + window.scrollY;
      const top = targetTop - sectionTop < window.innerHeight ? sectionTop : targetTop;
      if (instant || animating) {
        window.scrollTo({ top, behavior: 'instant' });
        index = sectionIndex;
      } else {
        glideTo(top, sectionIndex);
      }
      return true;
    }
    goTo(sectionIndex >= 0 ? sectionIndex : getStops().length - 1, true);
    return true;
  };

  // same-page anchor clicks: the snap drives the scroll, not the native jump
  document.addEventListener('click', (e) => {
    const link = e.target.closest?.('a[href]');
    if (!link) return;
    const href = link.getAttribute('href');
    if (!href || !href.includes('#')) return;
    let url;
    try {
      url = new URL(href, window.location.href);
    } catch {
      return;
    }
    if (url.pathname !== window.location.pathname || url.origin !== window.location.origin) return;
    if (!url.hash || url.hash === '#') return;
    // a hash whose target isn't on this page is left to the browser
    if (!document.getElementById(decodeURIComponent(url.hash.slice(1)))) return;
    e.preventDefault();
    if (url.hash !== window.location.hash) {
      window.history.pushState(null, '', url.hash);
    }
    snapToHash(url.hash);
  });

  window.addEventListener('hashchange', () => { snapToHash(window.location.hash); });

  // deep link / reload: settle on the hash's stop, and once more after late layout shifts
  if (window.location.hash) {
    snapToHash(window.location.hash, true);
    const realign = () => window.setTimeout(() => {
      if (!animating) snapToHash(window.location.hash, true);
    }, 300);
    if (document.readyState === 'complete') realign();
    else window.addEventListener('load', realign, { once: true });
  }

  // recompute after resize and layout shifts (the footer loads lazily, images settle by load)
  if (document.readyState !== 'complete') window.addEventListener('load', syncIndex, { once: true });
  // not mid-move: iOS Safari resizes as its bars change, and the move's target is already the index
  window.addEventListener('resize', () => { if (!animating) syncIndex(); });

  const engineIdle = () => {
    if (animating || inRunway || overOverlay || selecting || mouseDown || navOpen()
      || noSnapVisible.size > 0) return false;
    const y = window.scrollY;
    return !activeRunways().some((r) => withinRunway(r, y, 2));
  };
  // out of a No Snap zone with the finger still down: settles when it lifts
  let exitPending = false;
  const restingOff = () => engineIdle() && !touchDown && !typingField(document.activeElement)
    // eslint-disable-next-line no-use-before-define
    && !keyboard.isHolding() && !exitPending;
  const jumpTo = (i) => {
    const top = getStops()[i];
    if (top === undefined) return;
    if (Math.abs(window.scrollY - top) >= 2) window.scrollTo({ top, behavior: 'instant' });
    index = i;
  };
  const realign = () => {
    if (!restingOff()) return;
    syncIndex();
    jumpTo(index);
  };
  const holdAfterExit = () => {
    lock();
    exitHoldUntil = performance.now() + EXIT_HOLD_MS;
    window.setTimeout(syncLock, EXIT_HOLD_MS + 20);
  };
  // touch: stop the momentum where it is, then glide to the nearest stop (a jump there shook)
  const glideOutOfZone = () => {
    exitPending = false;
    if (animating || inRunway || noSnapVisible.size > 0 || navOpen()) return;
    if (coasting()) {
      setTimeout(() => { if (!touchDown) glideOutOfZone(); }, CALM_WAIT_MS);
      return;
    }
    syncIndex();
    holdAfterExit();
    html.classList.add('snap-locked');
    window.scrollTo({ top: window.scrollY, behavior: 'instant' });
    const away = Math.abs(getStops()[index] - window.scrollY) / viewH();
    const full = SNAP().duration;
    goTo(index, true, { duration: Math.min(full, Math.max(full / 2, away * full)) });
  };
  ['touchend', 'touchcancel'].forEach((type) => {
    window.addEventListener(type, (e) => {
      if (!e.touches.length && exitPending) glideOutOfZone();
    }, { passive: true });
  });
  // No Snap zones are scrolled here (touch, wheel) and always end on the stops at their edges
  // where a scroll in `direction` ends: a stop, ±Infinity with none that way, null if not ours
  const wallToward = (direction) => {
    if (!noSnapSections.length || animating || navOpen()) return null;
    const y = window.scrollY;
    // up out of a tall footer into a No Snap section above
    const fromFooter = inRunway && direction < 0 && !!footer && y >= runwayTop(footer) - 2
      && noSnapSections.includes(sections[footerIndex - 1]);
    // down out of a runway's end into a No Snap section
    const fromRunwayEnd = inRunway && direction > 0 && runways.includes(sections[index])
      && noSnapSections.includes(sections[index + 1])
      && Math.abs(y - runwayEnd(sections[index])) < RUNWAY_END_SLACK;
    const fromRunway = fromFooter || fromRunwayEnd;
    if (inRunway && !fromRunway) return null;
    if (!fromRunway && !noSnapVisible.size && !boundaryFree(direction)) return null;
    let nearest = Infinity;
    let wall = null;
    getStops().forEach((stop, i) => {
      // a snapping section (or the footer) beyond a No Snap section, this way
      if (noSnapSections.includes(sections[i])
        || !noSnapSections.includes(sections[i - direction])) return;
      const at = direction < 0 && runways.includes(sections[i]) ? runwayEnd(sections[i]) : stop;
      const away = (at - y) * direction;
      if (away > 1 && away < nearest) {
        nearest = away;
        wall = at;
      }
    });
    if (wall !== null) return wall;
    // no stop that way: also from a stop at the zone's edge (a last section under No Snap ones),
    // or the swipe back into the zone would scroll nothing
    return noSnapVisible.size || boundaryFree(direction) ? direction * Infinity : null;
  };
  const within = (value, min, max) => Math.min(max, Math.max(min, value));
  // momentum here: slower and shorter than the browser's
  const FLICK_MAX = 2; // px/ms, the fastest it starts
  const FLICK_DECAY = 0.996; // per ms (the browser's is 0.998: it carried four times as far)
  const WHEEL_PACE = 0.6; // of the wheel's own distance
  let wallDrag = null;
  let wallCoast = 0; // the momentum's frame, 0 when still
  let wallCaught = false; // this touch stopped the momentum
  const stopWallCoast = () => { cancelAnimationFrame(wallCoast); wallCoast = 0; };
  // a touch begun during a snap move is taken once the move ends
  let lateTouch = false;
  const startWallDrag = (e) => {
    // direction unknown yet: both ends
    const up = wallToward(-1);
    const down = wallToward(1);
    if (up === null && down === null) return;
    const { clientX: x, clientY: y } = e.touches[0];
    wallDrag = {
      up, down, origin: eventOrigin(e), x, y, lastY: y, at: performance.now(), v: 0, held: false,
    };
  };
  window.addEventListener('touchstart', (e) => {
    wallCaught = wallCoast !== 0;
    stopWallCoast();
    wallDrag = null;
    lateTouch = false;
    if (e.touches.length !== 1) return;
    if (animating) {
      lateTouch = true;
      return;
    }
    startWallDrag(e);
  }, { capture: true, passive: true });
  window.addEventListener('touchmove', (e) => {
    if (!wallDrag && lateTouch && !animating && e.touches.length === 1) {
      lateTouch = false;
      startWallDrag(e);
      if (wallDrag && e.cancelable) e.preventDefault();
    }
    if (!wallDrag) return;
    if (e.touches.length !== 1 || (!wallDrag.held && !e.cancelable)) { wallDrag = null; return; }
    const { clientX: x, clientY: y } = e.touches[0];
    if (!wallDrag.held) {
      const dx = Math.abs(x - wallDrag.x);
      const dy = y - wallDrag.y; // finger down = page up
      // decided on the first real move
      if (!dx && !dy) { e.preventDefault(); return; }
      const direction = dy > 0 ? -1 : 1;
      const { up, down, origin } = wallDrag;
      if (Math.abs(dy) <= dx || (direction < 0 ? up : down) === null
        || keepsScroll(origin, direction)) { wallDrag = null; return; }
      // dragged back no further than the other end or the start
      const home = noSnapVisible.size ? null : window.scrollY;
      wallDrag.min = up ?? home ?? -Infinity;
      wallDrag.max = down ?? home ?? Infinity;
      wallDrag.pos = window.scrollY;
      wallDrag.start = window.scrollY;
      wallDrag.held = true;
    }
    if (e.cancelable) e.preventDefault();
    // the snap mustn't page on it too
    e.stopPropagation();
    touchStepped = true;
    const now = performance.now();
    const delta = wallDrag.lastY - y;
    wallDrag.v = wallDrag.v * 0.2 + (delta / Math.max(1, now - wallDrag.at)) * 0.8;
    wallDrag.lastY = y;
    wallDrag.at = now;
    // follow the real position (Safari may shift it)
    if (Math.abs(window.scrollY - wallDrag.pos) > 1) wallDrag.pos = window.scrollY;
    wallDrag.pos = within(wallDrag.pos + delta, wallDrag.min, wallDrag.max);
    window.scrollTo({ top: wallDrag.pos, behavior: 'instant' });
    // clamped at the page's ends
    if (Math.abs(wallDrag.pos - window.scrollY) > 1) wallDrag.pos = window.scrollY;
    placeBarCover();
  }, { capture: true, passive: false });
  // once the section beyond shows, the momentum eases to rest exactly on its stop
  const LAND_MIN_MS = 300;
  const LAND_MAX_MS = 750;
  const landOn = (wall, startY, speed) => {
    let from = startY;
    let d = wall - from;
    const way = Math.sign(d);
    // starts at the swipe's speed, ends at 0 on the stop
    const v0 = Math.max(0, speed * way);
    const T = within(v0 > 0.05 ? (2 * Math.abs(d)) / v0 : LAND_MAX_MS, LAND_MIN_MS, LAND_MAX_MS);
    const start = performance.now();
    let last = from;
    const step = (now) => {
      if (animating || navOpen()) { wallCoast = 0; return; }
      // never below 0 (a frame can predate the start)
      const t = Math.min(1, Math.max(0, (now - start) / T));
      // carry on from where Safari moved the page (its toolbar)
      const drift = window.scrollY - last;
      if (Math.abs(drift) > 1) {
        from += drift;
        d = wall - from;
      }
      // quadratic ease-out
      const y = from + d * (1 - (1 - t) ** 2);
      window.scrollTo({ top: t >= 1 ? wall : y, behavior: 'instant' });
      last = window.scrollY;
      placeBarCover();
      wallCoast = t < 1 ? requestAnimationFrame(step) : 0;
    };
    wallCoast = requestAnimationFrame(step);
  };
  // the finite stop a scroll `way` lands on once its section is on screen, else null
  const landing = (min, max, pos, way) => {
    const wall = way < 0 ? min : max;
    if (!Number.isFinite(wall)) return null;
    return Math.abs(wall - pos) < viewH() - 1 ? wall : null;
  };
  // a No Snap section marked data-snap-rest (the dealer form on phones) is seen in full: a
  // scroll that set off before its edge rests with that edge on the screen's edge, and only the
  // next one moves on to the stop beyond
  const restBefore = (wall, way, start) => {
    const rest = wall - way * viewH();
    if ((rest - start) * way <= 1) return wall;
    // the zone's edge at the wall: the section ending there (down) or starting there (up)
    const edge = way > 0 ? wall : rest;
    const marked = noSnapSections.some((section) => {
      if (!section.hasAttribute('data-snap-rest')) return false;
      const top = section.getBoundingClientRect().top + window.scrollY;
      return Math.abs((way > 0 ? top + section.offsetHeight : top) - edge) < 2;
    });
    return marked ? rest : wall;
  };

  const endWallDrag = (e) => {
    // a tap that stops the momentum presses nothing
    if (wallCaught && e.cancelable) e.preventDefault();
    wallCaught = false;
    if (!wallDrag?.held) { wallDrag = null; return; }
    const { min, max, start } = wallDrag;
    let pos = window.scrollY;
    let v = within(wallDrag.v, -FLICK_MAX, FLICK_MAX);
    // none if the finger rested before lifting
    if (e.type === 'touchcancel' || performance.now() - wallDrag.at > 80) v = 0;
    // lands the way it swiped, even if the finger moved back a little
    const swiped = Math.sign(pos - wallDrag.start) || Math.sign(wallDrag.v);
    wallDrag = null;
    if (v * swiped < 0 || Math.abs(v) < 0.3) v = 0;
    // section already showing: land on its stop
    const way = Math.sign(v) || swiped;
    const now0 = way ? landing(min, max, pos, way) : null;
    if (now0 !== null) {
      landOn(restBefore(now0, way, start), pos, v);
      return;
    }
    let last = performance.now();
    const run = (now) => {
      const dt = Math.max(0, now - last);
      last = now;
      v *= FLICK_DECAY ** dt;
      if (Math.abs(v) < 0.02 || animating || navOpen()) { wallCoast = 0; return; }
      const land = landing(min, max, pos, Math.sign(v));
      if (land !== null) {
        landOn(restBefore(land, Math.sign(v), start), pos, v);
        return;
      }
      if (Math.abs(window.scrollY - pos) > 1) pos = window.scrollY;
      pos = within(pos + v * dt, min, max);
      window.scrollTo({ top: pos, behavior: 'instant' });
      placeBarCover();
      const ended = (v > 0 ? pos >= max : pos <= min) || Math.abs(pos - window.scrollY) > 1;
      wallCoast = ended ? 0 : requestAnimationFrame(run);
    };
    if (v) wallCoast = requestAnimationFrame(run);
  };
  window.addEventListener('touchend', endWallDrag, { capture: true, passive: false });
  window.addEventListener('touchcancel', endWallDrag, { capture: true, passive: true });
  window.addEventListener('keydown', stopWallCoast, { capture: true, passive: true });
  // no wheel scrolling during a snap move (trackpad momentum fought it)
  window.addEventListener('wheel', (e) => {
    // eslint-disable-next-line no-use-before-define
    if ((animating || climbing) && e.cancelable) e.preventDefault();
  }, { capture: true, passive: false });
  window.addEventListener('wheel', (e) => {
    stopWallCoast();
    if (!e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.ctrlKey || !e.cancelable) return;
    const direction = Math.sign(e.deltaY);
    const wall = wallToward(direction);
    if (wall === null || keepsScroll(eventOrigin(e), direction)) return;
    // slower than the browser's, never past the stop
    e.preventDefault();
    e.stopPropagation();
    const delta = (e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY) * WHEEL_PACE;
    const to = direction > 0 ? Math.min(wall, window.scrollY + delta)
      : Math.max(wall, window.scrollY + delta);
    window.scrollTo({ top: to, behavior: 'instant' });
    placeBarCover();
    if (to !== wall) return;
    // on the stop: the rest of this swipe doesn't step on
    holdAfterExit();
    tailHold = true;
    waitForRise();
  }, { capture: true, passive: false });

  // scrolling up through a No Snap zone: snap to the section above as soon as it shows
  let climbing = false; // that snap move is running: the page stays locked until it lands
  let calmTimer = 0;
  const snapUpOutOfZone = () => {
    clearTimeout(calmTimer);
    if (!goingUp || !noSnapVisible.size || animating || inRunway || touchDown || navOpen()) return;
    // the strict scroll lands it itself
    if (wallCoast || wallDrag?.held) return;
    if (coasting()) {
      calmTimer = setTimeout(snapUpOutOfZone, CALM_WAIT_MS);
      return;
    }
    const zoneTop = sections.indexOf(noSnapSections.find((section) => noSnapVisible.has(section)));
    let i = zoneTop - 1;
    while (i >= 0 && noSnapSections.includes(sections[i])) i -= 1;
    const above = sections[i];
    if (!above || above.getBoundingClientRect().bottom <= 1) return;
    stopWallCoast();
    wallDrag = null;
    exitPending = false;
    climbing = true;
    html.classList.add('snap-locked');
    window.scrollTo({ top: window.scrollY, behavior: 'instant' });
    holdAfterExit();
    tailHold = true;
    waitForRise();
    // two frames (wheel blocked) so a late wheel scroll lands before the move measures the page
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!climbing || animating) return;
      index = zoneTop;
      const full = SNAP().duration;
      const away = Math.abs(getStops()[i] - window.scrollY) / viewH();
      goTo(i, true, { step: true, duration: Math.min(full, Math.max(full / 2, away * full)) });
      if (!animating) {
        climbing = false;
        syncLock();
      }
    }));
  };
  document.addEventListener('snap:end', () => {
    if (!climbing) return;
    climbing = false;
    syncLock();
  });
  // a finger that dragged the section into view snaps it as it lifts
  window.addEventListener('touchend', (e) => {
    if (!e.touches.length) snapUpOutOfZone();
  }, { passive: true });

  let barTimer = 0;
  const refreshNoSnap = () => {
    if (!noSnapSections.length) return;
    const wasIn = noSnapVisible.size > 0;
    let changed = false;
    noSnapSections.forEach((section) => {
      const { top, bottom } = section.getBoundingClientRect();
      // on 100svh like the stops (innerHeight grows when iOS toolbars hide)
      const visible = top < viewH() - 0.5 && bottom > 0.5;
      if (visible === noSnapVisible.has(section)) return;
      changed = true;
      if (visible) noSnapVisible.add(section);
      else noSnapVisible.delete(section);
    });
    // No Snap scrolls natively, so no black strips behind the bars there (styles.css)
    // bar strips change once the page settles, not at every crossing
    if (barCover) {
      clearTimeout(barTimer);
      barTimer = setTimeout(() => barCover.classList.toggle('is-off', noSnapVisible.size > 0), 200);
    }
    if (wasIn && noSnapVisible.size === 0 && !animating && !inRunway) {
      // scrolled out of a No Snap zone: stop on the stop reached and hold there briefly
      if (!touchScreen.matches) {
        syncIndex();
        jumpTo(index);
        holdAfterExit();
      } else if (touchDown) {
        exitPending = true;
        // this swipe has had its move
        touchStepped = true;
        holdAfterExit();
      } else {
        glideOutOfZone();
      }
    }
    if (changed) updateObserverState();
    else syncLock();
    if (climbing) html.classList.add('snap-locked');
    else snapUpOutOfZone();
  };
  window.addEventListener('scroll', refreshNoSnap, { passive: true });
  window.addEventListener('resize', refreshNoSnap, { passive: true });
  refreshNoSnap();

  window.addEventListener('hashchange', () => { window.setTimeout(realign, 50); });
  let restTimer = 0;
  window.addEventListener('scroll', () => {
    window.clearTimeout(restTimer);
    restTimer = window.setTimeout(realign, 150);
  }, { passive: true });
  window.addEventListener('pageshow', () => { window.setTimeout(realign, 0); });
  const keyboard = createKeyboardSettle({
    sections,
    footer,
    getStops,
    currentElement: () => stopElement(index),
    engineIdle,
    jumpTo,
    realign,
    canSettle: () => !animating && !inRunway && !navOpen() && noSnapVisible.size === 0,
    isSelecting: () => selecting,
    isMouseDown: () => mouseDown,
  });

  // small public API: move one stop, or to a section (or its index)
  const stopIndex = (target) => {
    if (typeof target === 'number') return target;
    const i = sections.indexOf(target);
    return i >= 0 ? i : getStops().length - 1;
  };
  window.snap = {
    next: () => goTo(index + 1, false, { step: true }),
    prev: () => goTo(index - 1, false, { step: true }),
    goTo: (target) => goTo(stopIndex(target)),
    get current() { return stopElement(index); },
  };

  // engine is live
  syncLock();
  document.documentElement.classList.add('snap-active');
  const queuedDirection = guard?.release();
  if (queuedDirection && !window.location.hash) handleDirection(queuedDirection);
}
