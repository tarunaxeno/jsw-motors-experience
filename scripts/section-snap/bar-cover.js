// The cover behind iOS Safari's translucent bars (styles.css)

/**
 * Creates the cover where it is needed (iOS)
 * @param {object} options the page's parts and measures
 * @returns {{barCover: HTMLElement|null, placeBarCover: function(): void}}
 */
export default function createBarCover({
  sections, footer, combat, viewH, runwayTop,
}) {
  const BAR_COVER_ABOVE = 150; // px, taller than any status bar / top address bar
  const BAR_COVER_BELOW = 200; // px, taller than any floating address bar area
  const barCover = CSS.supports('-webkit-touch-callout', 'none') ? document.createElement('div') : null;
  const placeBarCover = () => {
    if (!barCover) return;
    // the page's own end (the cover, absolutely placed, isn't counted in it)
    const end = document.body.offsetHeight;
    const y = Math.min(Math.max(0, window.scrollY), Math.max(0, end - window.innerHeight));
    // no strip below once the page is at the footer (on its stop, or in it when it scrolls)
    const footerStop = footer
      ? Math.min(runwayTop(footer), footer.offsetTop + footer.offsetHeight - viewH())
      : Infinity;
    const inFooter = y >= footerStop - 1;
    const below = inFooter ? 0 : end - y - barCover.offsetHeight;
    barCover.style.setProperty('--bar-cover-y', `${y}px`);
    barCover.style.setProperty('--bar-cover-above', `${Math.max(0, Math.min(BAR_COVER_ABOVE, y))}px`);
    barCover.style.setProperty('--bar-cover-below', `${Math.max(0, Math.min(BAR_COVER_BELOW, below))}px`);
    // Combat: no cover over the Reserve band or the footer
    if (!combat) return;
    const view = viewH();
    const ends = [footer, ...sections.filter((s) => s.classList.contains('reserve-band'))];
    barCover.classList.toggle('is-end', ends.some((el) => el
      && el.offsetTop < y + view && el.offsetTop + el.offsetHeight > y));
  };
  if (barCover) {
    barCover.className = 'bar-cover';
    barCover.setAttribute('aria-hidden', 'true');
    document.body.append(barCover);
    window.addEventListener('scroll', placeBarCover, { passive: true });
    window.addEventListener('resize', placeBarCover, { passive: true });
    placeBarCover();
  }

  return { barCover, placeBarCover };
}
