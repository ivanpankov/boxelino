import { onRovingKeys, rovingAction } from './rovingFocus';

export interface MenuItem {
  label: string;
  /** Shown to the right, for example "Ctrl+Z". A function is read each time the menu opens (remapped keys). */
  shortcut?: string | (() => string | undefined);
  run(): void;
  enabled?(): boolean;
  checked?(): boolean;
}

/** One item of a submenu: a command, with no check mark and no submenu of its own. */
export type SubmenuItem = Omit<MenuItem, 'checked'>;

/**
 * An item that opens a list of items beside it, for example the recent files. The list is read each
 * time its menu opens, and the item is disabled while the list is empty.
 */
export interface Submenu {
  label: string;
  items(): Promise<SubmenuItem[]> | SubmenuItem[];
}

export type MenuEntry = MenuItem | 'separator' | Submenu;

export interface MenuDef {
  label: string;
  items: MenuEntry[];
}

/**
 * The menu bar. It draws what it is given and calls `run`; it holds no logic.
 * A menu is open while it has keyboard focus (pure CSS), and items are read again each time one opens.
 * By keyboard the bar is one Tab stop: Left and Right move between menus, Down, Up, Home and End
 * within one. An item with a submenu opens it by pointer, click or Right.
 */
export class MenuBar {
  readonly element: HTMLElement;

