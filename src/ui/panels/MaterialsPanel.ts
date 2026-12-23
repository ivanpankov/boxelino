import type { Texture } from '../../core/Material';
import { MAX_GROUP_LENGTH, normaliseGroup } from '../../core/textureGroups';
import { releaseFocus } from '../focus';
import { ColourPick, type PickAction, type PickEvent } from './colourPick';
import { onRovingKeys, rovingAction, tabStop } from '../rovingFocus';
import { paintSwatchFill } from '../textureThumbnails';
import { Panel } from './Panel';
import {
  ALL_GROUPS,
  type ListedTexture,
  type MaterialInfo,
  colourFieldLabel,
  listedTextureName,
  materialProperties,
  materialTabStop,
  texturesView,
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
  /**
   * Asks for an image file and adds it as a texture material, current, as one undo step. Resolves to the
   * new material's id, or null when cancelled or the file was refused (a message says why).
   */
  importImage(): Promise<string | null>;
  /** The textures of the list, oldest first, each marked when it looks like the current material. */
  textures(): ListedTexture[];
  /** Reads the list again from storage, so a texture added in another tab shows. The panel draws again when the list changed. */
  loadTextures(): Promise<void>;
  /** Makes current the model's material that looks like a texture of the list, adding a copy (one undo step) when there is none. */
  chooseTexture(id: string): void;
  /**
   * Saves a copy of the model's material to Textures as it is now, asking what to do when the name is
   * taken; says what happened, and does not change the model. Resolves when it is done.
   */
  saveMaterial(id: string): Promise<void>;
  /** Asks which textures to remove and removes them after a confirmation, as `removeSavedTextures` does. */
  removeSaved(): Promise<void>;
  /** Import from .boxe…: asks for a file, offers its textures and adds the ticked ones to the list (`importTexturesFromFile`). */
  importFromFile(): Promise<void>;
  /** Get Textures…: shows the public packs, downloads the one chosen and adds the ticked textures (`getPublicTextures`). */
  getTextures(): Promise<void>;
  /** The groups the Group field suggests: the known ones, and those in use by the list and the model's materials. */
  groups(): string[];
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
  /** The new group, or undefined with the key present for none. */
  group?: string | undefined;
}

/**
 * Materials: a grid of swatches with the current one marked. Click picks the material to paint with.
 * Under the grid, the Properties disclosure shows and hides the current material's name, colour and
 * opacity (a double-click on a swatch picks it and opens them); while open they follow the current
 * material. New, duplicate and delete are undoable. "In model" shows only the materials in use. By
 * keyboard the list is one Tab stop: the arrows move, Enter or Space choose, and on the current
 * material open its properties. Last, Textures: a disclosure with its buttons, a group filter and a
 * grid of thumbnails by group, which works the same way; choosing one makes the model's material for
 * it current. A textured material's properties add its group, size and turn.
 */
/** A swatch's tooltip: the name, the texture and an opacity below full. */
function swatchTitle(m: MaterialInfo): string {
  return `${m.name}${m.texture ? `, ${m.texture.name}` : ''}${m.opacity < 1 ? ` (${Math.round(m.opacity * 100)}% opaque)` : ''}`;
}

/** The properties' element, which the Properties button controls. There is one Materials panel. */
const EDITOR_ID = 'material-properties';
/** The suggestions of the Group field. There is one Materials panel. */
const GROUPS_ID = 'material-group-suggestions';

export class MaterialsPanel extends Panel {
  private inModelOnly = false;
  /** Whether the Properties disclosure is open; it shows the current material. */
  private propertiesOpen = false;
  /** The swatch the keyboard is on, or was last on. */
  private focused: string | null = null;
  private libraryOpen = false;
  /** The group the Textures filter is on, or All. */
  private filter: string = ALL_GROUPS;
  /** The texture the keyboard is on, or was last on. */
  private focusedTexture: string | null = null;
  /** Why the last size edit was refused, shown until the next edit. */
  private sizeError = '';
  /** An image is being imported: the button waits for the file dialog and the reading. */
  private importing = false;
  /** A material is being saved to Textures: the button waits (a question may be open meanwhile). */
  private saving = false;
  /** Textures is being read again from storage, since the section was opened. */
  private loadingTextures = false;
  /** A button that opens a dialog is waiting for it to finish (Get Textures…, Import from .boxe…). */
  private busy = false;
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
   * would be replaced under the pointer and the click lost (Save to Textures after typing a size).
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

  /** The frame in which the panel will be drawn again for thumbnails that have been made, or 0. */
  private thumbnailFrame = 0;

