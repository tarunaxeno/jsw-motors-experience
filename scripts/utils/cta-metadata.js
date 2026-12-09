/**
 * The analytics location for an element: its block name, never authored content.
 */
export default function ctaLocationOf(el) {
  const block = el.closest?.('.block, [data-component-name]');
  if (block) {
    return block.dataset.componentName || block.dataset.blockName || block.classList[0];
  }
  if (el.closest?.('.floater')) return 'floater';
  if (el.closest?.('header, nav, .header, .header-wrapper')) return 'header';
  if (el.closest?.('footer, .footer, .footer-wrapper')) return 'footer';
  return 'body';
}