  constructor(menus: MenuDef[]) {
    this.element = document.createElement('nav');
    this.element.className = 'menubar';
    this.element.setAttribute('role', 'menubar');
    this.element.setAttribute('aria-label', 'Menu');
    for (const menu of menus) this.element.appendChild(this.build(menu));
    this.titles().forEach((title, i) => (title.tabIndex = i === 0 ? 0 : -1));
    onRovingKeys(this.element, (key, target) => this.key(key, target));
    // A press outside closes an open menu and does nothing else, as in a desktop app: the viewport
    // must not start a line, nor a panel button run. Focus alone would not close it either: the
    // viewport cancels its pointerdown, so pressing there never moves focus off the menu.
    let swallowClick = false;
    document.addEventListener(
      'pointerdown',
      (event) => {
        swallowClick = false;
        const active = document.activeElement;
        if (
          !(active instanceof HTMLElement) ||
          !this.element.contains(active) ||
          this.element.contains(event.target as Node)
        )
          return;
        active.blur();
        event.preventDefault();
        event.stopPropagation();
        swallowClick = true;
      },
      true,
    );
    document.addEventListener(
      'click',
      (event) => {
        if (!swallowClick) return;
        swallowClick = false;
        event.preventDefault();
        event.stopPropagation();
      },
      true,
    );
    // A click from the keyboard (Enter on a button) has no press before it and belongs to no one's swallowed press.
    document.addEventListener(
      'keydown',
      () => {
        swallowClick = false;
      },
      true,
    );
    // Escape closes an open menu and does nothing else: it must not also cancel the active tool.
    this.element.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      (document.activeElement as HTMLElement | null)?.blur();
      event.preventDefault();
      event.stopPropagation();
    });
  }

  private titles(): HTMLButtonElement[] {
    return [...this.element.querySelectorAll<HTMLButtonElement>('.menu-title')];
  }

  /** The arrow keys, Home and End: along the titles, and up and down the open menu. */
  private key(key: string, target: HTMLElement): boolean {
    const root = target.closest<HTMLElement>('.menu');
    const title = root?.querySelector<HTMLButtonElement>('.menu-title');
    if (!root || !title) return false;
    // A menu and its submenu are two lists: the arrows stay in the one that holds the target.
    const list = target.closest<HTMLElement>('.menu-submenu') ?? root.querySelector<HTMLElement>('.menu-dropdown')!;
    const items = [...list.querySelectorAll<HTMLButtonElement>('.menu-item:not(:disabled)')];
    const titles = this.titles();
    const move = (kind: 'tabs' | 'menu', list: HTMLButtonElement[], from: HTMLElement): boolean => {
      const ids = list.map((_, i) => ({ id: String(i) }));
      const action = rovingAction(kind, ids, String(list.indexOf(from as HTMLButtonElement)), key);
      if (action?.type === 'focus') list[Number(action.id)]!.focus();
      return action !== null;
    };
    if (target === title) {
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        items.at(key === 'ArrowDown' ? 0 : -1)?.focus();
        return true;
      }
      return move('tabs', titles, title);
    }
    // In a menu, Left and Right go to the menu beside it, which opens.
    if (key === 'ArrowLeft' || key === 'ArrowRight') return move('tabs', titles, title) || true;
    return move('menu', items, target);
  }

  private build(menu: MenuDef): HTMLElement {
    const root = document.createElement('div');
    root.className = 'menu';
    root.setAttribute('role', 'none');
    const title = document.createElement('button');
    title.type = 'button';
    title.className = 'menu-title';
    title.id = `menu-title-${menu.label.toLowerCase()}`;
    title.textContent = menu.label;
    title.setAttribute('role', 'menuitem');
    title.setAttribute('aria-haspopup', 'menu');
    title.setAttribute('aria-expanded', 'false');
    title.addEventListener('focus', () => {
      for (const other of this.titles()) other.tabIndex = other === title ? 0 : -1;
    });
    const dropdown = document.createElement('div');
    dropdown.className = 'menu-dropdown';
    dropdown.setAttribute('role', 'menu');
    dropdown.setAttribute('aria-labelledby', title.id);

    const buttons: { item: MenuItem; button: HTMLButtonElement }[] = [];
    const makeButton = (entry: MenuItem): HTMLButtonElement => {
      const button = itemElement(entry.label, entry.checked ? 'menuitemcheckbox' : 'menuitem', shortcutText(entry));
      button.addEventListener('click', () => {
        // First, so that a dialog the item opens keeps the focus it takes.
        (document.activeElement as HTMLElement | null)?.blur(); // closes the menu and returns the keys to the shortcuts
        entry.run();
      });
      return button;
    };
    const submenus: SubmenuView[] = [];
    for (const [i, entry] of menu.items.entries()) {
      if (entry === 'separator') {
        const sep = document.createElement('div');
        sep.className = 'menu-sep';
        dropdown.appendChild(sep);
      } else if ('items' in entry) {
        const view = submenuView(entry, `${title.id}-${i}`, dropdown, makeButton);
        dropdown.appendChild(view.button);
        submenus.push(view);
      } else {
        const button = makeButton(entry);
        dropdown.appendChild(button);
        buttons.push({ item: entry, button });
      }
    }

    const refresh = () => {
      for (const { item, button } of buttons) {
        button.disabled = item.enabled ? !item.enabled() : false;
        (button.querySelector('.menu-shortcut') as HTMLElement).textContent = shortcutText(item);
        const checked = item.checked?.();
        if (item.checked) button.setAttribute('aria-checked', String(checked === true));
        (button.firstElementChild as HTMLElement).textContent = checked ? '✓' : '';
      }
    };
    root.addEventListener('focusout', (event) => {
      if (event.relatedTarget instanceof Node && root.contains(event.relatedTarget)) return;
      title.setAttribute('aria-expanded', 'false');
      for (const view of submenus) view.close();
    });
    root.addEventListener('focusin', (event) => {
      title.setAttribute('aria-expanded', 'true');
      refresh();
      // Only when focus comes in from outside: rebuilding while moving between items would swallow a click.
      if (!(event.relatedTarget instanceof Node && root.contains(event.relatedTarget)))
        for (const view of submenus) void view.load();
    });
    // While another menu is open, pointing at this title opens this one instead, as in a desktop menu bar.
    // Not for touch: a tap sends pointerenter just before its press, and the press would then close the menu.
    title.addEventListener('pointerenter', (event) => {
      const active = document.activeElement;
      if (event.pointerType !== 'touch' && active && this.element.contains(active) && !root.contains(active))
        title.focus();
    });
    // Clicking the title of the open menu closes it. Whether it was open is read at the press:
    // by the click, the press has already focused the title, and so opened it.
    let openAtPress = false;
    title.addEventListener('pointerdown', () => {
      openAtPress = root.contains(document.activeElement);
    });
    title.addEventListener('click', (event) => {
      if (openAtPress) title.blur();
      // Enter or Space on a title (a click with no count) goes into its menu.
      else if (event.detail === 0) dropdown.querySelector<HTMLElement>('.menu-item:not(:disabled)')?.focus();
      openAtPress = false;
    });
    // The submenus sit beside the dropdown, not in it: it scrolls when long, and would clip them.
    root.append(title, dropdown, ...submenus.map((view) => view.panel));
    return root;
  }
}

