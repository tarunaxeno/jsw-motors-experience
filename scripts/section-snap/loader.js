// Loads GSAP, holding native scroll until the snap is ready

import { loadScript } from '../aem.js';

const VENDOR = `${window.hlx.codeBasePath}/scripts/vendor`;

// no ScrollTrigger
const GSAP_FILES = ['gsap.min.js', 'Observer.min.js', 'ScrollToPlugin.min.js'];

// gsap first, then the plugins that register onto it
export async function loadGsap() {
  if (!window.gsap) await loadScript(`${VENDOR}/gsap.min.js`);
  await Promise.all([
    window.Observer ? Promise.resolve() : loadScript(`${VENDOR}/Observer.min.js`),
    window.ScrollToPlugin ? Promise.resolve() : loadScript(`${VENDOR}/ScrollToPlugin.min.js`),
  ]);
  return window.gsap;
}

/** Preloads GSAP while the page loads, so the engine starts without waiting on the network */
export function preloadSectionSnap() {
  if (window.gsap) return;
  GSAP_FILES.forEach((file) => {
    const href = `${VENDOR}/${file}`;
    if (document.head.querySelector(`link[href="${href}"], script[src="${href}"]`)) return;
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'script';
    link.href = href;
    document.head.append(link);
  });
}

/** While GSAP loads, native scrolling is held by CSS (`html:not(.snap-ready)`) */
export function guardScrollUntilReady() {
  const root = document.documentElement;

  let pending = 0;
  let touchStartY = null;
  const onWheel = (e) => {
    if (e.deltaY) pending = e.deltaY > 0 ? 1 : -1;
    e.preventDefault();
  };
  const onTouchStart = (e) => { touchStartY = e.touches[0]?.clientY ?? null; };
  const onTouchMove = (e) => {
    const y = e.touches[0]?.clientY;
    if (touchStartY !== null && y !== undefined && Math.abs(touchStartY - y) > 10) {
      pending = touchStartY > y ? 1 : -1;
    }
    e.preventDefault();
  };
  const onKeyDown = (e) => {
    if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    if (e.key === 'ArrowDown' || e.key === 'PageDown') pending = 1;
    else if (e.key === 'ArrowUp' || e.key === 'PageUp') pending = -1;
    else return;
    e.preventDefault();
  };

  window.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('touchstart', onTouchStart, { passive: true });
  window.addEventListener('touchmove', onTouchMove, { passive: false });
  window.addEventListener('keydown', onKeyDown);

  return {
    release() {
      root.classList.add('snap-ready');
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('keydown', onKeyDown);
      return pending;
    },
  };
}
