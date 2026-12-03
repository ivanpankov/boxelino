/**
 * Catches the second half of a double-click wherever it lands. A first click that redraws the
 * panels can move another element under the pointer (selecting in the Outliner makes Entity Info
 * above it taller), so a `dblclick` listener on the clicked element is not enough.
 *
 * Called from the first click's handler. If the next click completes a double-click (the browser
 * counts it by time and place, whatever element is there now), it runs `onSecond`, and what is
 * under the pointer does not react. Any other next click passes through untouched.
 */
export function onSecondClick(root: EventTarget, onSecond: () => void): void {
  disarm.get(root)?.();
  const listener = (e: Event) => {
    stop();
    if ((e as MouseEvent).detail !== 2) return;
    swallow(e);
    // The browser's own dblclick follows at once, aimed at the same element: keep it from acting too.
    root.addEventListener('dblclick', swallow, { capture: true, once: true });
    setTimeout(() => root.removeEventListener('dblclick', swallow, { capture: true }));
    onSecond();
  };
  const stop = () => {
    root.removeEventListener('click', listener, { capture: true });
    disarm.delete(root);
  };
  disarm.set(root, stop);
  root.addEventListener('click', listener, { capture: true });
}

const disarm = new WeakMap<EventTarget, () => void>();

function swallow(e: Event): void {
  e.preventDefault();
  e.stopPropagation();
}
