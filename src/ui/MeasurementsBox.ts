/** How long a rejected value stays marked, ms. */
const REJECT_MARK_MS = 600;

/**
 * The measurements box (VCB). It only holds text and a label: InputManager sends it
 * keys, and the app applies the value to the active tool when Enter is pressed.
 */
export class MeasurementsBox {
  readonly element: HTMLElement;
  private readonly labelEl: HTMLElement;
  private readonly valueEl: HTMLElement;
  private text = '';
  private live = '';
  private markTimer = 0;

  constructor() {
    this.element = document.createElement('div');
    this.element.className = 'vcb';
    this.labelEl = document.createElement('span');
    this.labelEl.className = 'vcb-label';
    this.valueEl = document.createElement('span');
    this.valueEl.className = 'vcb-value';
    this.element.append(this.labelEl, this.valueEl);
    this.setLabel('');
  }

  get active(): boolean {
    return this.text.length > 0;
  }

  /** The tool's current measurement, shown dimmed until the user types something. */
  setLive(text: string): void {
    this.live = text;
    this.render();
  }

  setLabel(label: string): void {
    this.labelEl.textContent = label || 'Measurements';
    this.element.classList.toggle('idle', label === '');
  }

  append(char: string): void {
    this.text += char;
    this.render();
  }

  backspace(): void {
    this.text = this.text.slice(0, -1);
    this.render();
  }

  clear(): void {
    this.text = '';
    this.render();
  }

  /** Returns the typed text and empties the box. */
  take(): string {
    const t = this.text;
    this.clear();
    return t;
  }

  /**
   * Shows that a value was not accepted: the stylesheet shakes the box, or with reduced motion
   * marks it still, in the danger colour, for as long as the class stays.
   */
  reject(): void {
    this.element.classList.remove('rejected');
    void this.element.offsetWidth; // restart the CSS animation
    this.element.classList.add('rejected');
    clearTimeout(this.markTimer);
    this.markTimer = window.setTimeout(() => this.element.classList.remove('rejected'), REJECT_MARK_MS);
  }

  private render(): void {
    this.valueEl.textContent = this.text || this.live;
    this.element.classList.toggle('typing', this.text.length > 0);
    this.element.classList.toggle('live', this.text.length === 0 && this.live.length > 0);
  }
}
