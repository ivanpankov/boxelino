import { focusedKeyIn, keepingFocus, releaseFocus } from '../focus';

/** A collapsible panel for the right-hand dock. Plain DOM; the content is supplied by subclasses. */
export class Panel {
  readonly element: HTMLElement;
  protected readonly body: HTMLElement;
  private readonly toggle: HTMLButtonElement;

  constructor(readonly title: string) {
    this.element = document.createElement('section');
    this.element.className = 'panel';
    this.toggle = document.createElement('button');
    this.toggle.type = 'button';
    this.toggle.className = 'panel-header';
    this.toggle.setAttribute('aria-expanded', 'true');
    this.toggle.textContent = title;
    this.toggle.id = `panel-${title.toLowerCase().replaceAll(' ', '-')}`;
    this.toggle.setAttribute('aria-label', title); // without the arrow the stylesheet draws before it
    this.element.setAttribute('role', 'region');
    this.element.setAttribute('aria-labelledby', this.toggle.id);
    this.toggle.addEventListener('click', () => {
      releaseFocus(this.toggle);
      this.setCollapsed(!this.collapsed);
    });
    this.body = document.createElement('div');
    this.body.className = 'panel-body';
    this.element.append(this.toggle, this.body);
  }

  get collapsed(): boolean {
    return Boolean(this.body.hidden);
  }

  setCollapsed(collapsed: boolean): void {
    this.body.hidden = collapsed;
    this.toggle.setAttribute('aria-expanded', String(!collapsed));
    this.element.classList.toggle('collapsed', collapsed);
  }

  get visible(): boolean {
    return !this.element.hidden;
  }

  setVisible(visible: boolean): void {
    this.element.hidden = !visible;
  }

  /** Redraws the content from the current model. Subclasses override. */
  refresh(): void {}

  // ----------------------------------------------------------------- helpers

  /** Rebuilds the body's content without losing the keyboard's place in it. */
  protected redraw(build: () => void): void {
    keepingFocus(this.body, build);
  }

  /**
   * `title` is the tooltip and, unless `name` is given, the accessible name. A toggle takes a
   * `name` that stays, such as "Visible": `pressed` says whether it is on.
   */
  protected button(
    label: string | Node,
    title: string,
    onClick: () => void,
    pressed?: boolean,
    name?: string,
  ): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'panel-button';
    b.append(label);
    b.title = title;
    b.setAttribute('aria-label', name ?? title);
    if (pressed !== undefined) {
      b.setAttribute('aria-pressed', String(pressed));
      b.classList.toggle('active', pressed);
    }
    b.addEventListener('click', () => {
      releaseFocus(b); // after a mouse click: keep keyboard shortcuts and the measurements box working
      onClick();
    });
    return b;
  }

  /** Replaces `el` with a text field; Enter (a form submit) keeps the text, leaving the field drops it. */
  protected editText(el: HTMLElement, initial: string, onCommit: (text: string) => void): void {
    const form = document.createElement('form');
    form.className = 'panel-edit';
    const input = document.createElement('input');
    input.type = 'text';
    input.value = initial;
    input.setAttribute('aria-label', 'Name');
    // Reached by keyboard: the redraw after the edit gives the focus back to the button that began it.
    const opener = focusedKeyIn(this.body);
    if (opener !== undefined) input.dataset.focusKey = opener;
    form.appendChild(input);
    const parent = el.parentElement;
    if (!parent) return;
    let done = false;
    const finish = (commit: boolean) => {
      if (done) return;
      done = true;
      if (commit && input.value.trim()) onCommit(input.value.trim());
      this.refresh();
    };
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      finish(true);
    });
    input.addEventListener('blur', () => finish(false));
    parent.replaceChild(form, el);
    input.focus();
    input.select();
  }
}
