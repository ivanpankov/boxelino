import type { ToolPreferences } from '../tools/Tool';

/** What the Preferences dialog keeps besides the unit and precision (those live in `UnitSettings`). */
export interface PreferenceValues extends ToolPreferences {
  /** Seconds after a change before unsaved work is copied to the browser. */
  autosaveSeconds: number;
  /** Vertical field of view of the perspective camera, in degrees. */
  fov: number;
}

export const DEFAULT_PREFERENCES: Readonly<PreferenceValues> = Object.freeze({
  circleSegments: 24,
  polygonSides: 6,
  arcSegments: 12,
  autosaveSeconds: 3,
  fov: 35,
});

/** The limits the dialog enforces, and the file of stored values is checked against. */
export const PREFERENCE_LIMITS: Record<keyof PreferenceValues, [min: number, max: number]> = {
  circleSegments: [3, 999],
  polygonSides: [3, 999],
  arcSegments: [1, 999],
  autosaveSeconds: [1, 600],
  fov: [1, 120],
};

const KEY = 'boxelino.preferences';

interface Prefs {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/**
 * Application preferences, remembered through the platform. Tools read the segment defaults when they
 * are activated, so a change applies to the next shape drawn.
 */
export class Preferences implements ToolPreferences {
  private current: PreferenceValues = { ...DEFAULT_PREFERENCES };
  private readonly listeners = new Set<() => void>();

  constructor(private readonly prefs: Prefs | null = null) {
    try {
      const saved = JSON.parse(prefs?.get(KEY) ?? 'null') as Record<string, unknown> | null;
      for (const key of Object.keys(DEFAULT_PREFERENCES) as (keyof PreferenceValues)[]) {
        const v = saved?.[key];
        const [min, max] = PREFERENCE_LIMITS[key];
        if (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max) this.current[key] = v;
      }
    } catch {
      /* corrupt or unavailable storage: the defaults */
    }
  }

  get values(): Readonly<PreferenceValues> {
    return this.current;
  }

  get circleSegments(): number {
    return this.current.circleSegments;
  }
  get polygonSides(): number {
    return this.current.polygonSides;
  }
  get arcSegments(): number {
    return this.current.arcSegments;
  }

  update(patch: Partial<PreferenceValues>): void {
    this.current = { ...this.current, ...patch };
    try {
      this.prefs?.set(KEY, JSON.stringify(this.current));
    } catch {
      /* storage unavailable: the change lasts for this session */
    }
    for (const l of this.listeners) l();
  }

  onChange(listener: () => void): void {
    this.listeners.add(listener);
  }
}
