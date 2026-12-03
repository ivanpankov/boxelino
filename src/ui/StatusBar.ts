import type { MeasurementsBox } from './MeasurementsBox';

/**
 * Bottom bar: instruction text on the left, then the Claude Code connection's state while
 * Preferences → Claude Code is on, and the measurements box on the right. The text and the
 * connection's state are announced politely as they change; the measurements box, whose value follows
 * the pointer, is outside those regions.
 */
export class StatusBar {
  readonly element: HTMLElement;
  private readonly text: HTMLElement;
  /** Heard, not seen: what has no visible words, such as a rejected value. */
  private readonly note: HTMLElement;
  private readonly bridge: HTMLElement;
  private noteTimer = 0;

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
    this.bridge = document.createElement('div');
    this.bridge.className = 'status-bridge';
    this.bridge.setAttribute('role', 'status');
    this.bridge.hidden = true;
    this.element.append(status, this.bridge, vcb.element);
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
