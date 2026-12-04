/** A tap lasts at most this long (ms): a longer press is Ctrl held, and then let go. */
export const TAP_MS = 500;

/**
 * Recognises a tap of Ctrl (or Meta, which counts as Ctrl): pressed and released on its own, soon,
 * with no other key, pointer button or wheel in between. So Ctrl held for a click or a shortcut is
 * not a tap. Keys are named as `KeyboardEvent.key` names them.
 */
export class CtrlTap {
  private pressed: { key: string; time: number } | null = null;

  /** A key went down. `alone`: no other modifier is held with it. Auto-repeats are not to be passed. */
  down(key: string, time: number, alone: boolean): void {
    this.pressed = alone && (key === 'Control' || key === 'Meta') ? { key, time } : null;
  }

  /** A key went up. True when that completes a tap. */
  up(key: string, time: number): boolean {
    const pressed = this.pressed;
    if (!pressed || pressed.key !== key) return false;
    this.pressed = null;
    return time - pressed.time <= TAP_MS;
  }

  /** Something else happened: whatever is held now is no tap. */
  interrupt(): void {
    this.pressed = null;
  }
}
