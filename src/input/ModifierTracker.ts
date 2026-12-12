import type { ModifierState } from './types';

export interface HeldKeys {
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
}

/**
 * Turns held keys into semantic modifier flags. Overrides let other input sources
 * (v2 on-screen buttons) force a flag on or off regardless of the keyboard.
 */
export class ModifierTracker {
  private held: HeldKeys = { shift: false, ctrl: false, alt: false };
  private overrides: Partial<ModifierState> = {};

  /** Returns true when the held keys changed. */
  setHeld(next: HeldKeys): boolean {
    const changed = next.shift !== this.held.shift || next.ctrl !== this.held.ctrl || next.alt !== this.held.alt;
    this.held = { ...next };
    return changed;
  }

  setOverride(flag: keyof ModifierState, value: boolean | null): void {
    if (value === null) delete this.overrides[flag];
    else this.overrides[flag] = value;
  }

  get state(): Readonly<ModifierState> {
    const { shift, ctrl, alt } = this.held;
    return {
      copy: ctrl,
      fromCenter: ctrl,
      uniform: shift,
      lockInference: shift,
      noSnap: alt,
      selectAdd: ctrl && !shift,
      selectToggle: shift && !ctrl,
      selectSubtract: ctrl && shift,
      hide: shift && !ctrl,
      soften: ctrl && !shift,
      unsoften: ctrl && shift,
      sample: alt,
      fill: ctrl,
      replace: shift,
      flip: shift,
      ...this.overrides,
    };
  }
}
