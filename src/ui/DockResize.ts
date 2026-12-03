/** The right dock's width limits (px). The stylesheet also keeps it within half the window. */
export const DOCK_WIDTH: Readonly<{ min: number; max: number; initial: number }> = { min: 220, max: 720, initial: 260 };

const KEY = 'boxelino.dockWidth';

interface Prefs {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export function clampDockWidth(width: number): number {
  if (!Number.isFinite(width)) return DOCK_WIDTH.initial;
  return Math.round(Math.min(DOCK_WIDTH.max, Math.max(DOCK_WIDTH.min, width)));
}

export function loadDockWidth(prefs: Prefs | null): number {
  try {
    const saved = prefs?.get(KEY);
    return saved ? clampDockWidth(Number(saved)) : DOCK_WIDTH.initial;
  } catch {
    return DOCK_WIDTH.initial; // storage unavailable
  }
}

export function saveDockWidth(prefs: Prefs | null, width: number): void {
  try {
    prefs?.set(KEY, String(clampDockWidth(width)));
  } catch {
    /* storage unavailable: the width lasts for this session */
  }
}

/**
 * The handle on the dock's left edge: drag it to change the width, double-click it for the
 * initial one. It is the dock's next sibling, not its child, so it does not scroll with the panels.
 */
export function createDockResize(dock: HTMLElement, prefs: Prefs | null): HTMLElement {
  const handle = document.createElement('div');
  handle.className = 'dock-resize';
  handle.title = 'Drag to change the width. Double-click to reset it.';
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', 'vertical');
  const apply = (width: number) => dock.style.setProperty('--dock-width', `${clampDockWidth(width)}px`);
  // The width the person chose. A narrow window can show less than it.
  let chosen = loadDockWidth(prefs);
  apply(chosen);
  const choose = (width: number) => {
    chosen = clampDockWidth(width);
    apply(chosen);
    saveDockWidth(prefs, chosen);
  };

  let start: { x: number; width: number } | null = null;
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    start = { x: e.clientX, width: dock.getBoundingClientRect().width };
    handle.setPointerCapture(e.pointerId);
    e.preventDefault(); // no text selection while dragging
  });
  handle.addEventListener('pointermove', (e) => {
    if (start) apply(start.width + start.x - e.clientX);
  });
  const end = () => {
    if (!start) return;
    const shown = dock.getBoundingClientRect().width;
    // Only a drag that changed what is shown is a choice. A press, or a drag against the
    // half-window limit, keeps the chosen width, which may be wider than what is shown.
    if (Math.round(shown) === Math.round(start.width)) apply(chosen);
    else choose(shown);
    start = null;
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
  handle.addEventListener('dblclick', () => choose(DOCK_WIDTH.initial));
  return handle;
}
