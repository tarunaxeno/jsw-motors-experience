import { inEditor } from '../../scripts/utils/common.js';
import decorateBrochure from '../../scripts/utils/brochure.js';
import { linkCta, token } from '../../scripts/utils/datalayer.js';

const SHOWN = 'is-shown';
const LOCATION = 'floater';

function tagCta(el, index) {
  if (!el.dataset.cta) {
    el.dataset.cta = linkCta(el, LOCATION);
  }
  // the whole label for cta.text: the bar cuts long ones short (limitText)
  if (!el.dataset.ctaText) el.dataset.ctaText = el.textContent.replace(/\s+/g, ' ').trim();
  if (index !== undefined) {
    el.dataset.ctaPosition = String(index + 1);
  }
}

const AWAY = 'is-away';
const RECHECK_MS = 1000;
const MAX_CHARS = 18;

// cuts the text to MAX_CHARS, ending in …; the whole text stays the tooltip and accessible name
function limitText(el) {
  const whole = el.textContent.replace(/\s+/g, ' ').trim();
  if (whole.length <= MAX_CHARS) return;
  let left = MAX_CHARS;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) texts.push(walker.currentNode);
  texts.forEach((node) => {
    const text = left === MAX_CHARS ? node.textContent.trimStart() : node.textContent;
    if (left <= 0) {
      node.remove();
      return;
    }
    node.textContent = text.length > left ? `${text.slice(0, left).trimEnd()}…` : text;
    left -= text.length;
  });
  el.title = whole;
  if (el.matches('a, button')) el.setAttribute('aria-label', whole);
}

/**
 * A links line followed by a plain label line becomes a brochure popup (scripts/utils/brochure.js).
 * @param {Element} cell the Links field
 * @returns {HTMLElement|null}
 */
function buildBrochure(cell) {
  const label = [...cell.children].find((el) => el.matches('p:not(:has(a))')
    && el.previousElementSibling?.matches('p:has(a)'));
  if (!label) return null;
  const brochure = document.createElement('div');
  brochure.className = 'floater-brochure';
  label.previousElementSibling.before(brochure);
  brochure.append(label.previousElementSibling, label);
  if (!decorateBrochure(brochure, 'floater-brochure-links')) return null;
  const toggle = brochure.querySelector('.brochure-toggle');
  if (toggle) {
    toggle.classList.add('floater-link');
    toggle.dataset.glitch = '';
    tagCta(toggle);
  }
  brochure.querySelectorAll('.brochure-links a[href]').forEach(tagCta);
  return brochure;
}

/**
 * The bar's links and brochure, in authored order. With no button, the last link is primary.
 * @param {Element} cell the Links field
 * @returns {HTMLElement[]}
 */
function buildItems(cell) {
  if (!cell) return [];
  const brochure = buildBrochure(cell);
  const items = [...cell.children].flatMap((el) => {
    if (el === brochure) return [el];
    return el.matches('a[href]') ? [el] : [...el.querySelectorAll('a[href]')];
  });
  const anchors = items.filter((el) => el.matches('a'));
  if (anchors.length && !anchors.some((a) => a.classList.contains('button'))) {
    anchors.at(-1).classList.add('button', 'primary');
  }
  anchors.forEach((a, index) => {
    if (!a.classList.contains('button')) {
      a.classList.add('floater-link');
      a.dataset.glitch = '';
    }
    if (/\.pdf$/i.test(new URL(a.href, window.location.href).pathname)) a.setAttribute('download', '');
    tagCta(a, index);
  });
  return items;
}

/**
 * Phones: the items swipe sideways when they don't fit; a fade marks each side with more.
 * @param {HTMLElement} track
 */
function wireTrack(track) {
  const mark = () => {
    const more = track.scrollWidth - track.clientWidth;
    track.classList.toggle('has-more-start', more > 1 && track.scrollLeft > 1);
    track.classList.toggle('has-more-end', more > 1 && track.scrollLeft < more - 1);
  };
  track.addEventListener('scroll', mark, { passive: true });
  const resized = new ResizeObserver(mark);
  [track, ...track.children].forEach((el) => resized.observe(el));
}

/**
 * Shows the bar while a "Show Floater" section is on screen.
 * @param {HTMLElement} bar
 */
