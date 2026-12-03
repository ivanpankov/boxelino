/** The UI scale's steps, in percent. */
export const UI_SCALES = [80, 90, 100, 110, 125, 150, 175, 200] as const;
export type UiScalePercent = (typeof UI_SCALES)[number];
export const DEFAULT_UI_SCALE: UiScalePercent = 100;

const KEY = 'boxelino.uiScale';

interface Prefs {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/** `<html>`'s style, which carries the scale to the stylesheet. */
interface StyleTarget {
  style: { setProperty(name: string, value: string): void };
}

/** The step nearest to `percent`; the default for what is no number. */
export function clampUiScale(percent: number): UiScalePercent {
  if (!Number.isFinite(percent)) return DEFAULT_UI_SCALE;
  return UI_SCALES.reduce((best, step) => (Math.abs(step - percent) < Math.abs(best - percent) ? step : best));
}

/**
 * How large the interface is drawn: the menus, toolbars, panels, status bar, dialogs, assistant pane
 * and view cube, which the stylesheet zooms by `--ui-scale`. The 3D view is not scaled. Remembered
 * through the platform.
 */
export class UiScale {
  private current: UiScalePercent = DEFAULT_UI_SCALE;

  constructor(
    private readonly prefs: Prefs | null = null,
    private readonly root?: StyleTarget,
  ) {
    try {
      const saved = prefs?.get(KEY);
      if (saved) this.current = clampUiScale(Number(saved));
    } catch {
      /* unavailable storage: the default */
    }
    this.apply();
  }

  get percent(): UiScalePercent {
    return this.current;
  }

  set(percent: number): void {
    const next = clampUiScale(percent);
    if (next === this.current) return;
    this.current = next;
    try {
      this.prefs?.set(KEY, String(next));
    } catch {
      /* storage unavailable: the scale lasts for this session */
    }
    this.apply();
  }

  private apply(): void {
    this.root?.style.setProperty('--ui-scale', String(this.current / 100));
  }
}
