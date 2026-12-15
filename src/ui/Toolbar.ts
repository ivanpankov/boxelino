import { type ToolbarLayout, visibleSeparators } from '../app/ToolbarLayout';
import type { CommandId } from '../input/Keymap';
import type { Tool } from '../tools/Tool';
import { releaseFocus } from './focus';
import { svgIcon } from './icons';

/** Left tool palette: one button per tool, plus one-shot action buttons. */
export class Toolbar {
  readonly element: HTMLElement;
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private readonly labels = new Map<HTMLButtonElement, { label: string; command: CommandId }>();
  private readonly separators: HTMLElement[] = [];

  /**
   * Tools are shown in groups, with a separator between groups; `layout` says which buttons are
   * shown. Tooltips show each one's current key. A right click asks to customize the palette.
   */
  constructor(
    private readonly groups: Tool[][],
    private readonly layout: ToolbarLayout,
    private readonly onSelect: (id: string) => void,
    private readonly onCustomize: () => void,
    private readonly keyOf: (command: CommandId) => string | undefined = () => undefined,
  ) {
    this.element = document.createElement('nav');
    this.element.className = 'toolbar';
    this.element.setAttribute('role', 'toolbar');
    this.element.setAttribute('aria-orientation', 'vertical');
    this.element.setAttribute('aria-label', 'Tools');

    for (const [i, group] of groups.entries()) {
      if (i > 0) {
        const separator = this.separator();
        this.separators.push(separator);
        this.element.appendChild(separator);
      }
      for (const tool of group) {
        const b = this.makeButton(tool.label, `tool:${tool.id}`, tool.icon, () => this.onSelect(tool.id));
        this.buttons.set(tool.id, b);
        this.element.appendChild(b);
      }
    }

    this.element.addEventListener('contextmenu', (e) => {
      e.preventDefault(); // no browser menu; the secondary button sends no click, so no tool starts
      this.onCustomize();
    });
    layout.onChange(() => this.applyLayout());
    this.applyLayout();
  }

  /** Which way the tools run: down a column beside the view, or along a row under it on a touch screen. */
  setOrientation(orientation: 'vertical' | 'horizontal'): void {
    this.element.setAttribute('aria-orientation', orientation);
  }

  /** Hides and shows in place, so that the highlight and the tooltips stay. */
  private applyLayout(): void {
    for (const [id, b] of this.buttons) b.hidden = !this.layout.isShown(id);
    const shown = this.groups.map((group) => group.some((tool) => this.layout.isShown(tool.id)));
    for (const [i, visible] of visibleSeparators(shown).entries()) this.separators[i]!.hidden = !visible;
  }

  /** Updates the tooltips after a key was remapped. */
  refreshKeys(): void {
    for (const [b, { label, command }] of this.labels) {
      const key = this.keyOf(command);
      b.title = key ? `${label} (${key})` : label;
    }
  }

  private separator(): HTMLElement {
    const sep = document.createElement('div');
    sep.className = 'toolbar-sep';
    return sep;
  }

  setActive(id: string | null): void {
    for (const [key, b] of this.buttons) {
      const on = key === id;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
  }

  private makeButton(label: string, command: CommandId, icon: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tool-button';
    const key = this.keyOf(command);
    b.title = key ? `${label} (${key})` : label;
    this.labels.set(b, { label, command });
    b.setAttribute('aria-label', label);
    b.appendChild(svgIcon(icon));
    b.addEventListener('click', () => {
      releaseFocus(b); // after a mouse click: keep keyboard shortcuts and the measurements box working
      onClick();
    });
    return b;
  }
}
