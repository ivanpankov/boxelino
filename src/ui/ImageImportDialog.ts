import { type ImportOptions, type ImportPrompt, type TextureSize, linkedSize } from '../app/imageImport';
import { materialEditError } from '../core/ops/textureMaterial';
import type { DecodedImage } from '../render/imageCodec';
import { MIN_SEAMLESS_SIDE } from '../textures/seamless';
import { labelDialog } from './Dialog';

/** The seam widths the slider offers (% of the image), and the one it starts at. */
export const SEAM_PERCENT = { min: 5, max: 25, start: 12 } as const;
/** The side of the square the 3 × 3 preview fits in (CSS px at UI scale 100 %). */
const PREVIEW_SIDE = 240;
/** Backing pixels per CSS pixel of the preview, so that it stays sharp on dense screens. */
const PREVIEW_DENSITY = 2;

/**
 * How the 3 × 3 preview of a tile is laid out: the size of one repeat in backing pixels (the longer
 * side of the tile fills a third of the square) and the preview's CSS size.
 */
export function previewGrid(
  width: number,
  height: number,
  side = PREVIEW_SIDE,
  density = PREVIEW_DENSITY,
): { cellWidth: number; cellHeight: number; cssWidth: number; cssHeight: number } {
  const scale = side / (3 * Math.max(width, height));
  const cellWidth = Math.max(1, Math.round(width * scale * density));
  const cellHeight = Math.max(1, Math.round(height * scale * density));
  return { cellWidth, cellHeight, cssWidth: (3 * cellWidth) / density, cssHeight: (3 * cellHeight) / density };
}

/** Lets the page paint once, so that a busy message shows before work that blocks it. */
const afterPaint = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

/** An element with a class and some text. */
function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** A checkbox with its label beside it. */
function checkbox(label: string, checked: boolean): { row: HTMLLabelElement; input: HTMLInputElement } {
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = checked;
  const row = element('label');
  row.append(input, ` ${label}`);
  return { row, input };
}

/** A labelled text field. */
function field(label: string, input: HTMLInputElement): HTMLLabelElement {
  const row = element('label', 'panel-field import-field');
  row.append(element('span', '', label), input);
  return row;
}

/** The size of one repeat as the Width and Height fields hold it: what is typed, linked by the tile's proportion. */
export interface SizeState {
  /** The size now, in mm. */
  size: TextureSize;
  /** The tile's height over its width. */
  aspect: number;
}

/**
 * What the size is after one field was typed, or `null` for text that is not a length. The other side
 * follows in the tile's proportion. Zero or below is kept (the dialog says why it is refused on Import).
 */
export function afterTyping(
  state: SizeState,
  edited: 'width' | 'height',
  text: string,
  parse: (text: string) => number | null,
): SizeState | null {
  const value = parse(text);
  if (value === null || !Number.isFinite(value)) return null;
  return { ...state, size: linkedSize(edited, value, state.aspect) };
}

/**
 * What the size is after the tile's proportion changed (Make seamless was turned on or off): the width
 * stays and the height follows.
 */
export function afterTileChange(state: SizeState, tile: { width: number; height: number }): SizeState {
  const aspect = tile.height / tile.width;
  return { aspect, size: linkedSize('width', state.size.width, aspect) };
}

/**
 * The Import Image dialog: the file's name, a preview of the texture repeated three by three, the group
 * the texture is filed under, the size of one repeat (Width and Height, linked by the tile's proportion)
 * and whether to make it seamless (with Even out lighting and a Seam width). The preview follows every
 * change; the slider is applied when it is let go or stepped, not while it is dragged. Resolves to the
 * options chosen by Import (or Enter), or null for Cancel, Esc or a click outside. A size of zero or
 * less is refused where it is typed, and the dialog stays open.
 */
