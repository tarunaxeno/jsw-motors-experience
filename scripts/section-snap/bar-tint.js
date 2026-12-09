import isCombat from './theme.js';

// carry the background colour of the section (or footer) under each edge.
const isFilled = (c) => !!c && c !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(c);
// see-through in part (a field's tint, a glass panel): not a section's colour, and over the
// page's black it drew a line across the screen at the edge
const isSheer = (c) => /rgba\(.*,\s*0?\.\d+\)$/.test(c);
// controls are no section's surface, however wide (the Reserve form's fields on phones)
const CONTROLS = 'input, select, textarea, button';

// a node's colour, '' if see-through, null for a background picture
function paintOf(node) {
  const style = getComputedStyle(node);
  if (style.backgroundImage !== 'none') return null;
  const colour = style.backgroundColor;
  return isFilled(colour) && !isSheer(colour) ? colour : '';
}

// the section's own colour, never its blocks' or animations' (the footer paints on its .footer)
function colourOf(part) {
  for (let node = part, depth = 0; node && depth < 3; node = node.firstElementChild, depth += 1) {
    const paint = paintOf(node);
    if (paint !== '') return paint || '';
  }
  return '';
}

const MEDIA = 'img, picture, video, canvas, svg';

const SAMPLES = 9;

function paintAt(part, x, y) {
  const top = document.elementsFromPoint(x, y).find((el) => part.contains(el));
  for (let node = top; node && part.contains(node); node = node.parentElement) {
    if (node.matches(MEDIA)) return null;
    const style = getComputedStyle(node);
    if (style.backgroundImage !== 'none') return null;
    if (isFilled(style.backgroundColor)) return style.backgroundColor;
  }
  return colourOf(part);
}

const matchesRow = (part, clientY, colour) => Array.from({ length: SAMPLES }, (_, i) => (
  paintAt(part, (window.innerWidth * (i + 0.5)) / SAMPLES, clientY)
)).every((paint) => paint === colour);

// what the section shows at an edge (clientY): a picture or video there gives null (no strip,
// so it can't draw a line across it)
function edgeColourOf(part, clientY, wholeRow) {
  // Combat: full-width layers only, not inset buttons or dividers
  const wide = window.innerWidth * (isCombat() ? 0.98 : 0.9);
  const layers = document.elementsFromPoint(window.innerWidth / 2, clientY)
    .filter((el) => part.contains(el) && !el.matches(CONTROLS)
      && el.getBoundingClientRect().width >= wide);
  const layer = layers.find((el) => el.matches(MEDIA) || paintOf(el) !== '');
  let colour;
  if (!layer) colour = colourOf(part);
  else colour = layer.matches(MEDIA) ? null : paintOf(layer);
  if (!colour || !wholeRow) return colour;
  return matchesRow(part, clientY, colour) ? colour : null;
}

export default function initBarTint(main) {
  if (!CSS.supports('-webkit-touch-callout', 'none')) return;
  if (document.querySelector('[data-aue-resource]')) return;
  const strip = document.createElement('div');
  strip.className = 'bar-tint is-top';
  strip.setAttribute('aria-hidden', 'true');
  // 100svh, the sections' height: innerHeight reaches behind the toolbar into the next section
  const screen = document.createElement('div');
  screen.style.cssText = 'position:absolute;top:0;height:100svh;visibility:hidden;pointer-events:none';
  document.body.append(strip, screen);

  const tinted = {};
  // from the layout (offsetTop), so a Wave In cut doesn't switch the top bar early
  const tint = () => {
    const parts = [...main.querySelectorAll(':scope > .section'), document.querySelector('footer')]
      .filter(Boolean);
    const end = Math.max(0, document.body.offsetHeight - window.innerHeight);
    const y = Math.min(Math.max(0, window.scrollY), end);
    const view = screen.offsetHeight || window.innerHeight;
    [['top', 0.5], ['bottom', view - 0.5]].forEach(([edge, clientY]) => {
      const at = y + clientY;
      const part = parts.find((el) => el.offsetTop <= at && el.offsetTop + el.offsetHeight > at);
      if (!part) return;
      const colour = edgeColourOf(part, clientY, edge === 'top');
      if (colour === tinted[edge]) return;
      tinted[edge] = colour;
      if (colour) document.body.style.setProperty(`--bar-tint-${edge}`, colour);
      else document.body.style.removeProperty(`--bar-tint-${edge}`);
    });
  };
  tint();
  // Combat: hidden during a snap move, as the colour lags behind and shows as a line
  if (isCombat()) {
    document.addEventListener('snap:start', () => {
      strip.hidden = true;
    });
    document.addEventListener('snap:end', () => {
      tint();
      strip.hidden = false;
    });
  }
  window.addEventListener('scroll', tint, { passive: true });
  window.addEventListener('resize', tint, { passive: true });
  // a few times a second too, for animations that change a section in place
  window.setInterval(() => { if (!document.hidden) tint(); }, 250);
}
