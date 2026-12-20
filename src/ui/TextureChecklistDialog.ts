import { labelDialog } from './Dialog';
import type { MaterialTextureInfo } from './panels/viewModels';
import { paintSwatchFill } from './textureThumbnails';

/** One texture in the list: what it is called and what its thumbnail shows. */
export interface ChecklistItem {
  id: string;
  name: string;
  color: string;
  opacity: number;
  texture: MaterialTextureInfo;
}

export interface ChecklistOptions {
  /** The dialog's name, such as "Remove Textures". */
  title: string;
  /** One line saying what ticking does, such as "Tick the textures to remove from My Textures." */
  note: string;
  /** The verb on the button that goes ahead: it reads "Remove" while none is ticked and "Remove 2" with two. */
  action: string;
  items: readonly ChecklistItem[];
}

/** The label of the button that goes ahead: the verb, and how many are ticked. */
export function checklistActionLabel(action: string, ticked: number): string {
  return ticked > 0 ? `${action} ${ticked}` : action;
}

/** The state the Select all box shows for `ticked` of `total` boxes. */
export function selectAllState(ticked: number, total: number): { checked: boolean; indeterminate: boolean } {
  return { checked: total > 0 && ticked === total, indeterminate: ticked > 0 && ticked < total };
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/**
 * A modal list of textures, each with a thumbnail, its name and a checkbox, none ticked. Select all ticks
 * or clears every one. The button that goes ahead says how many are ticked and is unavailable while none
 * is. A long list scrolls inside the dialog, so the buttons stay in view. Resolves to the ids ticked, in
 * the order of the list, or null for Cancel, Esc or a click outside. It does not know what is done with
 * them: the caller asks for confirmation and does it.
 */
export function textureChecklistDialog(
  options: ChecklistOptions,
  parent: HTMLElement = document.body,
): Promise<string[] | null> {
  return new Promise((resolve) => {
    const dialog = element('dialog', 'dialog checklist-dialog');
    const form = element('form');
    form.method = 'dialog';

    const title = element('p', 'panel-title', options.title);
    labelDialog(dialog, title);
    const note = element('p', 'dialog-note', options.note);

    const all = document.createElement('input');
    all.type = 'checkbox';
    const allRow = element('label', 'checklist-all');
    allRow.append(all, ' Select all');

    const list = element('div', 'checklist');
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', 'Textures');
    const boxes: { id: string; input: HTMLInputElement }[] = [];
    for (const item of options.items) {
      const input = document.createElement('input');
      input.type = 'checkbox';
      const swatch = element('span', 'checklist-swatch');
      swatch.setAttribute('aria-hidden', 'true');
      const fill = element('span', 'swatch-fill');
      const paint = () => paintSwatchFill(fill, item, paint);
      paint();
      swatch.appendChild(fill);
      const name = element('span', 'checklist-name', item.name);
      name.title = item.name;
      const row = element('label', 'checklist-row');
      row.append(input, swatch, name);
      list.appendChild(row);
      boxes.push({ id: item.id, input });
    }

    const buttons = element('div', 'dialog-buttons');
    const cancel = element('button', '', 'Cancel');
    cancel.type = 'button';
    const go = element('button', 'primary');
    go.type = 'submit';
    buttons.append(cancel, go);
    form.append(title, note, allRow, list, buttons);
    dialog.appendChild(form);

    const ticked = () => boxes.filter((b) => b.input.checked).map((b) => b.id);
    const update = () => {
      const count = ticked().length;
      go.textContent = checklistActionLabel(options.action, count);
      go.disabled = count === 0;
      Object.assign(all, selectAllState(count, boxes.length));
    };
    all.addEventListener('change', () => {
      for (const b of boxes) b.input.checked = all.checked;
      update();
    });
    list.addEventListener('change', update);
    update();

    let finished = false;
    const done = (answer: string[] | null) => {
      if (finished) return;
      finished = true;
      dialog.close();
      dialog.remove();
      resolve(answer);
    };
    cancel.addEventListener('click', () => done(null));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const chosen = ticked();
      done(chosen.length > 0 ? chosen : null); // nothing ticked cannot go ahead
    });
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      done(null);
    });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) done(null);
    });

    parent.appendChild(dialog);
    dialog.showModal();
    all.focus();
  });
}
