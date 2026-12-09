// Which element, if any, a scroll gesture belongs to

// a floating layer: fixed/absolute and clipped (replaced media excluded)
const isFloatingLayer = (node) => {
  if (['IMG', 'VIDEO', 'CANVAS', 'OBJECT', 'EMBED'].includes(node.tagName)) return false;
  // data-snap-passthrough opts content out; a nearer data-snap-hold opts it back in
  if (node.closest('[data-snap-passthrough], [data-snap-hold]')?.matches('[data-snap-passthrough]')) return false;
  const style = getComputedStyle(node);
  return (style.position === 'fixed' || style.position === 'absolute') && style.overflowY !== 'visible';
};

// elements that take a scroll gesture over them themselves when they can (a stepped panel in
// a No Snap section): owner → (direction) => true while it takes gestures that way
const owners = new Map();
export const ownGestures = (el, takes) => owners.set(el, takes);
const owns = (node, direction) => owners.get(node)?.(direction) === true;

// a list only a few px too tall isn't taken for a scroller
const SCROLL_SLACK = 8; // px
const overflows = (node) => node.scrollHeight - node.clientHeight > SCROLL_SLACK;

// over a floating layer or a scrollable ancestor (either direction)
export const isSelfScrollable = (el) => {
  for (let node = el; node && node !== document.body; node = node.parentElement) {
    if (node.tagName === 'IFRAME') return true;
    if (isFloatingLayer(node)) return true;
    const oy = getComputedStyle(node).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && overflows(node)) {
      return true;
    }
  }
  return false;
};

// `node` scrolls and has room left to move in `direction` (1 = down, -1 = up)
export const canScrollFurther = (node, direction) => {
  const oy = getComputedStyle(node).overflowY;
  if (!(oy === 'auto' || oy === 'scroll') || !overflows(node)) return false;
  const atTop = node.scrollTop <= 0;
  // -1 tolerates sub-pixel rounding at the bottom edge
  const atBottom = node.scrollTop + node.clientHeight >= node.scrollHeight - 1;
  return direction > 0 ? !atBottom : !atTop;
};

// 'native' (leave it to a scrollable node), 'swallow' (floating layer), or null
export const resolveGesture = (el, direction) => {
  for (let node = el; node && node !== document.body; node = node.parentElement) {
    if (node.tagName === 'IFRAME') return { mode: 'native', node }; // its scroll can't be read
    if (canScrollFurther(node, direction) || owns(node, direction)) return { mode: 'native', node };
    if (isFloatingLayer(node)) return { mode: 'swallow' };
    if (node.hasAttribute('data-snap-contain') && overflows(node)) return { mode: 'swallow' };
  }
  return null;
};

export const sidewaysScroller = (el) => {
  for (let node = el; node && node !== document.body; node = node.parentElement) {
    const ox = getComputedStyle(node).overflowX;
    if ((ox === 'auto' || ox === 'scroll') && node.scrollWidth > node.clientWidth) return node;
  }
  return null;
};

export const verticalScroller = (el) => {
  for (let node = el; node && node !== document.body; node = node.parentElement) {
    if (node.tagName === 'IFRAME' || isFloatingLayer(node)) return null;
    const oy = getComputedStyle(node).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && overflows(node)) return node;
  }
  return null;
};

// an iframe, a fixed layer or a list with room that way keeps the scroll
export const keepsScroll = (el, direction) => {
  for (let node = el; node && node !== document.body; node = node.parentElement) {
    if (node.tagName === 'IFRAME' || canScrollFurther(node, direction) || owns(node, direction)
      || getComputedStyle(node).position === 'fixed') return true;
  }
  return false;
};

// composedPath()[0], not .target: shadow-DOM panels retarget .target to their host
export const eventOrigin = (e) => (e.composedPath ? e.composedPath()[0] : e.target) || e.target;
