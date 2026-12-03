/**
 * One Tab stop for a set of items, with the arrow keys moving between them, following the
 * ARIA Authoring Practices. The movement is pure, over the items shown, in order. `InputManager`
 * leaves these keys alone inside a tree, tab list, list or menu (`keyStaysLocal`).
 */

/** A tree, a row of tabs, a list of choices, or one menu's items. */
export type RovingKind = 'tree' | 'tabs' | 'list' | 'menu';

export interface RovingItem {
  id: string;
  /** In a tree, the item this one is inside. */
  parent?: string;
  /** In a tree: whether an item that can open is open. Absent for one with nothing to open. */
  expanded?: boolean;
}

export type RovingAction =
  | { type: 'focus'; id: string }
  | { type: 'open'; id: string }
  | { type: 'close'; id: string }
  /** The widget's key with nowhere to go (the end of a list): it does nothing, and does not scroll. */
  | { type: 'stay' };

const STEPS: Readonly<Record<RovingKind, Readonly<Record<string, -1 | 1>>>> = {
  tree: { ArrowUp: -1, ArrowDown: 1 },
  tabs: { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 },
  list: { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 },
  menu: { ArrowUp: -1, ArrowDown: 1 },
};

/** What `key` does on the item `current`, or null when it is not one of the widget's moving keys. */
export function rovingAction(
  kind: RovingKind,
  items: readonly RovingItem[],
  current: string,
  key: string,
): RovingAction | null {
  const at = items.findIndex((item) => item.id === current);
  if (at < 0) return null;
  const go = (item: RovingItem | undefined): RovingAction =>
    item && item.id !== current ? { type: 'focus', id: item.id } : { type: 'stay' };
  if (key === 'Home') return go(items[0]);
  if (key === 'End') return go(items.at(-1));
  const step = STEPS[kind][key];
  if (step) return go(items[at + step]); // the ends do not wrap
  if (kind !== 'tree' || (key !== 'ArrowRight' && key !== 'ArrowLeft')) return null;
  const item = items[at]!;
  if (key === 'ArrowRight') {
    if (item.expanded === false) return { type: 'open', id: item.id };
    return go(item.expanded ? items.find((other) => other.parent === item.id) : undefined);
  }
  if (item.expanded) return { type: 'close', id: item.id };
  return go(items.find((other) => other.id === item.parent));
}

/**
 * The item that holds the Tab stop: `wanted` while it is shown, else the nearest of those it was
 * inside that still is, else `fallback`, else the first.
 */
export function tabStop(
  ids: readonly string[],
  wanted: string | null,
  parentOf: (id: string) => string | undefined = () => undefined,
  fallback?: string,
): string | null {
  const shown = new Set(ids);
  for (let id: string | undefined = wanted ?? undefined; id !== undefined; id = parentOf(id))
    if (shown.has(id)) return id;
  return fallback !== undefined && shown.has(fallback) ? fallback : (ids[0] ?? null);
}

/**
 * Runs `use` for each key pressed on `element` or inside it without Ctrl, Alt or Meta. A key it
 * uses (it returns true) does not also scroll the page or the panel.
 */
export function onRovingKeys(element: HTMLElement, use: (key: string, target: HTMLElement) => boolean): void {
  element.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey || !(event.target instanceof HTMLElement)) return;
    if (use(event.key, event.target)) event.preventDefault();
  });
}
