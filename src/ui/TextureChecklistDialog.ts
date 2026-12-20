import { NO_GROUP, orderGroups } from '../core/textureGroups';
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
  /** The group it is listed under; none is listed under Other. */
  group?: string | undefined;
  /** Shown but not tickable, with this as its reason: "already in Textures". */
  unavailable?: string;
}

export interface ChecklistOptions {
  /** The dialog's name, such as "Remove Textures". */
  title: string;
  /** One line saying what ticking does, such as "Tick the textures to remove from Textures." */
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

/** The accessible name of a texture's box: its name, and why it cannot be ticked when it cannot. */
export function checklistItemName(item: Pick<ChecklistItem, 'name' | 'unavailable'>): string {
  return item.unavailable ? `${item.name}, ${item.unavailable}` : item.name;
}

/** One group of the list: its name (undefined for Other), the heading it is shown under, and its items by position. */
export interface ChecklistGroup {
  name: string | undefined;
  label: string;
  indexes: number[];
}

/**
 * What is ticked in a list, without the page: the items by group in the order the list shows them, and
 * what Select all and a group's box do. Items that are unavailable are never ticked, by a click or by a
 * box that ticks many, and do not count towards a box being ticked.
 */
export class ChecklistState {
  readonly groups: ChecklistGroup[];
  private readonly ticked = new Set<number>();

  constructor(private readonly items: readonly Pick<ChecklistItem, 'group' | 'unavailable'>[]) {
    const byGroup = new Map<string | undefined, number[]>();
    items.forEach((item, i) => {
      const list = byGroup.get(item.group) ?? [];
      list.push(i);
      byGroup.set(item.group, list);
    });
    this.groups = orderGroups(byGroup.keys()).map((name) => ({
      name,
      label: name ?? NO_GROUP,
      indexes: byGroup.get(name)!,
    }));
  }

  /** Whether the item can be ticked. */
  canTick(index: number): boolean {
    return !this.items[index]?.unavailable;
  }

  isTicked(index: number): boolean {
    return this.ticked.has(index);
  }

  tick(index: number, on: boolean): void {
    if (!this.canTick(index)) return;
    if (on) this.ticked.add(index);
    else this.ticked.delete(index);
  }

  tickGroup(group: ChecklistGroup, on: boolean): void {
    for (const i of group.indexes) this.tick(i, on);
  }

  tickAll(on: boolean): void {
    this.items.forEach((_item, i) => this.tick(i, on));
  }

  /** How many are ticked. */
  count(): number {
    return this.ticked.size;
  }

  /** The positions ticked, in the order the items were given. */
  chosen(): number[] {
    return [...this.ticked].sort((a, b) => a - b);
  }

  /** The state of a group's box, over the items of it that can be ticked; disabled when it has none. */
  groupState(group: ChecklistGroup): { checked: boolean; indeterminate: boolean; disabled: boolean } {
    const tickable = group.indexes.filter((i) => this.canTick(i));
    const state = selectAllState(tickable.filter((i) => this.ticked.has(i)).length, tickable.length);
    return { ...state, disabled: tickable.length === 0 };
  }

  /** The state of Select all, over every item that can be ticked. */
  allState(): { checked: boolean; indeterminate: boolean; disabled: boolean } {
    const tickable = this.items.filter((_item, i) => this.canTick(i)).length;
    return { ...selectAllState(this.ticked.size, tickable), disabled: tickable === 0 };
  }
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/**
 * A modal list of textures by group, each with a thumbnail, its name and a checkbox, none ticked. A
 * group's box ticks or clears the group (mixed when part of it is ticked), and Select all every one. A
 * texture that is unavailable is shown with its reason and cannot be ticked. The button that goes ahead
 * says how many are ticked and is unavailable while none is. A long list scrolls inside the dialog, so
 * the buttons stay in view. Resolves to the ids ticked, in the order of the items, or null for Cancel,
 * Esc or a click outside. It does not know what is done with them: the caller asks for confirmation and
 * does it.
 */
export function textureChecklistDialog(
  options: ChecklistOptions,
  parent: HTMLElement = document.body,
): Promise<string[] | null> {
  return new Promise((resolve) => {
    const state = new ChecklistState(options.items);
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
    const boxes: HTMLInputElement[] = [];
    const groupBoxes: { group: ChecklistGroup; input: HTMLInputElement }[] = [];
    for (const group of state.groups) {
      const section = element('div', 'checklist-section');
      section.setAttribute('role', 'group');
      section.setAttribute('aria-label', group.label);
      const groupInput = document.createElement('input');
      groupInput.type = 'checkbox';
      // The text beside it is the group's name; a texture can have the same name (Fabric in Fabric).
      groupInput.setAttribute('aria-label', `${group.label}, all`);
      const heading = element('label', 'checklist-group');
      heading.append(groupInput, element('span', 'checklist-group-name', group.label));
      section.appendChild(heading);
      groupBoxes.push({ group, input: groupInput });
      for (const index of group.indexes) {
        const item = options.items[index]!;
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.disabled = !state.canTick(index);
        input.setAttribute('aria-label', checklistItemName(item));
        const swatch = element('span', 'checklist-swatch');
        swatch.setAttribute('aria-hidden', 'true');
        const fill = element('span', 'swatch-fill');
        const paint = () => paintSwatchFill(fill, item, paint);
        paint();
        swatch.appendChild(fill);
        const name = element('span', 'checklist-name', item.name);
        name.title = item.name;
        const row = element('label', input.disabled ? 'checklist-row unavailable' : 'checklist-row');
        row.append(input, swatch, name);
        if (item.unavailable) row.appendChild(element('span', 'checklist-reason', item.unavailable));
        section.appendChild(row);
        boxes[index] = input;
        input.addEventListener('change', () => {
          state.tick(index, input.checked);
          update();
        });
      }
      list.appendChild(section);
    }

    const buttons = element('div', 'dialog-buttons');
    const cancel = element('button', '', 'Cancel');
    cancel.type = 'button';
    const go = element('button', 'primary');
    go.type = 'submit';
    buttons.append(cancel, go);
    form.append(title, note, allRow, list, buttons);
    dialog.appendChild(form);

    function update(): void {
      const count = state.count();
      go.textContent = checklistActionLabel(options.action, count);
      go.disabled = count === 0;
      Object.assign(all, state.allState());
      for (const { group, input } of groupBoxes) Object.assign(input, state.groupState(group));
      boxes.forEach((input, index) => {
        input.checked = state.isTicked(index);
      });
    }
    all.addEventListener('change', () => {
      state.tickAll(all.checked);
      update();
    });
    for (const { group, input } of groupBoxes)
      input.addEventListener('change', () => {
        state.tickGroup(group, input.checked);
        update();
      });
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
      const chosen = state.chosen().map((i) => options.items[i]!.id);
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
    (all.disabled ? cancel : all).focus();
  });
}
