// Where each section starts and ends, in page pixels

import { blockScrollRegistry } from './registry.js';

/**
 * Measures the sections and the footer for the snap
 * @param {object} options
 * @param {HTMLElement[]} options.sections the main sections
 * @param {Element|null} options.footer the page footer
 * @param {boolean} options.wholePixels whole-pixel measures (Combat on touch screens)
 */
export default function createGeometry({ sections, footer, wholePixels }) {
  // the screen's height as the sections size themselves (100svh, the bars shown). Not
  const viewProbe = document.createElement('div');
  viewProbe.style.cssText = 'position:absolute;top:0;left:0;width:0;height:100svh;visibility:hidden;pointer-events:none';
  if (wholePixels) viewProbe.style.height = 'round(up, 100svh, 1px)'; // ignored where unsupported
  viewProbe.setAttribute('aria-hidden', 'true');
  document.body.append(viewProbe);
  // measured once and on resize, not on every scroll event (a read there can force layout)
  let viewHeight = 0;
  const measureView = () => { viewHeight = viewProbe.offsetHeight || window.innerHeight; };
  measureView();
  window.addEventListener('resize', measureView, { passive: true });
  const viewH = () => viewHeight || window.innerHeight;

  // Whole pixels: keep every section top on a whole pixel (margin, as accordion.js uses min-height)
  const wholeEnd = (section) => {
    section.style.marginBottom = '';
    const { height } = section.getBoundingClientRect();
    const over = height - Math.floor(height + 0.02);
    if (over <= 0.02) return;
    const margin = parseFloat(getComputedStyle(section).marginBottom) || 0;
    section.style.marginBottom = `${margin - over}px`;
  };
  const sized = new ResizeObserver((entries) => entries.forEach(({ target }) => wholeEnd(target)));
  if (wholePixels) {
    sections.forEach((section) => {
      wholeEnd(section);
      sized.observe(section, { box: 'border-box' });
    });
  }

  // the footer's scroll-margin-top (footer.css)
  const footerRoom = () => (footer ? parseFloat(getComputedStyle(footer).scrollMarginTop) || 0 : 0);

  // exact top, ignoring the Wave In shift
  const trueTop = (el) => el.getBoundingClientRect().top + window.scrollY
    - (parseFloat((el.style.translate || '').split(' ')[1]) || 0);
  // top used by stops and runway starts: a whole one with wholePixels
  const wholeTop = (el, room = 0) => (wholePixels
    ? Math.ceil(trueTop(el) - room - 0.02)
    : el.offsetTop - room);
  // each section top, plus one final stop for the footer
  const getStops = () => {
    const stops = sections.map((section) => wholeTop(section)
      + (blockScrollRegistry.get(section)?.stopOffset?.() ?? 0));
    if (footer && footer.offsetHeight > 0) {
      const vh = viewH();
      const footerTop = wholePixels ? trueTop(footer) : footer.offsetTop;
      const footerBottom = footerTop + footer.offsetHeight;
      const footerTarget = Math.min(footerTop - footerRoom(), footerBottom - vh);
      const footerStop = wholePixels ? Math.ceil(footerTarget) : footerTarget;
      stops.push(Math.max(footerStop, stops[stops.length - 1]));
    }
    return stops;
  };

  // .scroll-runway sections scroll natively while they fill the screen
  const runways = sections.filter((section) => section.classList.contains('scroll-runway'));
  // whole pixels: rounded down, so the next section doesn't peek in
  const runwayEnd = (section) => (wholePixels
    ? Math.floor(trueTop(section) + section.getBoundingClientRect().height - viewH() + 0.02)
    : section.offsetTop + section.offsetHeight - viewH());

  // A footer that doesn't fit below the header reads like a runway
  const footerIndex = sections.length;
  const footerTall = () => !!footer
    && footer.offsetHeight + footerRoom() > viewH() + 1;
  const activeRunways = () => (footerTall() ? [...runways, footer] : runways);
  // where a runway starts: a section's top, or the footer's stop
  const runwayTop = (el) => wholeTop(el, el === footer ? footerRoom() : 0);
  // `y` is inside runway `el` (give or take `slack` px)
  const withinRunway = (el, y, slack) => y >= runwayTop(el) - slack
    && (el === footer || y <= runwayEnd(el) + slack);

  return {
    viewH,
    footerRoom,
    getStops,
    runways,
    runwayEnd,
    footerIndex,
    footerTall,
    activeRunways,
    runwayTop,
    withinRunway,
  };
}
