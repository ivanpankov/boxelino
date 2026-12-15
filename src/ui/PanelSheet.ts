/** What the sheet needs from the app. */
export interface PanelSheetHost {
  /** Makes sure the dock has a panel to show: Entity Info when every panel is hidden. */
  ensurePanel(): void;
}

/**
 * The side dock as a sheet, for a touch screen. CSS does the layout (a coarse primary pointer slides
 * the dock over the view, from the right, or from the bottom when upright): this opens and closes
 * it. A Panels button in the view bar toggles it, the focus moves into it on opening, and Esc closes
 * it and gives the focus back to the button. It is not modal: the view stays usable beside it, and
 * its own Close button, or the Panels button, closes it. Closed, the dock is inert, so that it is out
 * of the tab order and the accessibility tree while it waits off to the side.
 */
export class PanelSheet {
  /** The Panels button, for the view bar. */
  readonly button: HTMLButtonElement;
  private readonly close_: HTMLButtonElement;

  constructor(
    private readonly dock: HTMLElement,
    private readonly host: PanelSheetHost,
    /** Whether the primary pointer is coarse, which is when the dock is a sheet. */
    private readonly coarse: () => boolean,
  ) {
    dock.id = 'dock';
    this.sync();
    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.className = 'bar-button sheet-toggle';
    this.button.textContent = 'Panels';
    this.button.setAttribute('aria-controls', dock.id);
    this.button.setAttribute('aria-expanded', 'false');
    this.button.addEventListener('click', () => (this.isOpen ? this.close(true) : this.open()));

    const bar = document.createElement('div');
    bar.className = 'sheet-bar';
    const title = document.createElement('span');
    title.className = 'sheet-title';
    title.textContent = 'Panels';
    this.close_ = document.createElement('button');
    this.close_.type = 'button';
    this.close_.className = 'bar-button';
    this.close_.textContent = 'Close';
    this.close_.setAttribute('aria-label', 'Close panels');
    this.close_.addEventListener('click', () => this.close(true));
    bar.append(title, this.close_);
    dock.prepend(bar);

    // Esc closes it, from inside it or from its button, and is then not also the cancel of what is
    // being drawn. With the focus elsewhere Esc is the tool's, as the sheet is not modal. Capturing.
    dock.ownerDocument.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape' || !this.isOpen) return;
        const at = dock.ownerDocument.activeElement;
        if (!at || !(dock.contains(at) || at === this.button)) return;
        e.preventDefault();
        e.stopPropagation();
        this.close(true);
      },
      { capture: true },
    );
  }

  /** Call when the pointer changes between coarse and not: the dock is a sheet only for a coarse one. */
  sync(): void {
    this.dock.inert = this.coarse() && !this.isOpen;
  }

  get isOpen(): boolean {
    return this.dock.classList.contains('sheet-open');
  }

  /** Opens the sheet and moves the focus into it. */
  open(): void {
    this.host.ensurePanel();
    this.dock.classList.add('sheet-open');
    this.sync();
    this.button.setAttribute('aria-expanded', 'true');
    this.close_.focus();
  }

  /** Shows what a panel just opened from a menu or a command, where panels are a sheet. */
  reveal(): void {
    if (this.coarse() && !this.isOpen) this.open();
  }

  /** Closes it; `restoreFocus` gives the focus back to the Panels button, if it was inside. */
  close(restoreFocus: boolean): void {
    if (!this.isOpen) return;
    const hadFocus = this.dock.contains(this.dock.ownerDocument.activeElement);
    this.dock.classList.remove('sheet-open');
    this.sync();
    this.button.setAttribute('aria-expanded', 'false');
    if (hadFocus && restoreFocus) this.button.focus();
  }
}
