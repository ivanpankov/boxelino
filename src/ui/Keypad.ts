import { KEYPAD_COLUMNS, KEYPAD_KEYS, type KeypadKey } from '../input/keypadKeys';
import type { VcbKey } from '../input/types';
import { releaseFocus } from './focus';

/** What the keypad needs from the app: the door the keyboard's keys go through. */
export interface KeypadHost {
  key(k: VcbKey): void;
}

/**
 * A compact numeric keypad for the measurements box, so a value can be typed without the system
 * keyboard. A touch or pen tap on the box opens it, as does Enter or Space on the focused box. It is
 * a non-modal popover above the box: Esc or a tap anywhere else closes it. Its keys send `VcbKey`s
 * as the keyboard does, so typing rules stay in one place, and the box is no text field, so nothing
 * takes the system keyboard.
 */
export class Keypad {
  readonly element: HTMLElement;
  private readonly keys: HTMLButtonElement[] = [];
  /** What the last press on the box was: only a finger or a pen opens it. */
  private lastKind = '';

  constructor(
    private readonly anchor: HTMLElement,
    /** Where the popover goes: a positioned parent that does not clip, above the box. */
    mount: HTMLElement,
    private readonly host: KeypadHost,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'keypad';
    this.element.setAttribute('role', 'group');
    this.element.setAttribute('aria-label', 'Number keypad');
    this.element.hidden = true;
    this.element.style.setProperty('--keypad-columns', String(KEYPAD_COLUMNS));
    for (const k of KEYPAD_KEYS) this.addKey(k);
    mount.appendChild(this.element);

    anchor.tabIndex = 0;
    anchor.setAttribute('role', 'button');
    anchor.setAttribute('aria-haspopup', 'true');
    anchor.setAttribute('aria-expanded', 'false');
    anchor.title = 'Tap to open the number keypad';
    anchor.addEventListener('pointerdown', (e) => (this.lastKind = e.pointerType));
    anchor.addEventListener('click', () => {
      // The box is no text field: a press must not leave Enter opening the keypad instead of entering a value.
      releaseFocus(anchor);
      if (this.lastKind === 'touch' || this.lastKind === 'pen') this.toggle(false);
      this.lastKind = '';
    });
    anchor.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      this.toggle(true);
    });
    // Esc closes it, wherever the focus is (a touch opens it with the focus where it was), and is then
    // not also the cancel of the operation under way. Capturing, to come before the shortcuts.
    anchor.ownerDocument.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape' || !this.isOpen) return;
        e.preventDefault();
        e.stopPropagation();
        this.close(false);
      },
      { capture: true },
    );
    // A tap anywhere else closes it. Capturing, so that what is tapped still gets the tap.
    anchor.ownerDocument.addEventListener(
      'pointerdown',
      (e) => {
        const target = e.target as Node | null;
        if (this.isOpen && target && !this.element.contains(target) && !this.anchor.contains(target)) this.close(false);
      },
      { capture: true },
    );
    this.element.addEventListener('focusout', (e) => {
      const to = e.relatedTarget as Node | null;
      if (this.isOpen && to && !this.element.contains(to) && to !== this.anchor) this.close(false);
    });
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  /** Opens it. From the keyboard the focus moves to the first key, so that Tab goes on from there. */
  open(byKeyboard: boolean): void {
    if (this.isOpen) return;
    this.element.hidden = false;
    this.anchor.setAttribute('aria-expanded', 'true');
    if (byKeyboard) this.keys[0]?.focus();
  }

  /** Closes it. With `returnFocus`, or when the focus was inside, the focus goes back to the box. */
  close(returnFocus: boolean): void {
    if (!this.isOpen) return;
    const inside = this.element.contains(this.element.ownerDocument.activeElement);
    this.element.hidden = true;
    this.anchor.setAttribute('aria-expanded', 'false');
    if (returnFocus || inside) this.anchor.focus();
  }

  private toggle(byKeyboard: boolean): void {
    if (this.isOpen) this.close(byKeyboard);
    else this.open(byKeyboard);
  }

  private addKey(k: KeypadKey): void {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'keypad-key';
    b.textContent = k.label;
    b.dataset.key = k.id;
    if (k.name) b.setAttribute('aria-label', k.name);
    if (k.title) b.title = k.title;
    if (k.span) b.style.gridColumn = `span ${k.span}`;
    b.addEventListener('click', () => {
      releaseFocus(b);
      for (const press of k.send) this.host.key(press);
    });
    this.keys.push(b);
    this.element.appendChild(b);
  }
}
