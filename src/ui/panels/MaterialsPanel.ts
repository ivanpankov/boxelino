import type { Texture } from '../../core/Material';
import { TEXTURES, TEXTURE_GROUPS, type TextureGroup, type TextureInfo } from '../../textures/catalogue';
import { releaseFocus } from '../focus';
import { ColourPick, type PickAction, type PickEvent } from './colourPick';
import { onRovingKeys, rovingAction, tabStop } from '../rovingFocus';
import { paintSwatchFill, thumbnailUrl } from '../textureThumbnails';
import { Panel } from './Panel';
import {
  MY_TEXTURES,
  type MaterialInfo,
  type SavedTextureInfo,
  colourFieldLabel,
  libraryView,
  materialProperties,
  materialTabStop,
  savedSwatchId,
} from './viewModels';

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
  /**
   * Shows a colour being tried on a material (null: its own again) on the model, without changing the
   * model: no undo step, nothing saved. Keeping a colour is `update`.
   */
  previewColor(id: string, color: string | null): void;
  /** Makes current the model's material for a library texture, adding one (one undo step) when there is none. */
  chooseTexture(pattern: string): void;
  /**
   * Asks for an image file and adds it as a texture material, current, as one undo step. Resolves to the
   * new material's id, or null when cancelled or the file was refused (a message says why).
   */
  importImage(): Promise<string | null>;
  /** The textures in My Textures, oldest first, each marked when it looks like the current material. */
  savedTextures(): SavedTextureInfo[];
  /** Reads My Textures again from storage, so one saved in another tab shows. The panel draws again when the list changed. */
  loadSavedTextures(): Promise<void>;
  /** Makes current the model's material that looks like a saved texture, adding a copy (one undo step) when there is none. */
  chooseSaved(id: string): void;
  /**
   * Saves a copy of the model's material to My Textures as it is now, asking what to do when the name is
   * taken; says what happened, and does not change the model. Resolves when it is done.
   */
  saveMaterial(id: string): Promise<void>;
  /** Asks which saved textures to remove and removes them after a confirmation, as `removeSavedTextures` does. */
  removeSaved(): Promise<void>;
  /** Formats a length (mm) in the display unit, and reads one typed in it (null for text that is not a length). */
  format(mm: number): string;
  parse(text: string): number | null;
}

export interface MaterialPatch {
  name?: string;
  color?: string;
  opacity?: number;
  /** The whole texture with its new size or turn; the pattern is never changed from here. */
  texture?: Texture;
}

/**
 * Materials: a grid of swatches with the current one marked. Click picks the material to paint with.
 * Under the grid, the Properties disclosure shows and hides the current material's name, colour and
 * opacity (a double-click on a swatch picks it and opens them); while open they follow the current
 * material. New, duplicate and delete are undoable. "In model" shows only the materials in use. By
 * keyboard the list is one Tab stop: the arrows move, Enter or Space choose, and on the current
 * material open its properties. Last, the texture library: a disclosure with a group selector and a
 * grid of thumbnails, which works the same way; choosing one makes the model's material for it
 * current. A textured material's properties add its size and turn.
 */
/** A swatch's tooltip: the name, the texture and an opacity below full. */
function swatchTitle(m: MaterialInfo): string {
  return `${m.name}${m.texture ? `, ${m.texture.name}` : ''}${m.opacity < 1 ? ` (${Math.round(m.opacity * 100)}% opaque)` : ''}`;
}

/** The properties' element, which the Properties button controls. There is one Materials panel. */
const EDITOR_ID = 'material-properties';

export class MaterialsPanel extends Panel {
  private inModelOnly = false;
  /** Whether the Properties disclosure is open; it shows the current material. */
  private propertiesOpen = false;
  /** The swatch the keyboard is on, or was last on. */
  private focused: string | null = null;
  private libraryOpen = false;
  private libraryGroup: TextureGroup | typeof MY_TEXTURES | 'All' = 'All';
  /** The texture the keyboard is on, or was last on. */
  private focusedTexture: string | null = null;
  /** Why the last size edit was refused, shown until the next edit. */
  private sizeError = '';
  /** An image is being imported: the button waits for the file dialog and the reading. */
  private importing = false;
  /** A material is being saved to My Textures: the button waits (a question may be open meanwhile). */
  private saving = false;
  /** My Textures is being read again from storage, since the library was opened. */
  private loadingSaved = false;
  /** The panel was asked to draw while a button was held down, and waits for the release. */
  private waitingForRelease = false;
  /** The materials as the swatches show them now, by id: what a preview paints a swatch from. */
  private infos = new Map<string, MaterialInfo>();
  /** The colour field of the open properties, and the pick it is in. */
  private picking: { id: string; pick: ColourPick; field: HTMLInputElement } | null = null;
  /** The colour waiting for the next frame to be shown on the model. */
  private waitingColour: { id: string; color: string } | null = null;
  private colourFrame = 0;

