// Settles the page after focus moves, and once the on-screen keyboard has closed

export const typingField = (el) => el?.closest?.('input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"]), textarea, select, [contenteditable="true"]');

/**
 * Listens for focus changes
 * @param {object} engine what the snap shares with this
 * @returns {{isHolding: function(): boolean}} true while the keyboard is closing
 */
export default function createKeyboardSettle({
  sections, footer, getStops, currentElement, engineIdle, jumpTo, realign, canSettle,
  isSelecting, isMouseDown,
}) {
  // after leaving a text field: its section, held until the keyboard has closed (-1: none)
  let keyboardSection = -1;

  // focus moved outside the current section: jump to the section it is in (even a text field)
  document.addEventListener('focusin', (e) => {
    const el = e.target;
    if (!el?.closest || currentElement()?.contains(el)) return;
    let target = sections.findIndex((section) => section.contains(el));
    if (target < 0 && footer?.contains(el)) target = getStops().length - 1;
    if (target < 0) return;
    window.setTimeout(() => { if (engineIdle()) jumpTo(target); }, 0);
  });
  // leaving a text field closes the keyboard and iOS scrolls back
  let settleTimer = 0;
  let maxTimer = 0;
  let holdUntil = 0;
  const releaseKeyboard = () => {
    clearTimeout(settleTimer);
    clearTimeout(maxTimer);
    const target = keyboardSection;
    if (target < 0) return;
    const selected = isSelecting() && !window.getSelection()?.isCollapsed;
    if ((selected || isMouseDown()) && performance.now() < holdUntil) {
      settleTimer = window.setTimeout(releaseKeyboard, 200);
      return;
    }
    keyboardSection = -1;
    // still typing (focus moved to another field, e.g. first → last name): keyboard stays open
    if (typingField(document.activeElement)) return;
    // not overOverlay: a touch on the form's own scroll area mustn't keep it off its stop
    if (canSettle()) jumpTo(target);
  };
  // waits until the screen has stopped resizing and scrolling for a moment, at most 1.2s
  const settleLater = (ms = 200) => {
    clearTimeout(settleTimer);
    settleTimer = window.setTimeout(releaseKeyboard, ms);
  };
  const onKeyboardMove = () => { if (keyboardSection >= 0) settleLater(); };
  window.visualViewport?.addEventListener('resize', onKeyboardMove);
  window.visualViewport?.addEventListener('scroll', onKeyboardMove);
  window.addEventListener('scroll', onKeyboardMove, { passive: true });
  // a swipe or link moves the page on purpose: drop the hold
  document.addEventListener('snap:start', () => {
    if (keyboardSection < 0) return;
    keyboardSection = -1;
    clearTimeout(settleTimer);
    clearTimeout(maxTimer);
  });
  document.addEventListener('focusout', (e) => {
    if (!typingField(e.target)) return;
    const section = sections.findIndex((s) => s.contains(e.target));
    // a field outside the sections (e.g. the footer): settle on the nearest stop as before
    if (section < 0) {
      window.setTimeout(realign, 300);
      return;
    }
    keyboardSection = section;
    holdUntil = performance.now() + 5000;
    settleLater(400);
    clearTimeout(maxTimer);
    maxTimer = window.setTimeout(releaseKeyboard, 1200);
  });

  return { isHolding: () => keyboardSection >= 0 };
}
