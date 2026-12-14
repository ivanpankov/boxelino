/** Its own platform key: 'on' or 'off' is the person's choice from View → Modifier Bar; absent leaves it to the device. */
const KEY = 'boxelino.modifierBar';

interface Prefs {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/**
 * Whether the modifier bar shows. Left to the device, it shows for a coarse primary pointer (a
 * tablet) and once a finger or a pen has been seen in the session (a touch laptop). View → Modifier
 * Bar overrides that either way, and the choice is remembered through the platform.
 */
export class ModifierBarVisibility {
  private choice: boolean | null = null;
  private touched = false;
  /** Runs when `visible` may have changed. */
  onChange: () => void = () => {};

  constructor(
    private readonly prefs: Prefs | null,
    /** Whether the primary pointer is coarse (`(pointer: coarse)`). */
    private readonly coarse: () => boolean,
  ) {
    try {
      const saved = prefs?.get(KEY);
      if (saved === 'on') this.choice = true;
      else if (saved === 'off') this.choice = false;
    } catch {
      /* unavailable storage: left to the device */
    }
  }

  get visible(): boolean {
    return this.choice ?? (this.touched || this.coarse());
  }

  /** A finger or a pen was seen. */
  touchSeen(): void {
    if (this.touched) return;
    this.touched = true;
    this.onChange();
  }

  /** The person's choice, from the View menu. */
  choose(show: boolean): void {
    this.choice = show;
    try {
      this.prefs?.set(KEY, show ? 'on' : 'off');
    } catch {
      /* storage unavailable: the choice lasts for this session */
    }
    this.onChange();
  }

  /** The device's pointer changed (a keyboard dock was attached to a tablet). */
  deviceChanged(): void {
    if (this.choice === null) this.onChange();
  }
}
