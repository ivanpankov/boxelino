import { type MenuItem, itemElement } from './MenuBar';
import { onRovingKeys, rovingAction } from './rovingFocus';

/** Space kept between the menu and the edge of the view, and between it and the finger, in px. */
const MARGIN = 8;
/** Clear of the finger that opened it, which covers about this much around the point, in px. */
const FINGER = 16;

/**
 * A menu that opens at a point of the view, for a long-press. It draws the items the way the menu
 * bar's dropdown does (the same item buttons and styles, the same arrow-key movement) and holds no
 * logic: it calls `run` and closes. Focus moves into it on opening; Esc, a press anywhere else, or
 * the focus leaving closes it, and Esc gives the focus back to what had it. The browser's own
 * context menu is never asked for: only the app's long-press opens this.
 */
export class ContextMenu {
  readonly element: HTMLElement;
  private opener: HTMLElement | null = null;

  /** `mount` is the positioned view the points are in, which clips: the menu stays inside it. */
  constructor(private readonly mount: HTMLElement) {
    this.element = document.createElement('div');
    this.element.className = 'menu-dropdown context-menu';
    this.element.setAttribute('role', 'menu');
    this.element.hidden = true;
    mount.appendChild(this.element);

    onRovingKeys(this.element, (key, target) => this.key(key, target));
    // Esc closes it and does nothing else: it must not also deselect. Capturing, to come first.
    const doc = mount.ownerDocument;
    doc.addEventListener(
      'keydown',
      (e) => {
        if (!this.isOpen) return;
        if (e.key === 'Tab') this.close(false); // Tab leaves a menu, to whatever comes next
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        this.close(true);
      },
      { capture: true },
    );
    // A press anywhere else closes it and does nothing more, as with the menu bar.
    let swallowClick = false;
    doc.addEventListener(
      'pointerdown',
      (e) => {
        swallowClick = false;
        if (!this.isOpen || this.element.contains(e.target as Node)) return;
        this.close(false);
        e.preventDefault();
        e.stopPropagation();
        swallowClick = true;
      },
      { capture: true },
    );
    doc.addEventListener(
      'click',
      (e) => {
        if (!swallowClick) return;
        swallowClick = false;
        e.preventDefault();
        e.stopPropagation();
      },
      { capture: true },
    );
    this.element.addEventListener('focusout', (e) => {
      const to = e.relatedTarget;
      if (this.isOpen && to instanceof Node && !this.element.contains(to)) this.close(false);
    });
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  /** Opens the menu with its corner near (x, y) in the view, and focuses its first item that can be used. */
  open(x: number, y: number, label: string, items: readonly MenuItem[]): void {
    this.close(false);
    const active = this.element.ownerDocument.activeElement;
    this.opener = active instanceof HTMLElement && active !== this.element.ownerDocument.body ? active : null;
    this.element.setAttribute('aria-label', label);
    this.element.replaceChildren(...items.map((item) => this.button(item)));
    this.element.hidden = false;
    this.place(x, y);
    this.usable()[0]?.focus();
  }

  /** Closes it. `restoreFocus` gives the focus back to what had it, which Esc does. */
  close(restoreFocus: boolean): void {
    if (!this.isOpen) return;
    const hadFocus = this.element.contains(this.element.ownerDocument.activeElement);
    this.element.hidden = true;
    this.element.replaceChildren();
    const opener = this.opener;
    this.opener = null;
    if (hadFocus && !restoreFocus) (this.element.ownerDocument.activeElement as HTMLElement | null)?.blur();
    if (restoreFocus && opener?.isConnected) opener.focus();
  }

  private button(item: MenuItem): HTMLButtonElement {
    const shortcut = typeof item.shortcut === 'function' ? item.shortcut() : item.shortcut;
    const button = itemElement(item.label, 'menuitem', shortcut ?? '');
    button.disabled = item.enabled ? !item.enabled() : false;
    button.addEventListener('click', () => {
      this.close(false); // first, so that a dialog the item opens keeps the focus it takes
      item.run();
    });
    return button;
  }

  private usable(): HTMLButtonElement[] {
    return [...this.element.querySelectorAll<HTMLButtonElement>('.menu-item:not(:disabled)')];
  }

  private key(key: string, target: HTMLElement): boolean {
    const items = this.usable();
    const ids = items.map((_, i) => ({ id: String(i) }));
    const action = rovingAction('menu', ids, String(items.indexOf(target as HTMLButtonElement)), key);
    if (action?.type === 'focus') items[Number(action.id)]!.focus();
    return action !== null;
  }

  /** Below and to the right of the point, as a finger on it hides what lies there; moved in when it would leave the view. */
  private place(x: number, y: number): void {
    const { clientWidth: w, clientHeight: h } = this.mount;
    const mw = this.element.offsetWidth;
    const mh = this.element.offsetHeight;
    const left = Math.max(MARGIN, Math.min(x + FINGER, w - mw - MARGIN));
    // Above the point instead when there is no room below it.
    const below = y + FINGER;
    const top = below + mh + MARGIN <= h ? below : Math.max(MARGIN, y - FINGER - mh);
    this.element.style.left = `${left}px`;
    this.element.style.top = `${top}px`;
  }
}