function watchSections(bar) {
  const sections = [...document.querySelectorAll('main > .section.show-floater')];
  if (!sections.length) return;
  const inView = new Set();
  let shown = false;
  let away = false;
  const apply = () => {
    const visible = shown && !away;
    if (!visible) bar.querySelector('.brochure-toggle[aria-expanded="true"]')?.click();
    bar.inert = !visible;
  };
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(({ target, isIntersecting }) => {
      if (isIntersecting) inView.add(target);
      else inView.delete(target);
    });
    shown = inView.size > 0;
    bar.classList.toggle(SHOWN, shown);
    apply();
  }, { rootMargin: '-49% 0px -50% 0px' });
  sections.forEach((section) => observer.observe(section));

  let frame = 0;
  let until = 0;
  const check = () => {
    frame = performance.now() < until ? requestAnimationFrame(check) : 0;
    const room = bar.offsetHeight + (parseFloat(getComputedStyle(bar).bottom) || 0);
    const line = window.innerHeight - room;
    const covers = [...document.querySelectorAll('[data-floater-avoid]')].some((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.bottom > line && r.top < window.innerHeight;
    });
    if (covers === away) return;
    away = covers;
    bar.classList.toggle(AWAY, away);
    apply();
  };
  const schedule = () => {
    until = performance.now() + RECHECK_MS;
    if (!frame) frame = requestAnimationFrame(check);
  };
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  document.addEventListener('snap:end', schedule);
  schedule();
}

/**
 * Sets --floater-space on the page: the bar's height plus its bottom offset.
 * @param {HTMLElement} bar
 */
function publishRoom(bar) {
  const set = () => {
    const bottom = parseFloat(getComputedStyle(bar).bottom) || 0;
    document.documentElement.style.setProperty('--floater-space', `${Math.ceil(bar.offsetHeight + bottom)}px`);
  };
  set();
  new ResizeObserver(set).observe(bar);
  window.addEventListener('resize', set, { passive: true });
}

/**
 * Floater: a bar fixed at the foot of the screen, shown on "Show Floater" sections.
 * @param {Element} block
 */
export default function decorate(block) {
  block.dataset.blockName = 'floater';
  block.dataset.blockType = 'nav';
  block.dataset.variant = block.classList.contains('dark') ? 'dark' : 'glass';

  const [nameRow, textRow, linksRow] = [...block.children];
  const name = nameRow?.textContent.trim() || '';
  const text = textRow?.textContent.trim() || '';
  if (name) block.dataset.componentTitle = token(name);
  if (inEditor()) {
    block.classList.add('is-editing');
    return;
  }

  const items = buildItems(linksRow?.firstElementChild || linksRow);
  const plain = items.some((el) => el.matches('.floater-link, .floater-brochure'));
  const parts = [];
  if (name || text) {
    const intro = document.createElement('p');
    intro.className = 'floater-intro';
    [[name, 'floater-name'], [text, 'floater-text']].forEach(([value, className]) => {
      if (!value) return;
      const span = document.createElement('span');
      span.className = className;
      span.textContent = value;
      // the Text (e.g. the starting price) is shown whole; it only ends in … when the bar can't
      // fit it (floater.css)
      if (className === 'floater-name') limitText(span);
      intro.append(span);
    });
    parts.push(intro);
  }
  if (parts.length && plain) {
    const rule = document.createElement('span');
    rule.className = 'floater-rule';
    rule.setAttribute('aria-hidden', 'true');
    parts.push(rule);
  }
  items.forEach((el) => limitText(el.matches('a') ? el : el.querySelector('.brochure-toggle') || el));
  const track = document.createElement('div');
  track.className = 'floater-items';
  track.append(...items);
  block.replaceChildren(...parts, ...(items.length ? [track] : []));
  if (items.length) wireTrack(track);
  block.setAttribute('role', 'region');
  block.setAttribute('aria-label', name ? `${name} quick links` : 'Quick links');
  block.inert = true;

  // moved to the page level; an emptied section is removed
  const wrapper = block.parentElement;
  const section = wrapper?.closest('.section');
  document.body.append(block);
  wrapper?.remove();
  if (section && !section.querySelector(':scope > :not(.section-metadata)')) section.remove();
  publishRoom(block);
  watchSections(block);
}
