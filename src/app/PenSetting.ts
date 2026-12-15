/** Its own platform key: 'on' or 'off' is the person's choice with the Pen toggle; absent leaves it to the first pen contact. */
const KEY = 'boxelino.penMode';

interface Prefs {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/**
 * Whether pen mode is on, and whether the person chose. Unchosen, the first pen contact turns it on
 * for the session (the input layer does that, and tells `autoOn`); once chosen with the toggle, the
 * choice is remembered through the platform and the pen leaves it be.
 */
export class PenSetting {
  private choice: boolean | null = null;
  private auto = false;
  /** Runs when the state may have changed. */
  onChange: () => void = () => {};

  constructor(private readonly prefs: Prefs | null) {
    try {
      const saved = prefs?.get(KEY);
      if (saved === 'on') this.choice = true;
      else if (saved === 'off') this.choice = false;
    } catch {
      /* unavailable storage: left to the pen */
    }
  }

  get on(): boolean {
    return this.choice ?? this.auto;
  }

  /** Whether the person chose, which the first pen contact must not override. */
  get chosen(): boolean {
    return this.choice !== null;
  }

  /** The first pen contact turned pen mode on. */
  autoOn(): void {
    if (this.choice !== null || this.auto) return;
    this.auto = true;
    this.onChange();
  }

  /** The person's choice, with the Pen toggle. */
  choose(on: boolean): void {
    this.choice = on;
    try {
      this.prefs?.set(KEY, on ? 'on' : 'off');
    } catch {
      /* storage unavailable: the choice lasts for this session */
    }
    this.onChange();
  }
}
