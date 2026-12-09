// Sections of default content too tall for the screen scroll their text inside

import { hasSectionStyle } from '../utils/section-styles.js';
import { blockScrollRegistry } from './registry.js';

export const textArea = (section) => section.querySelector(':scope > .default-content-wrapper');

/**
 * Marks sections whose text needs its own scroll (.has-text-scroll), and keeps them marked
 * @param {object} options the sections, and those that never scroll their text
 */
export default function createTextScroll({ sections, noSnapSections, runways }) {
  const textSections = sections.filter((section) => section.children.length === 1
    && textArea(section) && !noSnapSections.includes(section) && !runways.includes(section)
    && !hasSectionStyle(section));
  const navProbe = document.createElement('div');
  navProbe.style.cssText = 'position:absolute;visibility:hidden;height:var(--nav-offset)';
  const textHeight = (area) => {
    const first = area.firstElementChild;
    const last = area.lastElementChild;
    if (!first) return 0;
    const margin = (el, side) => parseFloat(getComputedStyle(el)[side]) || 0;
    return last.getBoundingClientRect().bottom - first.getBoundingClientRect().top
      + margin(first, 'marginTop') + margin(last, 'marginBottom');
  };
  const fitText = () => {
    document.body.append(navProbe);
    const nav = navProbe.offsetHeight;
    navProbe.remove();
    textSections.forEach((section) => {
      const area = textArea(section);
      const on = section.classList.contains('has-text-scroll');
      // centred text taller than this would reach under the header
      const room = section.clientHeight - 2 * nav;
      const text = textHeight(area);
      // a little slack, so it can't flip back and forth right at the limit
      const tall = !blockScrollRegistry.has(section) && (on ? text > room - 8 : text > room);
      if (tall !== on) section.classList.toggle('has-text-scroll', tall);
    });
  };
  if (textSections.length) {
    let fitFrame = 0;
    const fitSoon = () => {
      cancelAnimationFrame(fitFrame);
      fitFrame = requestAnimationFrame(fitText);
    };
    const resized = new ResizeObserver(fitSoon);
    textSections.forEach((section) => {
      resized.observe(section);
      [...textArea(section).children].forEach((el) => resized.observe(el));
    });
    document.fonts?.ready.then(fitSoon);
    fitText();
    // entering one: its text from the top, or from the end when coming back up
    document.addEventListener('snap:start', ({ detail }) => {
      if (!detail?.to?.classList?.contains('has-text-scroll')) return;
      const area = textArea(detail.to);
      const fromBelow = detail.from && detail.from.offsetTop > detail.to.offsetTop;
      area.scrollTop = fromBelow ? area.scrollHeight : 0;
    });
  }
}
