// Product-page analytics: section views and film milestones.

import {
  dataLayerPush, interaction, componentOf, token, isProductPage, trackInteraction,
} from './datalayer.js';

const VIEW_MS = 1000;

/** the element a section reports, matching what its clicks report */
const componentElementOf = (section) => (section.matches('[data-component-name]') ? section : null)
  || section.querySelector('[data-component-name]')
  || section.querySelector('.block')
  || section;

/**
 * section-view, once per section, after one second with half of it (or of the screen) in view.
 * @param {Element} main
 */
export function trackSectionViews(main) {
  if (!isProductPage() || !main || !window.IntersectionObserver) return;
  const seen = new WeakSet();
  const timers = new Map();

  const io = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      const section = entry.target;
      if (seen.has(section)) return;
      const half = entry.intersectionRatio >= 0.5
        || entry.intersectionRect.height >= window.innerHeight * 0.5;
      if (entry.isIntersecting && half) {
        if (timers.has(section)) return;
        timers.set(section, setTimeout(() => {
          timers.delete(section);
          // merged into another section (the showcase's Interior view) or taken off the page
          if (!section.isConnected) return;
          seen.add(section);
          io.unobserve(section);
          const el = componentElementOf(section);
          const component = componentOf(el);
          const value = component?.title || token(section.querySelector('h1, h2, h3')?.textContent);
          trackInteraction(el, 'section-view', { value });
        }, VIEW_MS));
      } else {
        clearTimeout(timers.get(section));
        timers.delete(section);
      }
    });
  }, { threshold: [0, 0.25, 0.5, 0.75, 1] });

  main.querySelectorAll(':scope > .section').forEach((section) => io.observe(section));
}

/**
 * mediaProgress at 0, 25, 50, 75 and 100, each once per play.
 * @param {HTMLVideoElement} video
 * @param {string} name the film's title
 * @param {Element} opener the element that opened it (its block is the component)
 */
export function trackVideo(video, name, opener) {
  if (!isProductPage() || !video) return;
  const mediaName = token(name) || 'not-set';
  const component = opener ? componentOf(opener) || null : null;
  let fired = new Set();
  let ended = false;

  const push = (milestone) => {
    if (fired.has(milestone)) return;
    fired.add(milestone);
    dataLayerPush({
      event: 'mediaProgress',
      media: {
        name: mediaName,
        type: 'video',
        milestone,
        duration: Math.round(video.duration || 0),
        autoplay: false,
      },
      component,
      interaction: interaction('mediaProgress'),
    });
  };

  video.addEventListener('play', () => {
    if (ended || video.currentTime < 1) fired = new Set();
    ended = false;
    push(0);
  });
  let lastPct = 0;
  video.addEventListener('timeupdate', () => {
    if (!video.duration) return;
    const pct = (video.currentTime / video.duration) * 100;
    // a looping player never ends: wrapping round from the end is the end, and a new play
    if (video.loop && lastPct >= 90 && pct < 10) {
      [25, 50, 75, 100].forEach(push);
      fired = new Set();
      push(0);
    }
    lastPct = pct;
    [25, 50, 75].forEach((m) => { if (pct >= m) push(m); });
  });
  video.addEventListener('ended', () => {
    push(100);
    ended = true;
  });
}
