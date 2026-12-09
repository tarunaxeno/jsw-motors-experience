// Blocks that consume gestures to step their own content before the page advances.
export const blockScrollRegistry = new Map();

/** Register a block's scroll controller */
export function registerBlockScroll(sectionEl, controller) {
  blockScrollRegistry.set(sectionEl, controller);
}

/** Unregister a block's scroll controller, calling `destroy` if provided */
export function unregisterBlockScroll(sectionEl) {
  const controller = blockScrollRegistry.get(sectionEl);
  if (controller?.destroy) controller.destroy();
  blockScrollRegistry.delete(sectionEl);
}