  constructor(private readonly host: MaterialsHost) {
    super('Materials');
    // On the body, which stays while the list is rebuilt.
    onRovingKeys(this.body, (key, target) => this.move(key, target));
    this.refresh();
  }

  /**
   * A field's edit is made when the click on a button takes the focus from it, and the app draws the
   * panels again a frame later. A person holds the button down for longer than that, so the button
   * would be replaced under the pointer and the click lost (Save to My Textures after typing a size).
   * So while a button is held (`:active`, by mouse, finger, pen or Space) the panel waits, frame by
   * frame, and draws once it is let go: the click has been handled by then.
   */
  private drawWhenReleased(): void {
    if (this.waitingForRelease) return;
    this.waitingForRelease = true;
    const wait = () => {
      if (this.body.querySelector('button:active')) {
        requestAnimationFrame(wait);
        return;
      }
      this.waitingForRelease = false;
      this.refresh();
    };
    requestAnimationFrame(wait);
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
    if (this.body.querySelector('button:active')) {
      this.drawWhenReleased();
      return;
    }
    // Do not rebuild while a field is being edited: it would drop the focus and the half-typed text.
    const active = document.activeElement;
    if (active instanceof HTMLInputElement && active.type !== 'checkbox' && this.body.contains(active)) {
      // Not rebuilt, but what a change of the model shows (a new colour, a new name) must not wait for the blur.
      this.updateInPlace();
      return;
    }
    this.redraw(() => this.build());
  }

  /**
   * Brings the swatches and the colour field up to date without replacing anything, so a field that has
   * the focus (or an open colour picker) keeps it. A colour being tried stays as it is shown.
   */
  private updateInPlace(): void {
    const materials = this.host.materials(this.inModelOnly);
    this.infos = new Map(materials.map((m) => [m.id, m]));
    for (const swatch of this.body.querySelectorAll<HTMLElement>('.swatches:not(.texture-grid) > .swatch')) {
      const info = this.infos.get(swatch.dataset.id ?? '');
      if (!info) continue;
      swatch.title = swatchTitle(info);
      swatch.setAttribute('aria-label', info.name);
      this.paintSwatch(info.id);
    }
    const picking = this.picking;
    const info = picking ? this.infos.get(picking.id) : undefined;
    if (picking && info) {
      picking.pick.own = info.color;
      if (picking.pick.previewing === null && picking.field.value !== info.color) picking.field.value = info.color;
    }
  }

  /** Paints a swatch of a material: in `color` when one is being tried on it, else the colour it has. */
  private paintSwatch(id: string, color?: string): void {
    const info = this.infos.get(id);
    const fill = [...this.body.querySelectorAll<HTMLElement>('.swatches:not(.texture-grid) > .swatch')]
      .find((swatch) => swatch.dataset.id === id)
      ?.querySelector<HTMLElement>('.swatch-fill');
    const trying = this.picking?.id === id ? this.picking.pick.previewing : null;
    if (info && fill) paintSwatchFill(fill, { ...info, color: color ?? trying ?? info.color }, () => this.refresh());
  }

  /** Acts on what a colour field reported: shows a colour, shows the own one again, or keeps one. */
  private pickEvent(event: PickEvent, value = ''): void {
    const picking = this.picking;
    if (!picking) return;
    for (const action of picking.pick.report(event, value)) this.act(picking.id, action);
  }

