import type { MeasurementsBox } from './MeasurementsBox';

/** How long a flashed message stays. */
const FLASH_MS = 8000;

/**
 * Bottom bar: instruction text on the left, then a message that goes away by itself, the Claude
 * Code connection's state while Preferences → Claude Code is on, and the measurements box on the
 * right. The text, the message and the connection's state are announced politely as they change; the
 * measurements box, whose value follows the pointer, is outside those regions.
 */
export class StatusBar {
  readonly element: HTMLElement;
  private readonly text: HTMLElement;
  /** Heard, not seen: what has no visible words, such as a rejected value. */
  private readonly note: HTMLElement;
  private readonly bridge: HTMLElement;
  /** A message that goes away by itself, such as where a downloaded file went. */
  private readonly flashed: HTMLElement;
  private noteTimer = 0;
  private flashTimer = 0;

  constructor(vcb: MeasurementsBox) {
    this.element = document.createElement('div');
    this.element.className = 'statusbar';
    const status = document.createElement('div');
    status.className = 'status-text';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-atomic', 'false'); // only what changed is read, not the whole line again
    this.text = document.createElement('span');
    this.note = document.createElement('span');
    this.note.className = 'visually-hidden';
    status.append(this.text, this.note);
    this.flashed = document.createElement('div');
    this.flashed.className = 'status-flash';
    this.flashed.setAttribute('role', 'status');
    this.flashed.hidden = true;
    this.bridge = document.createElement('div');
    this.bridge.className = 'status-bridge';
    this.bridge.setAttribute('role', 'status');
    this.bridge.hidden = true;
    this.element.append(status, this.flashed, this.bridge, vcb.element);
  }

  /** Shows `message` beside the instruction text for a few seconds, and announces it. */
  flash(message: string, ms = FLASH_MS): void {
    window.clearTimeout(this.flashTimer);
    this.flashed.hidden = false;
    this.flashed.textContent = '';
    // Set a moment later so the same message is announced again when it repeats.
    this.flashTimer = window.setTimeout(() => {
      this.flashed.textContent = message;
      this.flashed.title = message; // the whole text, when the bar is too narrow for it
      this.flashTimer = window.setTimeout(() => {
        this.flashed.hidden = true;
        this.flashed.textContent = '';
      }, ms);
    }, 50);
  }

  setText(text: string): void {
    this.text.textContent = text;
    this.note.textContent = '';
    window.clearTimeout(this.noteTimer);
  }

  /** Says `message` to assistive technology, again if it is the same as last time. */
  announce(message: string): void {
    this.note.textContent = '';
    window.clearTimeout(this.noteTimer);
    this.noteTimer = window.setTimeout(() => (this.note.textContent = message), 50);
  }

  /** The Claude Code connection's state, or null to hide it (the switch is off). */
  setBridge(text: string | null): void {
    this.bridge.hidden = text === null;
    this.bridge.textContent = text ?? '';
    this.bridge.title = text ?? '';
  }
}
