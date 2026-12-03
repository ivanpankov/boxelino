import { releaseAfterMouseChoice } from '../focus';
import { Panel } from './Panel';
import type { SelectionInfo, TagInfo } from './viewModels';

export interface EntityInfoHost {
  info(): SelectionInfo;
  tags(): TagInfo[];
  rename(name: string): void;
  setTag(tag: number | undefined): void;
  setHidden(hidden: boolean): void;
  setLocked(locked: boolean): void;
  /** The one selected section plane. */
  renameSection(id: number, name: string): void;
  setSectionHidden(id: number, hidden: boolean): void;
  setSectionActive(id: number, active: boolean): void;
}

/**
 * Entity Info: what is selected, with name, tag and flags for a group or component,
 * and name, hidden and active for a section plane.
 */
export class EntityInfoPanel extends Panel {
  constructor(private readonly host: EntityInfoHost) {
    super('Entity Info');
    this.refresh();
  }

  refresh(): void {
    this.redraw(() => this.build());
  }

  private build(): void {
    const info = this.host.info();
    this.body.replaceChildren();

    const title = document.createElement('div');
    title.className = 'panel-title';
    title.textContent = info.title;
    this.body.appendChild(title);

    const list = document.createElement('dl');
    list.className = 'panel-rows';
    for (const row of info.rows) {
      const dt = document.createElement('dt');
      dt.textContent = row.label;
      const dd = document.createElement('dd');
      dd.textContent = row.value;
      list.append(dt, dd);
    }
    this.body.appendChild(list);

    const section = info.section;
    if (section) {
      const flags = document.createElement('div');
      flags.className = 'panel-field';
      flags.append(
        this.button(
          'Hidden',
          'Hide or show',
          () => this.host.setSectionHidden(section.id, !section.hidden),
          section.hidden,
          'Hidden',
        ),
        this.button(
          'Active',
          section.active ? 'Deactivate' : 'Activate',
          () => this.host.setSectionActive(section.id, !section.active),
          section.active,
          'Active',
        ),
      );
      this.body.append(
        this.nameField(section.name, (text) => this.host.renameSection(section.id, text)),
        flags,
      );
      return;
    }

    const node = info.node;
    if (!node) return;
    const name = this.nameField(node.name, (text) => this.host.rename(text));

    const tag = document.createElement('div');
    tag.className = 'panel-field';
    const tagLabel = document.createElement('label');
    tagLabel.textContent = 'Tag';
    const select = document.createElement('select');
    select.className = 'bar-select';
    select.add(new Option('Untagged', ''));
    for (const t of this.host.tags()) select.add(new Option(t.name, String(t.id)));
    select.value = node.tag !== undefined && this.host.tags().some((t) => t.id === node.tag) ? String(node.tag) : '';
    releaseAfterMouseChoice(select);
    select.addEventListener('change', () => {
      this.host.setTag(select.value === '' ? undefined : Number(select.value));
    });
    tagLabel.htmlFor = select.id = 'entity-info-tag';
    tag.append(tagLabel, select);

    const flags = document.createElement('div');
    flags.className = 'panel-field';
    flags.append(
      this.button('Hidden', 'Hide or show', () => this.host.setHidden(!node.hidden), node.hidden, 'Hidden'),
      this.button('Locked', 'Lock or unlock', () => this.host.setLocked(!node.locked), node.locked, 'Locked'),
    );
    this.body.append(name, tag, flags);
  }

  /** A name with a button that edits it in place. */
  private nameField(current: string, rename: (text: string) => void): HTMLElement {
    const field = document.createElement('div');
    field.className = 'panel-field';
    const label = document.createElement('span');
    label.textContent = 'Name';
    const value = document.createElement('span');
    value.className = 'panel-name';
    value.textContent = current;
    field.append(
      label,
      value,
      this.button('Rename', 'Rename', () => this.editText(value, current, rename)),
    );
    return field;
  }
}
