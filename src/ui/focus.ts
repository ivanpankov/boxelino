/** Keyboard focus in the interface. Reading keys is `rovingFocus.ts`. */
import { onRovingKeys } from './rovingFocus';

/**
 * After a click with the mouse, a control gives the keys back to the shortcuts and the measurements
 * box. One reached by keyboard (it shows the focus outline) keeps them, so that the person keeps
 * their place. Call it before the control's action, which may redraw it or open something.
 */
export function releaseFocus(element: HTMLElement): void {
  if (!element.matches(':focus-visible')) element.blur();
}

/**
 * `releaseFocus` for a list to choose from, on which the browser shows the focus outline however
 * it got the focus: a choice made without a key press on it was made with the mouse, and gives the
 * keys back. Add it before the listener that acts on the choice.
 */
export function releaseAfterMouseChoice(select: HTMLSelectElement): void {
  let byKeys = false;
  onRovingKeys(select, () => {
    byKeys = true;
    return false; // the list uses the key itself
  });
  select.addEventListener('blur', () => (byKeys = false));
  select.addEventListener('change', () => {
    if (!byKeys) select.blur();
  });
}

const FOCUSABLE = 'button, input, select, textarea, summary, [tabindex]';

/** What makes a control the same one after a redraw: its `data-focus-key`, else its kind and name. */
const focusKey = (element: HTMLElement): string =>
  element.dataset.focusKey ?? `${element.tagName} ${element.getAttribute('aria-label') ?? element.textContent}`;

/** The key of the control that has the focus inside `container`, if one has. */
export function focusedKeyIn(container: HTMLElement): string | undefined {
  const active = document.activeElement;
  return active instanceof HTMLElement && container.contains(active) ? focusKey(active) : undefined;
}

/**
 * Redraws what is inside `container` without losing the keyboard's place: the control that had the
 * focus has it again, as the nth of those with its key.
 */
export function keepingFocus(container: HTMLElement, redraw: () => void): void {
  const key = focusedKeyIn(container);
  if (key === undefined) {
    redraw();
    return;
  }
  const same = () => [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => focusKey(e) === key);
  const nth = same().indexOf(document.activeElement as HTMLElement);
  redraw();
  // Unless the redraw moved the focus itself.
  if (document.activeElement && document.activeElement !== document.body) return;
  const found = same();
  (found[nth] ?? found.at(-1))?.focus({ preventScroll: true });
}