export function importImageDialog(
  prompt: ImportPrompt,
  parent: HTMLElement = document.body,
): Promise<ImportOptions | null> {
  return new Promise((resolve) => {
    const dialog = element('dialog', 'dialog import-dialog');
    const form = element('form');
    form.method = 'dialog';

    const title = element('p', 'panel-title', 'Import Image');
    labelDialog(dialog, title);
    const file = element('p', 'dialog-note import-file', prompt.fileName);

    const preview = element('canvas', 'import-preview');
    preview.setAttribute('role', 'img');
    const busy = element('p', 'visually-hidden');
    busy.setAttribute('role', 'status');
    busy.setAttribute('aria-live', 'polite');

    // The group and the size of one repeat.
    const group = document.createElement('input');
    group.type = 'text';
    group.setAttribute('autocomplete', 'off');
    const suggestions = element('datalist');
    suggestions.id = `import-groups-${Math.random().toString(36).slice(2, 8)}`;
    for (const name of prompt.groups) {
      const option = document.createElement('option');
      option.value = name;
      suggestions.appendChild(option);
    }
    group.setAttribute('list', suggestions.id);
    const groupRow = field('Group', group);
    groupRow.appendChild(suggestions);

    const first = prompt.preview({ seamless: null });
    let sizing: SizeState = { size: { ...prompt.startSize }, aspect: first.height / first.width };
    const width = document.createElement('input');
    const height = document.createElement('input');
    width.type = height.type = 'text';
    const sizeError = element('p', 'panel-error');
    sizeError.setAttribute('role', 'alert');
    sizeError.hidden = true;
    const showSize = () => {
      width.value = prompt.format(sizing.size.width);
      height.value = prompt.format(sizing.size.height);
    };
    const typed = (edited: 'width' | 'height', input: HTMLInputElement) => {
      const next = afterTyping(sizing, edited, input.value, prompt.parse);
      if (next === null) {
        sizeError.textContent = 'Type a length, such as 600 mm.';
        sizeError.hidden = false;
        input.setAttribute('aria-invalid', 'true');
      } else {
        sizing = next;
        sizeError.hidden = true;
        width.removeAttribute('aria-invalid');
        height.removeAttribute('aria-invalid');
      }
      showSize();
    };
    width.addEventListener('change', () => typed('width', width));
    height.addEventListener('change', () => typed('height', height));
    showSize();
    const sizeRow = element('div', 'import-size');
    sizeRow.append(field('Width', width), field('Height', height));

    const seamless = checkbox('Make seamless', false);
    seamless.input.disabled = !prompt.canSeamless;
    const settings = element('fieldset', 'dialog-group import-settings');
    settings.append(element('legend', '', 'Seamless settings'));
    settings.disabled = true;
    const lighting = checkbox('Even out lighting', true);

    const seamRow = element('div', 'import-seam');
    const seamLabel = element('label', '', 'Seam width');
    const seam = document.createElement('input');
    seam.type = 'range';
    seam.id = `import-seam-${Math.random().toString(36).slice(2, 8)}`;
    seamLabel.htmlFor = seam.id;
    seam.min = String(SEAM_PERCENT.min);
    seam.max = String(SEAM_PERCENT.max);
    seam.step = '1';
    seam.value = String(SEAM_PERCENT.start);
    const seamValue = element('output');
    seamValue.htmlFor = seam.id;
    const showSeam = () => {
      seamValue.textContent = `${seam.value} %`;
      seam.setAttribute('aria-valuetext', `${seam.value} percent`);
    };
    showSeam();
    seamRow.append(seamLabel, seam, seamValue);
    settings.append(lighting.row, seamRow);

    const reason = element('p', 'dialog-note');
    if (!prompt.canSeamless) {
      reason.id = `${seam.id}-reason`;
      reason.textContent = `Too small to make seamless: the image needs at least ${MIN_SEAMLESS_SIDE} px on its shorter side.`;
      seamless.input.setAttribute('aria-describedby', reason.id);
    }

    const buttons = element('div', 'dialog-buttons');
    const cancel = element('button', '', 'Cancel');
    cancel.type = 'button';
    const ok = element('button', 'primary', 'Import');
    ok.type = 'submit';
    buttons.append(cancel, ok);

    // The preview beside the settings, or above them when the window is narrow.
    const shown = element('div', 'import-shown');
    shown.append(preview, busy);
    const choices = element('div', 'import-choices');
    choices.append(groupRow, sizeRow, sizeError, seamless.row, ...(prompt.canSeamless ? [] : [reason]), settings);
    const body = element('div', 'import-body');
    body.append(shown, choices);
    form.append(title, file, body, buttons);
    dialog.appendChild(form);

    const options = (): ImportOptions => ({
      seamless: seamless.input.checked
        ? { evenLighting: lighting.input.checked, seam: Number(seam.value) / 100 }
        : null,
      group: group.value,
      size: { ...sizing.size },
    });

    /** The tile in a canvas of its own, to be drawn nine times. */
    const scratch = document.createElement('canvas');
    const draw = (tile: DecodedImage): void => {
      scratch.width = tile.width;
      scratch.height = tile.height;
      scratch
        .getContext('2d')!
        .putImageData(new ImageData(tile.pixels as Uint8ClampedArray<ArrayBuffer>, tile.width, tile.height), 0, 0);
      const grid = previewGrid(tile.width, tile.height);
      preview.width = 3 * grid.cellWidth;
      preview.height = 3 * grid.cellHeight;
      preview.style.width = `${grid.cssWidth}px`;
      preview.style.height = `${grid.cssHeight}px`;
      const context = preview.getContext('2d')!;
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      for (let row = 0; row < 3; row++)
        for (let column = 0; column < 3; column++)
          context.drawImage(scratch, column * grid.cellWidth, row * grid.cellHeight, grid.cellWidth, grid.cellHeight);
    };
    const describe = (seamlessNow: boolean): void =>
      preview.setAttribute(
        'aria-label',
        `Preview: the texture repeated three by three, ${seamlessNow ? 'seamless' : 'as it is'}`,
      );

    // The work blocks the page, so the busy message is shown first; a newer request replaces an older one.
    let latest = 0;
    /** The preview of the settings now is not drawn yet, so the tile's proportion may be the last one's. */
    let pending = false;
    const refresh = async (): Promise<void> => {
      const mine = ++latest;
      pending = true;
      const wanted = options();
      preview.setAttribute('aria-busy', 'true');
      busy.textContent = 'Making preview…';
      await afterPaint();
      if (mine !== latest) return;
      try {
        const tile = prompt.preview(wanted);
        draw(tile);
        // The tile may have another proportion now: the width stays and the height follows.
        sizing = afterTileChange(sizing, tile);
        pending = false;
        if (document.activeElement !== width && document.activeElement !== height) showSize();
        describe(wanted.seamless !== null);
        busy.textContent = 'Preview ready';
      } finally {
        preview.removeAttribute('aria-busy');
      }
    };

    seamless.input.addEventListener('change', () => {
      settings.disabled = !seamless.input.checked;
      void refresh();
    });
    lighting.input.addEventListener('change', () => void refresh());
    seam.addEventListener('input', showSeam);
    // Letting go of the slider fires `change` and then a click: where it is let go may be outside the dialog.
    let slid = false;
    seam.addEventListener('change', () => {
      slid = true;
      setTimeout(() => (slid = false), 0);
      void refresh();
    });

    let finished = false;
    const done = (choice: ImportOptions | null) => {
      if (finished) return;
      finished = true;
      latest++;
      dialog.close();
      dialog.remove();
      resolve(choice);
    };
    cancel.addEventListener('click', () => done(null));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      // A field still being edited is committed before the click on Import is handled.
      for (const [edited, input] of [
        ['width', width],
        ['height', height],
      ] as const)
        if (input.value !== prompt.format(sizing.size[edited])) typed(edited, input);
      // The tile's proportion is the one the options give, also when the preview has not been drawn yet.
      if (pending) sizing = afterTileChange(sizing, prompt.preview(options()));
      const refused = materialEditError({ texture: sizing.size });
      if (refused) {
        sizeError.textContent = refused;
        sizeError.hidden = false;
        width.setAttribute('aria-invalid', 'true');
        height.setAttribute('aria-invalid', 'true');
        (sizing.size.width > 0 ? height : width).focus();
        return;
      }
      done(options());
    });
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      done(null);
    });
    // A click outside closes it, but not the one that ends a slider dragged out past the dialog's edge.
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog && !slid) done(null);
    });

    draw(first);
    describe(false);
    parent.appendChild(dialog);
    dialog.showModal();
    ok.focus();
  });
}