  private act(id: string, action: PickAction): void {
    if (action.do === 'preview') {
      this.waitingColour = { id, color: action.color };
      this.paintSwatch(id, action.color);
      this.colourFrame ||= requestAnimationFrame(() => this.showWaitingColour());
    } else if (action.do === 'end') {
      cancelAnimationFrame(this.colourFrame);
      this.colourFrame = 0;
      this.waitingColour = null;
      this.host.previewColor(id, null);
      this.paintSwatch(id);
    } else {
      const info = this.infos.get(id);
      if (info) this.infos.set(id, { ...info, color: action.color });
      if (this.picking?.id === id) this.picking.pick.own = action.color;
      this.host.update(id, { color: action.color });
      this.paintSwatch(id);
    }
  }

  private showWaitingColour(): void {
    this.colourFrame = 0;
    const waiting = this.waitingColour;
    this.waitingColour = null;
    if (waiting) this.host.previewColor(waiting.id, waiting.color);
  }

  private build(): void {
    this.pickEvent('gone'); // the colour field is replaced: a colour being tried goes with it
    this.picking = null;
    this.body.replaceChildren();
    const materials = this.host.materials(this.inModelOnly);
    this.infos = new Map(materials.map((m) => [m.id, m]));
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

    // The properties sit right under the swatches they edit; the library, which is long, goes last.
    const properties = materialProperties(materials, this.propertiesOpen);
    const section = document.createElement('div');
    section.className = 'panel-section';
    section.appendChild(this.propertiesToggle(properties.available, properties.shown !== null));
    if (properties.shown) section.appendChild(this.editor(properties.shown));
    this.body.appendChild(section);
    this.body.appendChild(this.library(current));
  }

  /** Shows and hides the current material's properties; unavailable while no material is current. */
  private propertiesToggle(available: boolean, shown: boolean): HTMLElement {
    const toggle = this.button(
      'Properties',
      shown ? "Hide the material's properties" : "Show the material's properties",
      () => {
        this.propertiesOpen = !this.propertiesOpen;
        this.refresh();
      },
      undefined,
      'Properties', // the name holds the words on the button
    );
    toggle.classList.add('panel-disclosure');
    toggle.dataset.focusKey = 'material properties';
    toggle.disabled = !available;
    toggle.setAttribute('aria-expanded', String(shown));
    if (shown) toggle.setAttribute('aria-controls', EDITOR_ID);
    return toggle;
  }

  private openProperties(): void {
    this.propertiesOpen = true;
    this.refresh();
  }

  /** The texture library: a disclosure, and when open a group selector and the thumbnails of the group. */
  private library(current: MaterialInfo | undefined): HTMLElement {
    const section = document.createElement('div');
    section.className = 'panel-section';
    const toggle = this.button(
      'Textures',
      this.libraryOpen ? 'Hide the texture library' : 'Show the texture library',
      () => {
        this.libraryOpen = !this.libraryOpen;
        if (this.libraryOpen) this.loadSaved();
        this.refresh();
      },
      undefined,
      'Textures', // the name holds the words on the button
    );
    toggle.setAttribute('aria-expanded', String(this.libraryOpen));
    toggle.classList.add('panel-disclosure');
    toggle.dataset.focusKey = 'texture library';
    section.appendChild(toggle);
    if (!this.libraryOpen) return section;

    section.appendChild(this.importButton());

    const groupField = document.createElement('label');
    groupField.className = 'panel-field';
    const label = document.createElement('span');
    label.textContent = 'Group';
    const select = document.createElement('select');
    select.dataset.focusKey = 'texture group';
    for (const name of ['All', MY_TEXTURES, ...TEXTURE_GROUPS]) {
      const option = document.createElement('option');
      option.value = option.textContent = name;
      option.selected = name === this.libraryGroup;
      select.appendChild(option);
    }
    select.addEventListener('change', () => {
      this.libraryGroup = select.value as TextureGroup | typeof MY_TEXTURES | 'All';
      this.refresh();
    });
    groupField.append(label, select);
    section.appendChild(groupField);

    const saved = this.host.savedTextures();
    const view = libraryView(this.libraryGroup, saved.length);
    if (view.canRemove) section.appendChild(this.removeButton());
    if (view.empty) {
      const hint = document.createElement('p');
      hint.className = 'panel-empty';
      hint.textContent = this.loadingSaved
        ? 'Reading My Textures…'
        : "Nothing saved yet. Save to My Textures, in a textured material's properties, keeps one here.";
      section.appendChild(hint);
      return section;
    }

    // My Textures come first, then the library's own; one grid, so the arrow keys cross from one to the other.
    const shown = view.showLibrary
      ? TEXTURES.filter((t) => this.libraryGroup === 'All' || t.group === this.libraryGroup)
      : [];
    const shownSaved = view.showSaved ? saved : [];
    // A saved texture that looks like the current material is the one marked, rather than its pattern.
    const savedCurrent = shownSaved.find((t) => t.current);
    const selected = savedCurrent ? savedSwatchId(savedCurrent.id) : current?.texture?.pattern;
    const grid = document.createElement('div');
    grid.className = 'swatches texture-grid';
    grid.setAttribute('role', 'listbox');
    grid.setAttribute('aria-label', 'Library textures');
    const stop = tabStop(
      [...shownSaved.map((t) => savedSwatchId(t.id)), ...shown.map((t) => t.id)],
      this.focusedTexture,
      undefined,
      selected,
    );
    for (const texture of shownSaved) {
      const id = savedSwatchId(texture.id);
      grid.appendChild(this.savedSwatch(texture, id === stop, id === selected));
    }
    for (const texture of shown)
      grid.appendChild(this.textureSwatch(texture, texture.id === stop, texture.id === selected));
    section.appendChild(grid);
    return section;
  }

