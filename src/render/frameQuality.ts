/** How long after the last camera change the view is drawn antialiased again (within 200 ms). */
export const SETTLE_MS = 150;

/** Runs `run` after `ms` milliseconds; returns a function that cancels it. */
export type Schedule = (ms: number, run: () => void) => () => void;

export const browserSchedule: Schedule = (ms, run) => {
  const id = setTimeout(run, ms);
  return () => clearTimeout(id);
};

/**
 * Decides whether each frame is a moving frame, drawn without antialiasing so navigation stays
 * fluid on large models, or a still frame, drawn antialiased. A frame is moving when the camera
 * changed since the previous frame or is animating. After a moving frame, one still frame is asked
 * for `SETTLE_MS` after the last change. Redraws without a camera change (hover, selection, edits,
 * tool previews) are still frames.
 */
export class FrameQuality {
  private changed = false;
  private cancelSettle: (() => void) | null = null;

  constructor(
    private readonly requestFrame: () => void,
    private readonly schedule: Schedule = browserSchedule,
  ) {}

  /** The camera moved (call before the frame that shows it is drawn). */
  cameraChanged(): void {
    this.changed = true;
  }

  /** Called once per frame, before drawing: true for a moving frame. */
  frame(animating: boolean): boolean {
    const moving = this.changed || animating;
    this.changed = false;
    if (moving) {
      this.cancelSettle?.();
      this.cancelSettle = this.schedule(SETTLE_MS, () => {
        this.cancelSettle = null;
        this.requestFrame();
      });
    }
    return moving;
  }

  /** True while a still frame is still to come after movement. */
  get settling(): boolean {
    return this.cancelSettle !== null;
  }

  dispose(): void {
    this.cancelSettle?.();
    this.cancelSettle = null;
  }
}
