// Section style "Statement" (styles/section-statement.css): the section's title, word by word,
// so the words can rise into place one after another each time the section arrives.
// With "Statement Lines" too, the title is a few lines of smaller text (each line break the
// author adds with Shift+Enter starts a new line) and its lines rise in turn instead; paragraphs
// after the title are further lines in grey (e.g. "Made to be looked at." / "Made to be lived
// in."), rising after it.
// Safe to re-run; the text is left as authored in Universal Editor (it's edited in place) and
// where it holds more than plain text and line breaks (links, emphasis).

import { inEditor } from './utils/common.js';

// a word whose top is within this many px of the line's is on that line
const SAME_LINE_PX = 4;

/**
 * Numbers each word by the line it sits on, so the lines can rise in turn.
 * @param {HTMLElement[]} words the word spans, in reading order
 */
function numberLines(words) {
  let line = -1;
  let top = null;
  let parent = null;
  words.forEach((word) => {
    const { top: wordTop } = word.getBoundingClientRect();
    const block = word.parentElement;
    if (top === null || block !== parent || Math.abs(wordTop - top) > SAME_LINE_PX) {
      line += 1;
      top = wordTop;
      parent = block;
    }
    word.firstElementChild.style.setProperty('--statement-line', line);
  });
}

/**
 * Wraps each word of `el` in its own span (inline, with the spaces kept as text, so it reads
 * the same); a line break keeps a space before it, so the lines run on where the breaks are
 * hidden (phones).
 * @param {Element} el a heading or paragraph of plain text and line breaks
 * @param {HTMLElement[]} words collects the word spans
 * @returns {boolean} whether it held any words
 */
function splitWords(el, words) {
  const rows = [[]];
  el.childNodes.forEach((node) => {
    if (node.nodeName === 'BR') rows.push([]);
    else rows[rows.length - 1].push(node.textContent);
  });
  const rowWords = rows.map((row) => row.join('').trim().split(/\s+/).filter(Boolean));
  if (!rowWords.some((row) => row.length)) return false;
  const parts = rowWords.flatMap((row, r) => {
    const nodes = row.flatMap((word, i) => {
      const outer = document.createElement('span');
      outer.className = 'statement-word';
      const inner = document.createElement('span');
      inner.textContent = word;
      inner.style.setProperty('--statement-word', words.length);
      outer.append(inner);
      words.push(outer);
      return i ? [document.createTextNode(' '), outer] : [outer];
    });
    return r ? [document.createTextNode(' '), document.createElement('br'), ...nodes] : nodes;
  });
  el.replaceChildren(...parts);
  return true;
}

/**
 * @param {Element} section a `.section.statement`
 */
export default function decorate(section) {
  if (inEditor() || section.classList.contains('is-split')) return;
  const heading = section.querySelector(':scope > .default-content-wrapper :is(h1, h2, h3, h4, h5, h6)');
  if (!heading) return;
  const lines = section.classList.contains('statement-lines');
  // Statement Lines: the title's paragraphs after it are its further lines
  const parts = [heading];
  if (lines) {
    parts.push(...section.querySelectorAll(':scope > .default-content-wrapper p:not(.button-wrapper)'));
  }
  // Statement Lines keeps the author's line breaks; anything else in the text is left as is
  if (parts.some((el) => [...el.children].some((child) => !lines || child.tagName !== 'BR'))) return;

  const words = [];
  if (!parts.map((el) => splitWords(el, words)).some(Boolean)) return;
  section.classList.add('is-split');

  // Statement Lines: the lines as laid out (fewer breaks show on phones, so more lines wrap)
  if (lines) {
    numberLines(words);
    new ResizeObserver(() => numberLines(words)).observe(section);
  }

  // Statement Lines with grey lines (paragraphs after the title): the first scroll down inks
  // them black, the next moves the page on; scrolling up turns them grey again first
  // (scripts/section-snap.js hands the section its gestures while it has a step)
  const grey = lines && parts.length > 1;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (grey && !calm) {
    import('./section-snap.js').then(({ registerBlockScroll }) => {
      registerBlockScroll(section, {
        canScrollDown: () => !section.classList.contains('is-inked'),
        canScrollUp: () => section.classList.contains('is-inked'),
        scrollDown: () => section.classList.add('is-inked'),
        scrollUp: () => section.classList.remove('is-inked'),
      });
    }).catch(() => {});
  }

  // in once most of the section is on screen; out again once it has left, so it replays
  new IntersectionObserver(([entry]) => {
    if (entry.intersectionRatio >= 0.6) {
      section.classList.add('is-in');
      // no scroll steps without motion: the grey lines ink as the section arrives
      if (grey && calm) section.classList.add('is-inked');
    } else if (!entry.isIntersecting || entry.intersectionRatio === 0) {
      section.classList.remove('is-in');
      // left upwards (it's below the screen now): grey again for the next time down
      if (grey && entry.boundingClientRect.top > 0) section.classList.remove('is-inked');
    }
  }, { threshold: [0, 0.6] }).observe(section);
}
