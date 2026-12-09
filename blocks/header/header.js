import { getMetadata } from '../../scripts/aem.js';
import { linkCta, trackInteraction } from '../../scripts/utils/datalayer.js';
import { findFragment } from '../../scripts/utils/hierarchy.js';

// media query match that indicates mobile/tablet width
const isDesktop = window.matchMedia('(min-width: 900px)');

/**
 * While the mobile menu is open the page behind it must not move: wheel and
 * touch scrolling are cancelled unless they scroll the open menu itself.
 * (iOS Safari ignores `overflow: hidden` for touch scrolling, so the
 * `is-nav-open` class alone isn't enough.)
 * @param {Event} e wheel or touchmove event
 */
function blockBackgroundScroll(e) {
  if (!document.documentElement.classList.contains('is-nav-open')) return;
  const pill = e.target.closest?.('.nav .pill');
  if (pill && pill.scrollHeight > pill.clientHeight) return;
  if (e.cancelable) e.preventDefault();
}

// the bar's glass darkens over a light section: white text on 36% black over white is too faint
const LIGHT = 0.6;
const OVER_LIGHT = 'is-over-light';
const SAMPLES = 5;
const RECHECK_MS = 400;

/** Relative luminance of an rgb()/rgba() colour, null when mostly see-through. */
function luminance(colour) {
  const parts = colour.match(/[\d.]+/g)?.map(Number);
  if (!parts || parts.length < 3 || (parts[3] ?? 1) < 0.5) return null;
  const [r, g, b] = parts.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Whether the page shows a light, plain colour at a point (a picture or video counts as dark). */
function lightAt(x, y, header) {
  const top = document.elementsFromPoint(x, y).find((el) => !header.contains(el));
  for (let el = top; el && el !== document.documentElement; el = el.parentElement) {
    if (el.matches('img, picture, video, canvas, svg, iframe')) return false;
    const style = getComputedStyle(el);
    if (style.backgroundImage !== 'none') return false;
    const lum = luminance(style.backgroundColor);
    if (lum !== null) return lum > LIGHT;
  }
  return false;
}

/** Marks the bar while most of what is under it is light. */
function watchUnderneath(wrapper, nav) {
  const header = wrapper.closest('header') || wrapper;
  let frame = 0;
  const check = () => {
    frame = 0;
    if (document.documentElement.classList.contains('is-nav-open')) return;
    const r = nav.getBoundingClientRect();
    if (!r.width) return;
    const y = r.top + r.height / 2;
    const xs = Array.from({ length: SAMPLES }, (_, i) => r.left + (r.width * (i + 0.5)) / SAMPLES);
    const light = xs.filter((x) => lightAt(x, y, header)).length;
    wrapper.classList.toggle(OVER_LIGHT, light > SAMPLES / 2);
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(check); };
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  document.addEventListener('snap:end', schedule);
  // sections that change in place (slides, animations) without a scroll
  window.setInterval(() => { if (!document.hidden) schedule(); }, RECHECK_MS);
  schedule();
}

/** A path as the site serves it: no .html, trailing index or slash; lowercase. */
const pagePath = (path) => path.replace(/(\.plain)?\.html$/, '').replace(/\/index$/, '')
  .replace(/\/+$/, '').toLowerCase() || '/';

/**
 * Marks the menu link of the page you're on (aria-current, shown as a glass pill): the link to
 * this page, else the one whose path it sits under (/combat on /combat/specs), the longest
 * winning. The home link only matches the home page.
 * @param {Element[]} links the menu's links
 */
/** The element on this page a link's #id points to, or null (another page, no hash, not found). */
function sectionTarget(link) {
  const url = new URL(link.href, window.location.href);
  if (url.origin !== window.location.origin || !url.hash || url.hash === '#'
    || pagePath(url.pathname) !== pagePath(window.location.pathname)) return null;
  try {
    return document.getElementById(decodeURIComponent(url.hash.slice(1)));
  } catch {
    return document.getElementById(url.hash.slice(1));
  }
}

function markCurrentPage(links) {
  const here = pagePath(window.location.pathname);
  let current = null;
  let length = -1;
  links.forEach((link) => {
    const url = new URL(link.href, window.location.href);
    if (url.origin !== window.location.origin) return;
    // a link to a section of this page is marked while that section shows (markCurrentSection)
    if (sectionTarget(link)) return;
    const path = pagePath(url.pathname);
    const matches = path === here || (path !== '/' && here.startsWith(`${path}/`));
    if (matches && path.length > length) {
      current = link;
      length = path.length;
    }
  });
  current?.setAttribute('aria-current', 'page');
}

/**
 * Links to sections of this page (#id): the one whose section is on screen gets the same pill
 * (aria-current="location"), in place of the page's own link, and keeps it while that section
 * shows; picked again as the page scrolls, and at once when one is tapped.
 * @param {Element[]} links the menu's links
 */
function markCurrentSection(links) {
  const entries = links.map((link) => {
    const target = sectionTarget(link);
    return target && { link, target, section: target.closest('.section') || target };
  }).filter(Boolean);
  if (!entries.length) return;
  const pageLink = links.find((link) => link.getAttribute('aria-current') === 'page');
  let active = null;
  const mark = (entry) => {
    if (entry === active) return;
    active?.link.removeAttribute('aria-current');
    active = entry;
    if (entry) {
      entry.link.setAttribute('aria-current', 'location');
      pageLink?.removeAttribute('aria-current');
    } else {
      pageLink?.setAttribute('aria-current', 'page');
    }
  };
  // the section across a line 40% down the screen; of several links into it, the last whose
  // target is above that line
  const onScreen = () => {
    const line = window.innerHeight * 0.4;
    const inView = entries.filter(({ section }) => {
      const { top, bottom } = section.getBoundingClientRect();
      return top <= line && bottom > line;
    });
    const above = inView.filter(({ target }) => target.getBoundingClientRect().top <= line);
    return above[above.length - 1] || inView[0] || null;
  };
  // a tap keeps its link marked while the page travels there, past the sections between
  let pinnedUntil = 0;
  let frame = 0;
  const update = () => {
    frame = 0;
    if (performance.now() < pinnedUntil) return;
    mark(onScreen());
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  links[0].closest('nav')?.addEventListener('click', (e) => {
    const entry = entries.find(({ link }) => link === e.target.closest?.('a[href]'));
    if (!entry) return;
    mark(entry);
    pinnedUntil = performance.now() + 1500;
    window.setTimeout(schedule, 1550);
  });
  document.addEventListener('snap:end', () => { pinnedUntil = 0; schedule(); });
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  window.addEventListener('hashchange', schedule);
  // pages without the snap: the pin runs out by itself, then the section on screen is marked
  window.addEventListener('scrollend', () => { if (performance.now() >= pinnedUntil) schedule(); });
  schedule();
}

function closeOnEscape(e) {
  if (e.code === 'Escape') {
    const nav = document.getElementById('nav');
    const navSections = nav.querySelector('.sections');
    if (!navSections) return;
    const navSectionExpanded = navSections.querySelector('[aria-expanded="true"]');
    if (navSectionExpanded && isDesktop.matches) {
      // eslint-disable-next-line no-use-before-define
      toggleAllNavSections(navSections);
      navSectionExpanded.focus();
    } else if (!isDesktop.matches) {
      // eslint-disable-next-line no-use-before-define
      toggleMenu(nav, navSections);
      nav.querySelector('.hamburger-button').focus();
    }
  }
}

function closeOnFocusLost(e) {
  const nav = e.currentTarget;
  if (!nav.contains(e.relatedTarget)) {
    const navSections = nav.querySelector('.sections');
    if (!navSections) return;
    const navSectionExpanded = navSections.querySelector('[aria-expanded="true"]');
    if (navSectionExpanded && isDesktop.matches) {
      // eslint-disable-next-line no-use-before-define
      toggleAllNavSections(navSections, false);
    } else if (!isDesktop.matches) {
      // eslint-disable-next-line no-use-before-define
      toggleMenu(nav, navSections, false);
    }
  }
}

function openOnKeydown(e) {
  const focused = document.activeElement;
  const isNavDrop = focused.className === 'drop';
  if (isNavDrop && (e.code === 'Enter' || e.code === 'Space')) {
    const dropExpanded = focused.getAttribute('aria-expanded') === 'true';
    // eslint-disable-next-line no-use-before-define
    toggleAllNavSections(focused.closest('.sections'));
    focused.setAttribute('aria-expanded', dropExpanded ? 'false' : 'true');
  }
}

function focusNavSection() {
  document.activeElement.addEventListener('keydown', openOnKeydown);
}

/**
 * Toggles all nav sections
 * @param {Element} sections The container element
 * @param {Boolean} expanded Whether the element should be expanded or collapsed
 */
function toggleAllNavSections(sections, expanded = false) {
  if (!sections) return;
  sections.querySelectorAll('.sections .default-content-wrapper > ul > li').forEach((section) => {
    section.setAttribute('aria-expanded', expanded);
  });
}

/**
 * Toggles the entire nav
 * @param {Element} nav The container element
 * @param {Element} navSections The nav sections within the container element
 * @param {*} forceExpanded Optional param to force nav expand behavior when not null
 */
function toggleMenu(nav, navSections, forceExpanded = null) {
  const expanded = forceExpanded !== null ? !forceExpanded : nav.getAttribute('aria-expanded') === 'true';
  const button = nav.querySelector('.hamburger-button');
  // lock the page (the root is the scrolling element) while the mobile menu is
  // open; the snap engine also stands still while this class is set
  document.documentElement.classList.toggle('is-nav-open', !expanded && !isDesktop.matches);
  nav.setAttribute('aria-expanded', expanded ? 'false' : 'true');
  // mirror the open state as a class so CSS targets .is-open instead of the
  // [aria-expanded] attribute (the aria attribute stays for accessibility)
  nav.classList.toggle('is-open', !expanded);
  toggleAllNavSections(navSections, expanded || isDesktop.matches ? 'false' : 'true');
  button.setAttribute('aria-label', expanded ? 'Open navigation' : 'Close navigation');
  // enable nav dropdown keyboard accessibility
  if (navSections) {
    const navDrops = navSections.querySelectorAll('.drop');
    if (isDesktop.matches) {
      navDrops.forEach((drop) => {
        if (!drop.hasAttribute('tabindex')) {
          drop.setAttribute('tabindex', 0);
          drop.addEventListener('focus', focusNavSection);
        }
      });
    } else {
      navDrops.forEach((drop) => {
        drop.removeAttribute('tabindex');
        drop.removeEventListener('focus', focusNavSection);
      });
    }
  }

  // enable menu collapse on escape keypress
  if (!expanded || isDesktop.matches) {
    // collapse menu on escape press
    window.addEventListener('keydown', closeOnEscape);
    // collapse menu on focus lost
    nav.addEventListener('focusout', closeOnFocusLost);
  } else {
    window.removeEventListener('keydown', closeOnEscape);
    nav.removeEventListener('focusout', closeOnFocusLost);
  }
}

/**
 * loads and decorates the header, mainly the nav
 * @param {Element} block The header block element
 */
export default async function decorate(block) {
  // The header is on unless the "Hide Header" page toggle is on. Pages authored before the toggle
  // used a "Header" dropdown (value "hide"), so that still hides it.
  const hideHeader = getMetadata('hide-header').trim().toLowerCase();
  if (hideHeader === 'true' || hideHeader === 'yes'
    || getMetadata('header').trim().toLowerCase() === 'hide') return;

  // the most specific nav in the page's hierarchy (scripts/utils/hierarchy.js)
  const found = await findFragment('nav');
  if (!found) return;
  const { main: fragment, path: navPath } = found;

  // Data-layer component type. The header lives outside <main>, so the
  // central decorateDataLayerHooks() cannot tag it — set it on the block here.
  block.dataset.blockType = 'nav';

  // decorate nav DOM
  block.textContent = '';
  const nav = document.createElement('nav');
  nav.id = 'nav';
  nav.className = 'nav';
  nav.setAttribute('aria-label', 'Main navigation');
  while (fragment.firstElementChild) nav.append(fragment.firstElementChild);

  const classes = ['brand', 'sections', 'tools'];
  classes.forEach((c, i) => {
    const section = nav.children[i];
    if (section) section.classList.add(c);
  });

  // class the authored paragraph wrappers (logo button-container, tools text)
  // so CSS resets them via a class rather than a bare `p` element selector
  nav.querySelectorAll('p').forEach((p) => p.classList.add('text'));

  // group brand + sections + tools into the glass pill so its background
  // applies only to them; the hamburger is added later as a sibling of the
  // pill (a separate glass tile on mobile), matching the Figma layout
  const navPill = document.createElement('div');
  navPill.className = 'pill';
  ['.brand', '.sections', '.tools'].forEach((sel) => {
    const section = nav.querySelector(sel);
    if (section) navPill.append(section);
  });
  nav.append(navPill);

  const navBrand = nav.querySelector('.brand');
  const brandLink = navBrand?.querySelector('.button');
  if (brandLink) {
    brandLink.className = '';
    brandLink.closest('.button-container').className = '';
  }
  // an unlinked logo goes to the page the nav belongs to (/a/b/nav → /a/b)
  const logoPicture = navBrand?.querySelector('picture');
  if (logoPicture && !logoPicture.closest('a')) {
    const homeLink = document.createElement('a');
    homeLink.href = navPath.replace(/\/[^/]*$/, '') || '/';
    logoPicture.replaceWith(homeLink);
    homeLink.append(logoPicture);
  }
  // class the brand link + logo image so CSS targets classes, not tags; the
  // link holds only the image, so it is named for screen readers
  const logoLink = navBrand?.querySelector('a');
  logoLink?.classList.add('logo');
  logoLink?.setAttribute('aria-label', 'Home');
  if (logoLink && !logoLink.dataset.cta) logoLink.dataset.cta = 'header:home:view';
  const logoImg = navBrand?.querySelector('img');
  if (logoImg) {
    logoImg.classList.add('logo-img');
    // the logo is the page's LCP element: authored images are lazy by default, so fetch it now
    logoImg.loading = 'eager';
    logoImg.fetchPriority = 'high';
  }

  // tag the RESERVE call-to-action (last authored link in the tools section)
  // so CSS renders it as a solid-white chip; it stays visible alongside the
  // hamburger on mobile rather than collapsing into the menu
  const navTools = nav.querySelector('.tools');
  const ctaLink = navTools?.querySelector('a:last-of-type');
  if (ctaLink) {
    ctaLink.classList.add('cta');
    if (!ctaLink.dataset.cta) ctaLink.dataset.cta = linkCta(ctaLink, 'header');
  }

  const navSections = nav.querySelector('.sections');
  if (navSections) {
    // class the authored list, items and links so CSS targets classes not tags
    navSections.querySelector('ul')?.classList.add('list');
    navSections.querySelectorAll('a').forEach((a) => {
      a.classList.add('link');
      // interest comes from the link's own text, so a renamed or newly added
      // nav item gets tracked automatically with no code change here
      if (!a.dataset.cta) a.dataset.cta = linkCta(a, 'header');
    });
    markCurrentPage([...navSections.querySelectorAll('a[href]')]);
    markCurrentSection([...navSections.querySelectorAll('a[href]')]);
    navSections.querySelectorAll(':scope .default-content-wrapper > ul > li').forEach((navSection) => {
      navSection.classList.add('item');
      const submenu = navSection.querySelector('ul');
      if (submenu) {
        navSection.classList.add('drop');
        // class the authored sub-menu list so CSS targets a class, not `ul`
        submenu.classList.add('submenu');
      }
      navSection.addEventListener('click', () => {
        if (isDesktop.matches) {
          const expanded = navSection.getAttribute('aria-expanded') === 'true';
          toggleAllNavSections(navSections);
          navSection.setAttribute('aria-expanded', expanded ? 'false' : 'true');
        }
      });
    });
  }

  // hamburger for mobile
  const hamburger = document.createElement('div');
  hamburger.classList.add('hamburger');
  hamburger.innerHTML = `<button type="button" class="hamburger-button" aria-controls="nav" aria-label="Open navigation">
      <span class="hamburger-icon"></span>
    </button>`;
  hamburger.addEventListener('click', (e) => {
    toggleMenu(nav, navSections);
    const opened = nav.getAttribute('aria-expanded') === 'true';
    trackInteraction(hamburger, opened ? 'menu-open' : 'menu-close', { value: 'main-menu' }, e);
  });
  const menuButton = hamburger.querySelector('.hamburger-button');
  menuButton.dataset.cta = 'header:menu:view';
  menuButton.dataset.ctaText = 'Menu';
  menuButton.dataset.ui = 'menu';
  // append after the pill so the mobile row reads: [ pill ] [ hamburger tile ]
  nav.append(hamburger);
  [logoLink, ...(navSections?.querySelectorAll('a') || []), ctaLink, menuButton]
    .filter(Boolean)
    .forEach((el, index) => { el.dataset.ctaPosition = String(index + 1); });
  nav.setAttribute('aria-expanded', 'false');
  // prevent mobile nav behavior on window resize
  toggleMenu(nav, navSections, isDesktop.matches);
  isDesktop.addEventListener('change', () => toggleMenu(nav, navSections, isDesktop.matches));

  window.addEventListener('touchmove', blockBackgroundScroll, { capture: true, passive: false });
  window.addEventListener('wheel', blockBackgroundScroll, { capture: true, passive: false });

  const navWrapper = document.createElement('div');
  navWrapper.className = 'nav-wrapper';
  navWrapper.append(nav);
  block.append(navWrapper);
  // a tap on the dimmed page behind the open menu closes it
  navWrapper.addEventListener('click', (e) => {
    if (e.target === navWrapper && nav.classList.contains('is-open') && !isDesktop.matches) {
      toggleMenu(nav, navSections);
    }
  });
  // a link to a section of this page (#id) loads no new page, so the menu stayed open over it
  // and kept the page locked: it closes first, then the page moves to the section (the snap's
  // own anchor handling runs after this, on the document)
  nav.addEventListener('click', (e) => {
    if (!nav.classList.contains('is-open') || isDesktop.matches) return;
    const link = e.target.closest?.('a[href]');
    if (!link) return;
    let url;
    try {
      url = new URL(link.getAttribute('href'), window.location.href);
    } catch {
      return;
    }
    if (!url.hash || url.hash === '#' || url.origin !== window.location.origin
      || url.pathname !== window.location.pathname) return;
    toggleMenu(nav, navSections, false);
  });
  watchUnderneath(navWrapper, nav);
}
