import { ICON_EYE, ICON_EYE_OFF, svgIcon } from '../icons';
import { Panel } from './Panel';
import type { TagInfo } from './viewModels';

export interface TagsHost {
  tags(): TagInfo[];
  add(): void;
  rename(id: number, name: string): void;
  remove(id: number): void;
  toggle(id: number): void;
  /** Gives the selected groups and components this tag. */
  assign(id: number): void;
  /** Whether anything assignable is selected. */
  canAssign(): boolean;
}

/** Tags: visibility layers for groups and components. */
export class TagsPanel extends Panel {
  constructor(private readonly host: TagsHost) {
    super('Tags');
    this.refresh();
  }

  refresh(): void {
    this.redraw(() => this.build());
  }

  private build(): void {
    this.body.replaceChildren();
    const tags = this.host.tags();
    const list = document.createElement('ul');
    list.className = 'outline';
    const canAssign = this.host.canAssign();
    for (const tag of tags) {
      const li = document.createElement('li');
      const row = document.createElement('div');
      row.className = 'outline-row';
      const name = document.createElement('span');
      name.className = 'outline-name';
      name.textContent = `${tag.name} (${tag.count})`;
      row.append(
        this.button(
          svgIcon(tag.visible ? ICON_EYE : ICON_EYE_OFF),
          tag.visible ? 'Hide this tag' : 'Show this tag',
          () => this.host.toggle(tag.id),
          tag.visible,
          `${tag.name} visible`,
        ),
        name,
        this.button('✎', 'Rename', () => this.editText(name, tag.name, (text) => this.host.rename(tag.id, text))),
        this.button('⮕', 'Give the selection this tag', () => this.host.assign(tag.id)),
        this.button('✕', 'Delete this tag', () => this.host.remove(tag.id)),
      );
      (row.children[3] as HTMLButtonElement).disabled = !canAssign;
      li.appendChild(row);
      list.appendChild(li);
    }
    if (!tags.length) {
      const empty = document.createElement('div');
      empty.className = 'panel-empty';
      empty.textContent = 'No tags yet.';
      this.body.appendChild(empty);
    }
    this.body.append(
      list,
      this.button('+ Add tag', 'Add a tag', () => this.host.add()),
    );
  }
}