  /** Reads My Textures again, so one saved in another tab shows; the panel draws again when it is read. */
  private loadSaved(): void {
    this.loadingSaved = true;
    void this.host.loadSavedTextures().finally(() => {
      this.loadingSaved = false;
      this.refresh();
    });
  }

  /**
   * Remove Textures…: opens the list of saved textures to tick. Afterwards the focus is back on the
   * button when it was reached by keyboard, or on the library's button when the last one is gone.
   */
  private removeButton(): HTMLElement {
    const field = document.createElement('div');
    field.className = 'panel-field';
    const button = this.button(
      'Remove Textures…',
      'Choose saved textures to remove from My Textures',
      () => void this.removeSaved(button),
      undefined,
      'Remove Textures',
    );
    button.dataset.focusKey = 'remove textures';
    button.classList.add('panel-action');
    field.appendChild(button);
    return field;
  }

  private async removeSaved(button: HTMLButtonElement): Promise<void> {
    const byKeyboard = document.activeElement === button;
    await this.host.removeSaved();
    this.redraw(() => this.build());
    if (!byKeyboard) return;
    this.focusKey(this.host.savedTextures().length > 0 ? 'remove textures' : 'texture library');
  }

  /**
   * Import Image…: opens the file dialog for a PNG, JPEG or WebP image and makes a texture material of
   * it. While the dialog and the reading take, the button is disabled and busy; afterwards the new
   * material's properties are open with the focus on the texture width (so its real size can be typed
   * at once), or, when nothing was added, the focus is back on the button.
   */
  private importButton(): HTMLElement {
    const field = document.createElement('div');
    field.className = 'panel-field';
    const button = this.button(
      'Import Image…',
      'Make a texture from a PNG, JPEG or WebP image file',
      () => void this.importImage(button),
      undefined,
      'Import Image',
    );
    button.dataset.focusKey = 'import image';
    button.classList.add('panel-action');
    button.disabled = this.importing;
    button.setAttribute('aria-busy', String(this.importing));
    field.appendChild(button);
    return field;
  }

  private async importImage(button: HTMLButtonElement): Promise<void> {
    if (this.importing) return;
    // Reached by keyboard (a mouse click has already let go of the focus): the focus comes back to it.
    const byKeyboard = document.activeElement === button;
    this.importing = true;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    let id: string | null = null;
    try {
      id = await this.host.importImage();
    } finally {
      this.importing = false;
    }
    if (id) this.propertiesOpen = true;
    this.redraw(() => this.build());
    if (id) this.focusKey('texture width');
    else if (byKeyboard) this.focusKey('import image');
  }

  /** Puts the focus on the control with this `data-focus-key`, if it is there. */
  private focusKey(key: string): void {
    const target = [...this.body.querySelectorAll<HTMLElement>('[data-focus-key]')].find((e) => e.dataset.focusKey === key);
    target?.focus();
  }

