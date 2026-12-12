/** What the person chose about updating the app. */
export interface UpdateValues {
  /** "Check for updates when Boxelino starts": off until the person turns it on. */
  checkAtStart: boolean;
}

export const DEFAULT_UPDATES: Readonly<UpdateValues> = Object.freeze({ checkAtStart: false });

/** Its own platform key, apart from the other settings: a damaged value elsewhere cannot switch it on. */
const KEY = 'boxelino.updates';

interface Prefs {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/**
 * Whether Boxelino looks for a newer version by itself at start-up, remembered through the platform.
 * Anything missing, damaged or of the wrong kind reads as off, so the app never contacts an address
 * on a guess.
 */
export class UpdateSettings {
  private current: UpdateValues = { ...DEFAULT_UPDATES };

  constructor(private readonly prefs: Prefs | null = null) {
    try {
      const saved = JSON.parse(prefs?.get(KEY) ?? 'null') as { checkAtStart?: unknown } | null;
      if (saved?.checkAtStart === true) this.current = { checkAtStart: true };
    } catch {
      /* corrupt or unavailable storage: off */
    }
  }

  get values(): Readonly<UpdateValues> {
    return this.current;
  }

  update(patch: Partial<UpdateValues>): void {
    this.current = { checkAtStart: (patch.checkAtStart ?? this.current.checkAtStart) === true };
    try {
      this.prefs?.set(KEY, JSON.stringify(this.current));
    } catch {
      /* storage unavailable: the change lasts for this session */
    }
  }
}