/** A menu item's parts: its check mark's place, its label, and what shows at the right. */
export function itemElement(text: string, role: 'menuitem' | 'menuitemcheckbox', right: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'menu-item';
  button.tabIndex = -1; // reached with the arrow keys
  button.setAttribute('role', role);
  const check = document.createElement('span');
  check.className = 'menu-check';
  check.setAttribute('aria-hidden', 'true'); // aria-checked says it
  const label = document.createElement('span');
  label.className = 'menu-label';
  label.textContent = text;
  const shortcut = document.createElement('span');
  shortcut.className = 'menu-shortcut';
  shortcut.textContent = right;
  button.append(check, label, shortcut);
  return button;
}

/** How long a submenu stays after the pointer goes to another item, so that a slanting way into it works. */
const SUBMENU_CLOSE_DELAY_MS = 300;
/** The least space between a submenu and the window's edge, in px on screen. */
const EDGE = 8;

interface SubmenuView {
  /** The item in the dropdown that opens the submenu. */
  button: HTMLButtonElement;
  panel: HTMLElement;
  /** Reads the list again. The item is as it was last time until the list arrives. */
  load(): Promise<void>;
  close(): void;
}

/**
 * A submenu of one menu. It is open while it has the `open` class: focus alone cannot say, since
 * pointing at its item opens it without moving the focus.
 */
