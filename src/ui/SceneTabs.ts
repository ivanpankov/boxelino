import { focusedKeyIn, keepingFocus, releaseFocus } from './focus';
import { ICON_RENAME, ICON_UPDATE, svgIcon } from './icons';
import { type SceneTab, sceneTabStop } from './panels/viewModels';
import { onRovingKeys, rovingAction } from './rovingFocus';

export interface SceneTabsHost {
  tabs(): SceneTab[];
  apply(id: number): void;
  /** Leaves the current scene without changing the view. */
  deselect(): void;
  add(): void;
  update(id: number): void;
  rename(id: number, name: string): void;
  remove(id: number): void;
  move(id: number, delta: number): void;
}

/**
 * The scene tab strip above the viewport: one tab per scene (click to show it), and
 * buttons to add a scene and to update, rename, move or delete the current one. Clicking the
 * current tab again deselects it, which hides those buttons and leaves the view as it is. Hidden actions
 * stay reachable without hovering: they are plain buttons, shown while a scene is current.
 * By keyboard the tabs are one Tab stop: the arrows move between them, and only Enter or Space
 * show a scene, so that arrowing along does not move the camera.
 */
export class SceneTabs {
  readonly element = document.createElement('div');
  /** The tab the keyboard is on, or was last on. */
  private focused: string | null = null;

  constructor(private readonly host: SceneTabsHost) {
    this.element.className = 'scene-tabs';
    onRovingKeys(this.element, (key, target) => this.move(key, target));
    this.refresh();
  }

  private move(key: string, target: HTMLElement): boolean {
    if (target.getAttribute('role') !== 'tab') return false;
    const tabs = [...this.element.querySelectorAll<HTMLElement>('.scene-tab')];
    const items = tabs.map((t) => ({ id: t.dataset.id! }));
    const action = rovingAction('tabs', items, target.dataset.id!, key);
    if (action?.type === 'focus') tabs.find((t) => t.dataset.id === action.id)?.focus();
    return action !== null;
  }

  refresh(): void {
    keepingFocus(this.element, () => this.build());
  }

  private build(): void {
    const tabs = this.host.tabs();
    const current = tabs.find((t) => t.current);
    const stop = sceneTabStop(tabs, this.focused);
    // The tab list holds the tabs only: the buttons beside it are their own Tab stops.
    const list = document.createElement('div');
    list.className = 'scene-tablist';
    list.setAttribute('role', 'tablist');
    list.setAttribute('aria-label', 'Scenes');
    list.hidden = tabs.length === 0;
    list.append(
      ...tabs.map((tab) => {
        const b = this.button(
          tab.name,
          tab.current ? `Deselect the scene “${tab.name}”` : `Show the scene “${tab.name}”`,
          () => (tab.current ? this.host.deselect() : this.host.apply(tab.id)),
        );
        b.classList.add('scene-tab');
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', String(tab.current));
        b.classList.toggle('active', tab.current);
        b.tabIndex = String(tab.id) === stop ? 0 : -1;
        b.dataset.id = String(tab.id);
        b.dataset.focusKey = `scene ${tab.id}`;
        b.addEventListener('focus', () => {
          this.focused = String(tab.id);
          for (const other of list.querySelectorAll<HTMLElement>('.scene-tab')) other.tabIndex = other === b ? 0 : -1;
        });
        return b;
      }),
    );
    const items: HTMLElement[] = [list];
    items.push(this.button('+', 'Add a scene from the current view', () => this.host.add(), 'Add scene'));
    if (current) {
      items.push(
        this.button(
          '',
          `Save the current view into “${current.name}”`,
          () => this.host.update(current.id),
          'Update scene',
          ICON_UPDATE,
        ),
        this.button('', `Rename “${current.name}”`, () => this.startRename(current), 'Rename scene', ICON_RENAME),
      );
      // A lone scene has nowhere to move to; at either end of the strip, one way is closed.
      if (tabs.length > 1) {
        const at = tabs.indexOf(current);
        items.push(
          this.button(
            '◀',
            'Move this scene left',
            () => this.host.move(current.id, -1),
            'Move scene left',
            undefined,
            at === 0,
          ),
          this.button(
            '▶',
            'Move this scene right',
            () => this.host.move(current.id, 1),
            'Move scene right',
            undefined,
            at === tabs.length - 1,
          ),
        );
      }
      items.push(this.button('✕', `Delete “${current.name}”`, () => this.host.remove(current.id), 'Delete scene'));
    }
    this.element.replaceChildren(...items);
    this.element.classList.toggle('empty', tabs.length === 0);
  }

  private startRename(tab: SceneTab): void {
    const form = document.createElement('form');
    form.className = 'scene-rename';
    const input = document.createElement('input');
    input.type = 'text';
    input.value = tab.name;
    input.setAttribute('aria-label', 'Scene name');
    const opener = focusedKeyIn(this.element);
    if (opener !== undefined) input.dataset.focusKey = opener;
    form.appendChild(input);
    let done = false;
    const finish = (commit: boolean) => {
      if (done) return;
      done = true;
      if (commit && input.value.trim()) this.host.rename(tab.id, input.value.trim());
      this.refresh();
    };
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      finish(true);
    });
    input.addEventListener('blur', () => finish(false));
    this.element.replaceChildren(form);
    input.focus();
    input.select();
  }

  /**
   * `name`: for a button whose label is a sign. `icon`: a drawing from icons.ts instead of the label, which needs a `name`.
   * `inactive`: shown and announced as unavailable, but it keeps the focus, so that a scene moved to the end
   * of the strip by keyboard does not lose the keyboard's place.
   */
  private button(
    label: string,
    title: string,
    onClick: () => void,
    name?: string,
    icon?: string,
    inactive = false,
  ): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = icon ? 'scene-button scene-icon' : 'scene-button';
    if (icon) b.appendChild(svgIcon(icon));
    else b.textContent = label;
    b.title = title;
    if (name) b.setAttribute('aria-label', name);
    if (inactive) b.setAttribute('aria-disabled', 'true');
    b.addEventListener('click', () => {
      releaseFocus(b); // after a mouse click: keep keyboard shortcuts and the measurements box working
      if (!inactive) onClick();
    });
    return b;
  }
}
