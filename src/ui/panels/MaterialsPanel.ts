import type { Texture } from '../../core/Material';
import { releaseFocus } from '../focus';
import { onRovingKeys, rovingAction } from '../rovingFocus';
import { Panel } from './Panel';
import { type MaterialInfo, materialTabStop } from './viewModels';

export interface MaterialsHost {
  /** `inModelOnly`: only materials something uses. */
  materials(inModelOnly: boolean): MaterialInfo[];
  /** Makes a material the one the Paint Bucket paints with. */
  select(id: string): void;
  add(): void;
  duplicate(id: string): void;
  remove(id: string): void;
  /**
   * Edits a material, as one undo step. Returns why the edit was refused (a texture size of zero or
   * less), in which case nothing changed, or null.
   */
  update(id: string, patch: MaterialPatch): string | null;
  /** Makes current the model's material for a library texture, adding one (one undo step) when there is none. */
  chooseTexture(pattern: string): void;
}

export interface MaterialPatch {
  name?: string;
  color?: string;
  opacity?: number;
  /** The whole texture with its new size or turn; the pattern is never changed from here. */
  texture?: Texture;
}

/**
 * Materials: a grid of swatches with the current one marked. Click picks the material to paint with;
 * double-click edits its name, colour and opacity. New, duplicate and delete are undoable. "In model"
 * shows only the materials in use. By keyboard the list is one Tab stop: the arrows move, Enter or
 * Space choose, and on the current material open its editor.
 */
export class MaterialsPanel extends Panel {
  private inModelOnly = false;
  private editing: string | null = null;
  /** The swatch the keyboard is on, or was last on. */
  private focused: string | null = null;

  constructor(private readonly host: MaterialsHost) {
    super('Materials');
    // On the body, which stays while the list is rebuilt.
    onRovingKeys(this.body, (key, target) => this.move(key, target));
    this.refresh();
  }

  private move(key: string, target: HTMLElement): boolean {
    const grid = target.closest<HTMLElement>('.swatches');
    const swatches = grid ? [...grid.querySelectorAll<HTMLElement>('.swatch')] : [];
    const ids = swatches.map((s) => ({ id: s.dataset.id! }));
    const action = target.dataset.id !== undefined ? rovingAction('list', ids, target.dataset.id, key) : null;
    if (action?.type === 'focus') swatches.find((s) => s.dataset.id === action.id)?.focus();
    return action !== null;
  }

  refresh(): void {
    // Do not rebuild while a field is being edited: it would drop the focus and the half-typed text.
    const active = document.activeElement;
    if (active instanceof HTMLInputElement && active.type !== 'checkbox' && this.body.contains(active)) return;
    this.redraw(() => this.build());
  }

  private build(): void {
    this.body.replaceChildren();
    const materials = this.host.materials(this.inModelOnly);
    const current = materials.find((m) => m.current);

    const bar = document.createElement('div');
    bar.className = 'panel-field';
    bar.append(
      this.button('New', 'New material', () => this.host.add()),
      this.button('Copy', 'Duplicate the current material', () => current && this.host.duplicate(current.id)),
      this.button(
        'Delete',
        'Delete the current material (faces that use it go back to the default)',
        () => current && this.host.remove(current.id),
      ),
    );
    for (const b of bar.querySelectorAll('button')) if (b.textContent !== 'New') b.disabled = !current;
    this.body.appendChild(bar);

    const filter = document.createElement('label');
    filter.className = 'panel-check';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = this.inModelOnly;
    check.addEventListener('change', () => {
      releaseFocus(check); // after a mouse click, Space is the Select tool again
      this.inModelOnly = check.checked;
      this.refresh();
    });
    filter.append(check, ' In model');
    this.body.appendChild(filter);

    const grid = document.createElement('div');
    grid.className = 'swatches';
    grid.setAttribute('role', 'listbox');
    grid.setAttribute('aria-label', 'Materials');
    const stop = materialTabStop(materials, this.focused);
    for (const m of materials) grid.appendChild(this.swatch(m, m.id === stop));
    this.body.appendChild(grid);

    const editing = materials.find((m) => m.id === this.editing);
    if (editing) this.body.appendChild(this.editor(editing));
    else this.editing = null;
  }

  private swatch(m: MaterialInfo, tabStop: boolean): HTMLElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.tabIndex = tabStop ? 0 : -1;
    b.dataset.id = m.id;
    b.dataset.focusKey = `material ${m.id}`;
    b.addEventListener('focus', () => {
      this.focused = m.id;
      for (const other of b.parentElement?.querySelectorAll<HTMLElement>('.swatch') ?? [])
        other.tabIndex = other === b ? 0 : -1;
    });
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(m.current));
    b.classList.toggle('current', m.current);
    b.title = `${m.name}${m.opacity < 1 ? ` (${Math.round(m.opacity * 100)}% opaque)` : ''} — double-click to edit`;
    b.setAttribute('aria-label', m.name);
    const fill = document.createElement('span');
    fill.className = 'swatch-fill';
    fill.style.background = m.color;
    fill.style.opacity = String(Math.max(m.opacity, 0.25));
    b.appendChild(fill);
    b.addEventListener('click', (event) => {
      releaseFocus(b);
      // A click from the keyboard has no count. On the current material it opens the editor,
      // which the mouse opens with a double-click.
      if (event.detail === 0 && m.current) {
        this.editing = m.id;
        this.refresh();
      } else this.host.select(m.id);
    });
    b.addEventListener('dblclick', () => {
      this.host.select(m.id);
      this.editing = m.id;
      this.refresh();
    });
    return b;
  }

  private editor(m: MaterialInfo): HTMLElement {
    const box = document.createElement('div');
    box.className = 'material-editor';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', `Edit ${m.name}`);

    const row = (label: string, input: HTMLElement) => {
      const l = document.createElement('label');
      l.className = 'panel-field';
      const text = document.createElement('span');
      text.textContent = label;
      l.append(text, input);
      return l;
    };

    const name = document.createElement('input');
    name.type = 'text';
    name.value = m.name;
    name.addEventListener('change', () => {
      if (name.value.trim()) this.host.update(m.id, { name: name.value.trim() });
      else name.value = m.name;
    });

    const color = document.createElement('input');
    color.type = 'color';
    color.value = m.color;
    // `change` fires when the picker closes, so one edit is one undo step.
    color.addEventListener('change', () => this.host.update(m.id, { color: color.value }));

    const opacity = document.createElement('input');
    opacity.type = 'range';
    opacity.min = '5';
    opacity.max = '100';
    opacity.value = String(Math.round(m.opacity * 100));
    opacity.addEventListener('change', () => this.host.update(m.id, { opacity: Number(opacity.value) / 100 }));

    const done = this.button('Done', 'Close the editor', () => {
      this.editing = null;
      this.refresh();
    });
    box.append(row('Name', name), row('Colour', color), row('Opacity', opacity), done);
    return box;
  }
}