function submenuView(
  entry: Submenu,
  id: string,
  dropdown: HTMLElement,
  makeButton: (item: MenuItem) => HTMLButtonElement,
): SubmenuView {
  const parent = itemElement(entry.label, 'menuitem', '▸'); // its click opens, and closes nothing
  parent.id = id;
  parent.disabled = true; // until there is something to list
  parent.setAttribute('aria-haspopup', 'menu');
  parent.setAttribute('aria-expanded', 'false');
  parent.querySelector('.menu-shortcut')!.setAttribute('aria-hidden', 'true'); // aria-haspopup says the arrow
  const panel = document.createElement('div');
  panel.className = 'menu-submenu';
  panel.setAttribute('role', 'menu');
  panel.setAttribute('aria-labelledby', id);

  let closing: ReturnType<typeof setTimeout> | null = null;
  let scrolledTo = 0;
  const isOpen = () => panel.classList.contains('open');
  const keep = () => {
    if (closing !== null) clearTimeout(closing);
    closing = null;
  };
  const close = () => {
    keep();
    if (!isOpen()) return;
    // A hidden element loses the focus, which would close the whole menu: its item takes it first.
    if (panel.contains(document.activeElement)) parent.focus();
    panel.classList.remove('open');
    parent.setAttribute('aria-expanded', 'false');
  };
  const closeSoon = () => {
    if (isOpen() && closing === null) closing = setTimeout(close, SUBMENU_CLOSE_DELAY_MS);
  };
  const open = () => {
    if (parent.disabled) return;
    keep();
    panel.classList.add('open');
    parent.setAttribute('aria-expanded', 'true');
    scrolledTo = dropdown.scrollTop;
    place(panel, parent, dropdown);
  };
  const enter = () => {
    open();
    panel.querySelector<HTMLElement>('.menu-item:not(:disabled)')?.focus();
  };

  // A touch sends `pointerenter` just before its press; the tap's click is what opens it then.
  parent.addEventListener('pointerenter', (event) => {
    if (event.pointerType !== 'touch') open();
  });
  parent.addEventListener('click', (event) => {
    // A click with no count is Enter or Space, which go into the submenu.
    if (event.detail === 0) enter();
    else open();
  });
  parent.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowRight' || event.ctrlKey || event.altKey || event.metaKey) return;
    enter();
    event.preventDefault();
    event.stopPropagation(); // elsewhere Right goes to the menu beside
  });
  panel.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === 'ArrowLeft' || event.key === 'Escape') {
      parent.focus();
      close();
    } else if (event.key !== 'ArrowRight') return; // the bar moves within the submenu
    event.preventDefault();
    event.stopPropagation(); // Escape closes this alone, and Right goes nowhere
  });
  panel.addEventListener('pointerenter', keep);
  // Pointing at another item closes it after a moment; moving the focus there closes it at once.
  dropdown.addEventListener('pointerover', (event) => {
    const item = (event.target as Element).closest('.menu-item');
    if (item && item !== parent && event.pointerType !== 'touch') closeSoon();
  });
  dropdown.addEventListener('focusin', (event) => {
    if (event.target !== parent) close();
  });
  dropdown.addEventListener('scroll', () => {
    if (dropdown.scrollTop !== scrolledTo) close(); // its item has moved from beside it
  });

  let latest = 0;
  const load = async () => {
    const mine = ++latest;
    let items: SubmenuItem[] = [];
    try {
      items = await entry.items();
    } catch {
      /* nothing to list: the item is disabled */
    }
    if (mine !== latest) return; // a later reading is on its way
    panel.replaceChildren(
      ...items.map((item) => {
        const child = makeButton(item);
        child.disabled = item.enabled ? !item.enabled() : false;
        return child;
      }),
    );
    parent.disabled = items.length === 0;
    if (parent.disabled) close();
    else if (isOpen()) place(panel, parent, dropdown);
  };

  return { button: parent, panel, load, close };
}

/**
 * Puts an open submenu beside its item, inside the window: moved up where it would pass the bottom
 * (the stylesheet makes it scroll when taller than the window), and where there is no room on the
 * right, to the left, or else over the menu. A name that is cut off gets a tooltip with all of it.
 */
function place(panel: HTMLElement, item: HTMLElement, dropdown: HTMLElement): void {
  // Offsets and the position set from them are in the same units, at any UI scale; what is on
  // screen is `scale` times those.
  let left = dropdown.offsetLeft + dropdown.offsetWidth - 2;
  // Its first item level with the one that opened it.
  let top = dropdown.offsetTop + item.offsetTop - dropdown.scrollTop - 4;
  const move = () => {
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    return panel.getBoundingClientRect();
  };
  let box = move();
  const scale = box.width / panel.offsetWidth || 1;
  const bottom = document.documentElement.clientHeight - EDGE;
  const right = document.documentElement.clientWidth - EDGE;
  if (box.bottom > bottom) {
    top -= Math.min(box.bottom - bottom, box.top - EDGE) / scale;
    box = move();
  }
  if (box.right > right) {
    const beside = left;
    left = dropdown.offsetLeft - panel.offsetWidth + 2;
    box = move();
    if (box.left < EDGE) {
      left = beside;
      box = move();
      left -= Math.min(box.right - right, box.left - EDGE) / scale;
      move();
    }
  }
  for (const child of panel.querySelectorAll<HTMLButtonElement>('.menu-item')) {
    const label = child.querySelector<HTMLElement>('.menu-label')!;
    child.title = label.scrollWidth > label.clientWidth ? label.textContent! : '';
  }
}

function shortcutText(item: MenuItem): string {
  return (typeof item.shortcut === 'function' ? item.shortcut() : item.shortcut) ?? '';
}
