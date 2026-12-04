/**
 * Makes the page jump instead of gliding while the system asks for reduced motion. The default theme
 * scrolls smoothly from script (a heading's own link, "Return to top"), which no style can turn off.
 * The setting is read at each scroll, so a change is followed at once.
 */
export function jumpWhenMotionIsReduced(page: Window): void {
  const reduced = page.matchMedia('(prefers-reduced-motion: reduce)');
  const scrollTo = page.scrollTo.bind(page);
  page.scrollTo = ((first?: ScrollToOptions | number, second?: number) => {
    if (typeof first === 'number') scrollTo(first, second ?? 0);
    else scrollTo(reduced.matches ? { ...first, behavior: 'instant' } : { ...first });
  }) as Window['scrollTo'];
}
