/**
 * Gives the focus back when the search box is closed without going anywhere. The default theme's box
 * focuses its input before it notes where the focus was, so closing it would leave a keyboard reader
 * at the top of the page.
 */
export function returnFocusAfterSearch(page: Window): void {
  const { document } = page;
  const inSearch = (node: unknown) => node instanceof Element && !!node.closest('.VPLocalSearchBox');
  const isSearch = (nodes: NodeList) =>
    [...nodes].some((node) => node instanceof Element && node.classList.contains('VPLocalSearchBox'));

  /** What had the focus before the search box took it, and the address it was opened at. */
  let before: HTMLElement | null = null;
  let address = '';
  document.addEventListener('focusin', ({ target }) => {
    if (target instanceof HTMLElement && !inSearch(target)) before = target;
  });
  document.addEventListener('focusout', ({ target, relatedTarget }) => {
    if (!relatedTarget && !inSearch(target)) before = null;
  });

  // The box is put straight into the body and taken out of it.
  new MutationObserver((changes) => {
    for (const change of changes) {
      if (isSearch(change.addedNodes)) address = page.location.href;
      // A chosen result changes the address just after the box is gone: look once that has happened.
      if (isSearch(change.removedNodes))
        page.setTimeout(() => {
          if (page.location.href === address && document.activeElement === document.body && before?.isConnected)
            before.focus({ preventScroll: true });
        });
    }
  }).observe(document.body, { childList: true });
}