  /** One saved texture: its picture tinted by its colour, named for the texture and its group ("cladding, My Textures"). */
  private savedSwatch(texture: SavedTextureInfo, tabStop: boolean, selected: boolean): HTMLElement {
    const id = savedSwatchId(texture.id);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch texture-swatch';
    b.tabIndex = tabStop ? 0 : -1;
    b.dataset.id = id;
    b.dataset.focusKey = `texture ${id}`;
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(selected));
    b.classList.toggle('current', selected);
    const name = `${texture.name}, ${MY_TEXTURES}`;
    b.title = name;
    b.setAttribute('aria-label', name);
    b.addEventListener('focus', () => {
      this.focusedTexture = id;
      for (const other of b.parentElement?.querySelectorAll<HTMLElement>('.swatch') ?? [])
        other.tabIndex = other === b ? 0 : -1;
    });
    const fill = document.createElement('span');
    fill.className = 'swatch-fill texture-thumb';
    fill.setAttribute('aria-hidden', 'true');
    paintSwatchFill(fill, texture, () => this.refresh());
    b.appendChild(fill);
    b.addEventListener('click', () => {
      releaseFocus(b);
      this.host.chooseSaved(texture.id);
    });
    return b;
  }

  /** One texture of the library: its thumbnail, named for the texture and its group ("Oak, Wood"). */
  private textureSwatch(texture: TextureInfo, tabStop: boolean, selected: boolean): HTMLElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch texture-swatch';
    b.tabIndex = tabStop ? 0 : -1;
    b.dataset.id = texture.id;
    b.dataset.focusKey = `texture ${texture.id}`;
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(selected));
    b.classList.toggle('current', selected);
    const name = `${texture.name}, ${texture.group}`;
    b.title = name;
    b.setAttribute('aria-label', name);
    b.addEventListener('focus', () => {
      this.focusedTexture = texture.id;
      for (const other of b.parentElement?.querySelectorAll<HTMLElement>('.swatch') ?? [])
        other.tabIndex = other === b ? 0 : -1;
    });
    const fill = document.createElement('span');
    fill.className = 'swatch-fill texture-thumb';
    fill.setAttribute('aria-hidden', 'true');
    const url = thumbnailUrl(texture.id);
    if (url) fill.style.backgroundImage = `url(${url})`;
    else fill.style.background = texture.color;
    b.appendChild(fill);
    b.addEventListener('click', () => {
      releaseFocus(b);
      this.host.chooseTexture(texture.id);
    });
    return b;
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
    b.title = swatchTitle(m);
    b.setAttribute('aria-label', m.name);
    const fill = document.createElement('span');
    fill.className = 'swatch-fill';
    // A texture the library has, or an image that can be read, shows as its thumbnail, tinted by the
    // colour; any other shows the colour. An image shows its average colour until its thumbnail is made.
    paintSwatchFill(fill, m, () => this.refresh());
    b.appendChild(fill);
    b.addEventListener('click', (event) => {
      releaseFocus(b);
      // A click from the keyboard has no count. On the current material it opens the properties,
      // which the mouse opens with a double-click or the Properties button.
      if (event.detail === 0 && m.current) this.openProperties();
      else this.host.select(m.id);
    });
    b.addEventListener('dblclick', () => {
      this.host.select(m.id);
      this.openProperties();
    });
    return b;
  }

  private editor(m: MaterialInfo): HTMLElement {
    const box = document.createElement('div');
    box.className = 'material-editor';
    box.id = EDITOR_ID;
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
    // `input` comes with each colour tried, and `change` when the picker closes with one kept (see
    // `ColourPick`): the colours tried are only shown, and keeping one is one undo step.
    this.picking = { id: m.id, pick: new ColourPick(m.color), field: color };
    color.addEventListener('input', () => this.pickEvent('input', color.value));
    color.addEventListener('change', () => this.pickEvent('change', color.value));
    color.addEventListener('blur', () => this.pickEvent('blur'));

    const opacity = document.createElement('input');
    opacity.type = 'range';
    opacity.min = '5';
    opacity.max = '100';
    opacity.value = String(Math.round(m.opacity * 100));
    opacity.addEventListener('change', () => this.host.update(m.id, { opacity: Number(opacity.value) / 100 }));

    box.append(row('Name', name), row(colourFieldLabel(m.texture), color), row('Opacity', opacity));
    if (m.texture) box.append(...this.textureFields(m, m.texture, row));
    return box;
  }

  /**
   * The editor's texture rows. A library texture or an image has the size of one repeat (in the display
   * unit) and a quarter turn; a texture this version lacks, or an image that cannot be read, is only
   * named, as it is not drawn.
   */
  private textureFields(
    m: MaterialInfo,
    texture: NonNullable<MaterialInfo['texture']>,
    row: (label: string, input: HTMLElement) => HTMLElement,
  ): HTMLElement[] {
    const note = document.createElement('p');
    note.className = 'panel-empty';
    const source = texture.kind === 'image' ? texture.image : texture.pattern;
    if (!texture.known || !source) {
      note.textContent = `Texture: ${texture.name} (not drawn, the colour shows)`;
      return [note];
    }
    note.textContent = `Texture: ${texture.name}`;
    const edit = (patch: { width?: number; height?: number; turned?: boolean }): string | null => {
      // The material as it is now, not as the panel last drew it: a field being edited keeps the panel
      // from drawing again, so a width typed just before this height would otherwise be undone.
      const now = this.host.materials(false).find((x) => x.id === m.id)?.texture ?? texture;
      const turned = patch.turned ?? now.turned;
      const size = { width: patch.width ?? now.width, height: patch.height ?? now.height };
      const next: Texture =
        now.kind === 'image'
          ? {
              image: source,
              ...size,
              ...(turned && { turned: true as const }),
              ...(now.average !== undefined && { average: now.average }),
            }
          : { pattern: source, ...size, ...(turned && { turned: true as const }) };
      return this.host.update(m.id, { texture: next });
    };
    const size = (label: string, key: 'width' | 'height') => {
      const input = document.createElement('input');
      input.type = 'text';
      input.value = this.host.format(texture[key]);
      input.setAttribute('aria-label', `Texture ${label.toLowerCase()}`);
      input.dataset.focusKey = `texture ${label.toLowerCase()}`;
      input.addEventListener('change', () => {
        const mm = this.host.parse(input.value);
        const refused = mm === null ? 'Type a length, such as 600 mm.' : edit({ [key]: mm });
        if (refused) {
          input.value = this.host.format(texture[key]);
          this.sizeError = refused;
          this.refresh();
        } else this.sizeError = '';
      });
      return row(label, input);
    };
    const turn = document.createElement('input');
    turn.type = 'checkbox';
    turn.checked = texture.turned;
    turn.addEventListener('change', () => {
      this.sizeError = '';
      edit({ turned: turn.checked });
    });
    const turnRow = document.createElement('label');
    turnRow.className = 'panel-check';
    turnRow.append(turn, ' Turn 90°');
    const error = document.createElement('p');
    error.className = 'panel-error';
    error.setAttribute('role', 'alert');
    error.textContent = this.sizeError;
    error.hidden = !this.sizeError;
    const fields = [note, size('Width', 'width'), size('Height', 'height'), turnRow, error];
    if (m.canSave) fields.push(this.saveRow(m.id));
    return fields;
  }

  /**
   * Save to My Textures: keeps a copy of the material as it is now. A size just typed is committed when
   * the click takes the focus from its field, before the click is handled, so it is the size saved. The
   * button waits while the copy is made, which may wait for an answer about a name already taken.
   */
  private saveRow(id: string): HTMLElement {
    const field = document.createElement('div');
    field.className = 'panel-field';
    const button = this.button(
      'Save to My Textures',
      'Keep a copy of this texture in My Textures, to use again in any model',
      () => void this.saveMaterial(button, id),
      undefined,
      'Save to My Textures',
    );
    button.dataset.focusKey = 'save texture';
    button.classList.add('panel-action');
    button.disabled = this.saving;
    button.setAttribute('aria-busy', String(this.saving));
    field.appendChild(button);
    return field;
  }

  private async saveMaterial(button: HTMLButtonElement, id: string): Promise<void> {
    if (this.saving) return;
    // Reached by keyboard (a mouse click has already let go of the focus): the focus comes back to it.
    const byKeyboard = document.activeElement === button;
    this.saving = true;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    try {
      await this.host.saveMaterial(id);
    } finally {
      this.saving = false;
    }
    this.redraw(() => this.build());
    if (byKeyboard) this.focusKey('save texture');
  }
}
