// Section style "Statement" (styles/section-statement.css): the section's title, word by word,
// so the words can rise into place one after another each time the section arrives.
// With "Statement Lines" too, the title is a few lines of smaller text (each line break the
// author adds with Shift+Enter starts a new line) and its lines rise in turn instead.
// Safe to re-run; the title is left as authored in Universal Editor (it's edited in place) and
// where it holds more than plain text and line breaks (links, emphasis).

import { inEditor } from './utils/common.js';

// a word whose top is within this many px of the line's is on that line
const SAME_LINE_PX = 4;

/**
 * Numbers each word by the line it sits on, so the lines can rise in turn.
 * @param {HTMLElement[]} words the word spans
 */
function numberLines(words) {
  let line = -1;
  let top = null;
  words.forEach((word) => {
    const { offsetTop } = word;
    if (top === null || Math.abs(offsetTop - top) > SAME_LINE_PX) {
      line += 1;
      top = offsetTop;
    }
    word.firstElementChild.style.setProperty('--statement-line', line);
  });
}

/**
 * @param {Element} section a `.section.statement`
 */
export default function decorate(section) {
  if (inEditor() || section.classList.contains('is-split')) return;
  const heading = section.querySelector(':scope > .default-content-wrapper :is(h1, h2, h3, h4, h5, h6)');
  if (!heading) return;
  const lines = section.classList.contains('statement-lines');
  // Statement Lines keeps the author's line breaks; anything else in the title is left as is
  if ([...heading.children].some((child) => !lines || child.tagName !== 'BR')) return;

  // the title's text, one entry per line (between its line breaks)
  const rows = [[]];
  heading.childNodes.forEach((node) => {
    if (node.nodeName === 'BR') rows.push([]);
    else rows[rows.length - 1].push(node.textContent);
  });
  const rowWords = rows.map((row) => row.join('').trim().split(/\s+/).filter(Boolean));
  if (!rowWords.some((row) => row.length)) return;

  // each word in its own span (inline, with the spaces kept as text, so the title reads the same);
  // a line break keeps a space before it, so the lines run on where the breaks are hidden (phones)
  let index = 0;
  const words = [];
  const parts = rowWords.flatMap((row, r) => {
    const nodes = row.flatMap((word, i) => {
      const outer = document.createElement('span');
      outer.className = 'statement-word';
      const inner = document.createElement('span');
      inner.textContent = word;
      inner.style.setProperty('--statement-word', index);
      index += 1;
      outer.append(inner);
      words.push(outer);
      return i ? [document.createTextNode(' '), outer] : [outer];
    });
    return r ? [document.createTextNode(' '), document.createElement('br'), ...nodes] : nodes;
  });
  heading.replaceChildren(...parts);
  section.classList.add('is-split');

  // Statement Lines: the lines as laid out (fewer breaks show on phones, so more lines wrap)
  if (lines) {
    numberLines(words);
    new ResizeObserver(() => numberLines(words)).observe(heading);
  }

  // in once most of the section is on screen; out again once it has left, so it replays
  new IntersectionObserver(([entry]) => {
    if (entry.intersectionRatio >= 0.6) section.classList.add('is-in');
    else if (!entry.isIntersecting || entry.intersectionRatio === 0) section.classList.remove('is-in');
  }, { threshold: [0, 0.6] }).observe(section);
}
