// "Reserve Band" section style (styles/section-reserve.css)

import decorateBrochure from './utils/brochure.js';
import { inEditor } from './utils/common.js';
import { linkCta, token } from './utils/datalayer.js';

const LOCATION = 'reserve-band';

/**
 * The band's brochure links become a "Download the brochure" menu. Left as authored in
 * Universal Editor. Safe to run again.
 * @param {Element} section
 */
export default function decorate(section) {
  // the band has no block, so the section is its component (its links and section view)
  section.dataset.componentName = LOCATION;
  section.dataset.componentType = 'cta-band';
  const title = token(section.querySelector('h1, h2, h3')?.textContent);
  if (title) section.dataset.componentTitle = title;

  const content = section.querySelector(':scope > .default-content-wrapper');
  if (!content || inEditor() || content.classList.contains('brochure')) return;
  const bands = [...document.querySelectorAll('main > .section.reserve-band')];
  const nth = bands.indexOf(section);
  decorateBrochure(content, nth > 0 ? `end-brochure-links-${nth + 1}` : 'end-brochure-links', LOCATION);
  content.querySelectorAll('a[href]').forEach((a) => {
    if (!a.dataset.cta) a.dataset.cta = linkCta(a, LOCATION);
  });
}