  /**
   * What each swatch calls when its picture's thumbnail has been made. It is one function, so that the
   * thumbnails still being made keep one entry for the panel, however often it is drawn meanwhile (a new
   * function for each swatch and each drawing would be called once for each, and each call draws it
   * again, which grows with every picture still to read). The panel is drawn once for a frame's worth.
   */
  private readonly thumbnailReady = (): void => {
    if (this.thumbnailFrame) return;
    this.thumbnailFrame = requestAnimationFrame(() => {
      this.thumbnailFrame = 0;
      this.refresh();
    });
  };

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
    if (info && fill) paintSwatchFill(fill, { ...info, color: color ?? trying ?? info.color }, this.thumbnailReady);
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
    this.body.appendChild(this.library());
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

  /** Textures: a disclosure, and when open its buttons, a group filter and the thumbnails by group. */
  private library(): HTMLElement {
    const section = document.createElement('div');
    section.className = 'panel-section';
    const toggle = this.button(
      'Textures',
      this.libraryOpen ? 'Hide the textures' : 'Show the textures',
      () => {
        this.libraryOpen = !this.libraryOpen;
        if (this.libraryOpen) this.loadTextures();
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

    const listed = this.host.textures();
    const view = texturesView(listed, this.filter);
    section.appendChild(this.textureButtons(view.canRemove));

    if (view.empty) {
      const hint = document.createElement('p');
      hint.className = 'panel-empty';
      hint.textContent = this.loadingTextures
        ? 'Reading Textures…'
        : 'No textures. Get Textures…, Import from .boxe… and Import Image… add some.';
      section.appendChild(hint);
      return section;
    }

    const groupField = document.createElement('label');
    groupField.className = 'panel-field';
    const label = document.createElement('span');
    label.textContent = 'Group';
    const select = document.createElement('select');
    select.dataset.focusKey = 'texture group';
    for (const name of view.filters) {
      const option = document.createElement('option');
      option.value = option.textContent = name;
      option.selected = name === view.filter;
      select.appendChild(option);
    }
    select.addEventListener('change', () => {
      this.filter = select.value;
      this.refresh();
    });
    groupField.append(label, select);
    section.appendChild(groupField);

    // One grid, so the arrow keys cross from one group to the next; a heading marks where a group starts.
    // The thumbnail that looks like the current material is the one marked.
    const selected = view.shown.find((t) => t.current)?.id;
    const grid = document.createElement('div');
    grid.className = 'swatches texture-grid';
    grid.setAttribute('role', 'listbox');
    grid.setAttribute('aria-label', 'Textures');
    const stop = tabStop(
      view.shown.map((t) => t.id),
      this.focusedTexture,
      undefined,
      selected,
    );
    for (const group of view.sections) {
      const heading = document.createElement('div');
      heading.className = 'texture-group-heading';
      heading.setAttribute('aria-hidden', 'true'); // each thumbnail's name has its group
      heading.textContent = group.label;
      grid.appendChild(heading);
      for (const texture of group.textures)
        grid.appendChild(this.textureSwatch(texture, texture.id === stop, texture.id === selected));
    }
    section.appendChild(grid);
    return section;
  }

  /** Reads the list again, so a texture added in another tab shows; the panel draws again when it is read. */
  private loadTextures(): void {
    this.loadingTextures = true;
    void this.host.loadTextures().finally(() => {
      this.loadingTextures = false;
      this.refresh();
    });
  }

  /** The four buttons of the section: Get Textures…, Import from .boxe…, Import Image… and, when there are textures, Remove Textures…. */
  private textureButtons(canRemove: boolean): HTMLElement {
    const field = document.createElement('div');
    field.className = 'panel-field panel-buttons';
    field.setAttribute('role', 'group');
    field.setAttribute('aria-label', 'Add or remove textures');
    field.append(
      this.dialogButton(
        'Get Textures…',
        'Get Textures',
        'Add textures from the public packs on the internet',
        'get textures',
        () => this.host.getTextures(),
      ),
      this.dialogButton(
        'Import from .boxe…',
        'Import from .boxe',
        'Add textures from a Boxelino file on this computer',
        'import boxe',
        () => this.host.importFromFile(),
      ),
      this.importButton(),
    );
    if (canRemove) field.appendChild(this.removeButton());
    return field;
  }

  /**
   * A button that opens a dialog and waits for what it does. Reached by keyboard (a mouse click has
   * already let go of the focus), the focus comes back to it afterwards.
   */
  private dialogButton(
    text: string,
    name: string,
    tip: string,
    key: string,
    run: () => Promise<void>,
  ): HTMLButtonElement {
    const button = this.button(
      text,
      tip,
      () => {
        if (this.busy) return;
        const byKeyboard = document.activeElement === button;
        this.busy = true;
        button.setAttribute('aria-busy', 'true');
        void run()
          .catch(() => {})
          .finally(() => {
            this.busy = false;
            this.redraw(() => this.build());
            if (byKeyboard) this.focusKey(key);
          });
      },
      undefined,
      name,
    );
    button.dataset.focusKey = key;
    button.classList.add('panel-action');
    return button;
  }

  /**
   * Remove Textures…: opens the list of textures to tick. Afterwards the focus is back on the button
   * when it was reached by keyboard, or on the Textures button when the last texture is gone.
   */
  private removeButton(): HTMLButtonElement {
    const button = this.button(
      'Remove Textures…',
      'Choose textures to remove from Textures',
      () => void this.removeSaved(button),
      undefined,
      'Remove Textures',
    );
    button.dataset.focusKey = 'remove textures';
    button.classList.add('panel-action');
    return button;
  }

  private async removeSaved(button: HTMLButtonElement): Promise<void> {
    const byKeyboard = document.activeElement === button;
    await this.host.removeSaved();
    this.redraw(() => this.build());
    if (!byKeyboard) return;
    this.focusKey(this.host.textures().length > 0 ? 'remove textures' : 'texture library');
  }

  /**
   * Import Image…: opens the file dialog for a PNG, JPEG or WebP image and makes a texture material of
   * it, which is also added to Textures. While the dialog and the reading take, the button is disabled
   * and busy; afterwards the new material's properties are open, and the focus is back on the button.
   */
  private importButton(): HTMLButtonElement {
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
    return button;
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
    if (byKeyboard) this.focusKey('import image');
  }

  /** Puts the focus on the control with this `data-focus-key`, if it is there. */
  private focusKey(key: string): void {
    const target = [...this.body.querySelectorAll<HTMLElement>('[data-focus-key]')].find(
      (e) => e.dataset.focusKey === key,
    );
    target?.focus();
  }

  /** One texture of the list: its picture tinted by its colour, named for the texture and its group ("Oak, Wood", "cladding, Other"). */
  private textureSwatch(texture: ListedTexture, tabStop: boolean, selected: boolean): HTMLElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch texture-swatch';
    b.tabIndex = tabStop ? 0 : -1;
    b.dataset.id = texture.id;
    b.dataset.focusKey = `texture ${texture.id}`;
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(selected));
    b.classList.toggle('current', selected);
    const name = listedTextureName(texture);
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
    paintSwatchFill(fill, texture, this.thumbnailReady);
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
    paintSwatchFill(fill, m, this.thumbnailReady);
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
    if (m.texture) box.append(this.groupField(m, row), ...this.textureFields(m, m.texture, row));
    return box;
  }

  /**
   * The Group field of a textured material: a text field that suggests the known groups and those in use.
   * What is typed is tidied (`normaliseGroup`): spaces at the ends and letter case do not make a new
   * group, and an empty field or "Other" means none. A change is one undo step; one that changes
   * nothing makes none.
   */
  private groupField(m: MaterialInfo, row: (label: string, input: HTMLElement) => HTMLElement): HTMLElement {
    const input = document.createElement('input');
    input.type = 'text';
    input.value = m.group ?? '';
    input.maxLength = MAX_GROUP_LENGTH * 2; // typed spaces count here; what is kept is tidied to 40
    input.setAttribute('aria-label', 'Group');
    input.dataset.focusKey = 'material group';
    const suggestions = document.createElement('datalist');
    suggestions.id = GROUPS_ID;
    for (const group of this.host.groups()) {
      const option = document.createElement('option');
      option.value = group;
      suggestions.appendChild(option);
    }
    input.setAttribute('list', GROUPS_ID);
    input.addEventListener('change', () => {
      const group = normaliseGroup(input.value, this.host.groups());
      input.value = group ?? '';
      if (group !== m.ownGroup) this.host.update(m.id, { group });
    });
    const field = row('Group', input);
    field.appendChild(suggestions);
    return field;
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
   * Save to Textures: keeps a copy of the material as it is now. A size just typed is committed when
   * the click takes the focus from its field, before the click is handled, so it is the size saved. The
   * button waits while the copy is made, which may wait for an answer about a name already taken.
   */
  private saveRow(id: string): HTMLElement {
    const field = document.createElement('div');
    field.className = 'panel-field';
    const button = this.button(
      'Save to Textures',
      'Keep a copy of this texture in Textures, to use again in any model',
      () => void this.saveMaterial(button, id),
      undefined,
      'Save to Textures',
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
