import { releaseFocus } from '../focus';
import { ICON_EYE, ICON_EYE_OFF, svgIcon } from '../icons';
import { type RovingItem, onRovingKeys, rovingAction } from '../rovingFocus';
import type { OutlineExpansion } from './OutlineExpansion';
import { Panel } from './Panel';
import { onSecondClick } from './secondClick';
import { type OutlineNode, outlineItems, outlineKey, outlineTabStop } from './viewModels';

export interface OutlinerHost {
  outline(): OutlineNode;
  /** Select a node (and enter its parent so it is in the edited container). */
  select(node: OutlineNode): void;
  /** Edit the container of a node. Does nothing for a section plane, which holds nothing. */
  enter(node: OutlineNode): void;
  rename(node: OutlineNode, name: string): void;
  toggleHidden(node: OutlineNode): void;
  toggleLocked(node: OutlineNode): void;
  /** Dissolve a group or component instance, keeping its contents. */
  explode(node: OutlineNode): void;
  /** Erase a section plane. */
  erase(node: OutlineNode): void;
  /** Activate a section plane, or deactivate it. */
  toggleCut(node: OutlineNode): void;
  /** Whether the item at `from` may be dragged into the container at `to` ([] is the Model row). */
  canMove(from: readonly number[], to: readonly number[]): boolean;
  /** Move the item at `from` into the container at `to`. */
  move(from: readonly number[], to: readonly number[]): void;
  /** Which items are open. The app keeps it so it can open the way to the edit context. */
  readonly expansion: OutlineExpansion;
}

/** A press moves this far (px) before it is a drag rather than a click, as in the viewport. */
const DRAG_THRESHOLD = 4;

/** A press on a row that may become a drag, and the drag once it has. */
interface Drag {
  from: number[];
  name: string;
  pointerId: number;
  x: number;
  y: number;
  /** The label following the pointer; set once the press has become a drag. */
  label: HTMLElement | null;
  /** The container the item would go into if released now. */
  target: number[] | null;
  scrollFrame: number;
  /** Removes the listeners the drag added. */
  stop: AbortController;
}

/**
 * The tree of groups and components with select, enter, rename, explode, and eye and lock toggles.
 * Section planes are listed in their containers, with rename, delete, eye and cut buttons; their rows
 * are not dragged or entered. Items open and close with an arrow; rows below a closed item are not
 * built. An item is dragged by its name or icon onto another row to move it there. By keyboard the
 * rows are one Tab stop: the arrows move, open and close, and Enter or Space do what a click does.
 * Tab from the focused row goes through that row's buttons.
 */
export class OutlinerPanel extends Panel {
  private drag: Drag | null = null;
  /** Keys of rows to bring into view at the next redraw, one of which is enough. */
  private toShow: Set<string> | null = null;
  /** The row the keyboard is on, or was last on. Kept by path across redraws. */
  private focused: string | null = null;
  /** The rows shown, and their nodes, by key. */
  private items: RovingItem[] = [];
  private nodes = new Map<string, OutlineNode>();

  constructor(private readonly host: OutlinerHost) {
    super('Outliner');
    // On the body, which stays while the rows are rebuilt.
    this.body.addEventListener('pointerdown', (e) => this.press(e));
    onRovingKeys(this.body, (key, target) => this.key(key, target));
    this.body.addEventListener('focusin', (e) => {
      const row = (e.target as Element).closest<HTMLElement>('.outline-row');
      if (!row) return;
      this.focused = row.dataset.path!;
      this.applyTabStops(this.focused);
    });
    this.refresh();
  }

  refresh(): void {
    // Where the keyboard is in the tree, to put it back there once the rows are rebuilt.
    const active = document.activeElement;
    const held = active instanceof HTMLElement && this.body.contains(active) ? active : null;
    const heldRow = held?.closest<HTMLElement>('.outline-row')?.dataset.path;
    // A name being typed gives the focus back to the Rename button that began it.
    const heldPart = held?.closest('.panel-edit') ? 'Rename' : held?.dataset.part;

    const root = this.host.outline();
    this.nodes.clear();
    this.body.replaceChildren();
    const tree = document.createElement('ul');
    tree.className = 'outline';
    tree.setAttribute('role', 'tree');
    tree.setAttribute('aria-label', 'Outliner');
    tree.appendChild(this.row(root, 0, 1, 1));
    this.body.appendChild(tree);
    this.items = outlineItems(root, (path) => this.host.expansion.isOpen(path));
    const stop = outlineTabStop(this.items, this.focused);
    this.applyTabStops(stop);

    if (heldRow !== undefined) {
      const row = this.rowElement(stop);
      // On the same row, the same button; on the row itself when that one is gone.
      const part = stop === heldRow && heldPart ? row?.querySelector<HTMLElement>(`[data-part="${heldPart}"]`) : null;
      (part ?? row)?.focus({ preventScroll: true });
    }
    this.scrollToShow();
  }

  private rowElement(key: string): HTMLElement | undefined {
    return [...this.body.querySelectorAll<HTMLElement>('.outline-row')].find((r) => r.dataset.path === key);
  }

  /** The row `stop` is the tree's Tab stop, with its buttons after it; no other row is one. */
  private applyTabStops(stop: string): void {
    for (const row of this.body.querySelectorAll<HTMLElement>('.outline-row')) {
      const at = row.dataset.path === stop ? 0 : -1;
      row.tabIndex = at;
      for (const button of row.querySelectorAll('button')) button.tabIndex = at;
    }
  }

  // --------------------------------------------------------------- keyboard

  private key(key: string, target: HTMLElement): boolean {
    const row = target.closest<HTMLElement>('.outline-row');
    if (!row || target.closest('.panel-edit')) return false;
    const id = row.dataset.path!;
    if (key === 'Enter' || key === ' ') {
      if (target !== row) return false; // a row's button presses itself
      const node = this.nodes.get(id);
      if (node && node.kind !== 'root') this.host.select(node); // what a click on the row does
      return true;
    }
    const action = rovingAction('tree', this.items, id, key);
    if (!action) return false;
    if (action.type === 'focus') this.rowElement(action.id)?.focus();
    else if (action.type !== 'stay') {
      this.host.expansion.toggle(this.nodes.get(action.id)!.path);
      this.rowElement(id)?.focus(); // from one of its buttons too: the row stays
      this.refresh();
    }
    return true;
  }

  /**
   * Brings one of the items at `paths` into view, the one listed first, after the next redraw: by
   * then Entity Info, above, has its new height. A collapsed or hidden panel is left as it is.
   */
  show(paths: readonly (readonly number[])[]): void {
    this.toShow = this.visible && !this.collapsed ? new Set(paths.map((path) => path.join('/'))) : null;
  }

  /** Scrolls the dock, and nothing else, by the least that puts the whole row inside it. */
  private scrollToShow(): void {
    const keys = this.toShow;
    const dock = this.element.parentElement;
    if (!keys || !dock) return;
    this.toShow = null;
    const row = [...this.body.querySelectorAll<HTMLElement>('.outline-row')].find((r) => keys.has(r.dataset.path!));
    if (!row) return;
    const at = row.getBoundingClientRect();
    const view = dock.getBoundingClientRect();
    if (at.top < view.top) dock.scrollTop -= Math.ceil(view.top - at.top);
    else if (at.bottom > view.bottom) dock.scrollTop += Math.ceil(at.bottom - view.bottom);
  }

  /** `position` and `of`: the node's place among those beside it. */
  private row(node: OutlineNode, depth: number, position: number, of: number): HTMLElement {
    const li = document.createElement('li');
    li.setAttribute('role', 'none');
    // The row is the tree item, so that the focus outline is around it, not around what is inside it.
    const line = document.createElement('div');
    line.className = 'outline-row';
    line.dataset.path = outlineKey(node.path);
    this.nodes.set(line.dataset.path, node);
    line.setAttribute('role', 'treeitem');
    line.setAttribute('aria-label', node.name);
    line.setAttribute('aria-level', String(depth + 1));
    line.setAttribute('aria-posinset', String(position));
    line.setAttribute('aria-setsize', String(of));
    line.style.paddingInlineStart = `${depth * 14}px`;
    line.classList.toggle('active', node.active);
    line.classList.toggle('on-context', node.onContext && !node.active);
    line.classList.toggle('selected', node.selected);
    line.setAttribute('aria-selected', String(node.selected));
    // A click on the row's own parts (not on a button or the name, which see to it themselves).
    line.addEventListener('click', (e) => {
      if (e.target === line || (e.target as Element).classList.contains('outline-icon')) releaseFocus(line);
    });

    // Only items below the root that hold something can close; the root is always open.
    const canClose = node.kind !== 'root' && node.children.length > 0;
    const open = this.host.expansion.isOpen(node.path);
    if (canClose) {
      line.setAttribute('aria-expanded', String(open));
      const toggle = this.button(open ? '▾' : '▸', open ? 'Collapse' : 'Expand', () => {
        this.host.expansion.toggle(node.path);
        this.refresh();
      });
      toggle.dataset.part = 'Expand';
      toggle.classList.add('outline-toggle');
      line.appendChild(toggle);
    } else {
      const space = document.createElement('span');
      space.className = 'outline-toggle';
      line.appendChild(space);
    }

    const icon = document.createElement('span');
    icon.className = 'outline-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = ICONS[node.kind];
    const name = document.createElement('span');
    name.className = 'outline-name';
    name.textContent = node.name;
    name.title = rowTitle(node);
    name.addEventListener('click', () => {
      releaseFocus(line); // a click with the mouse leaves the keys to the shortcuts
      // Selecting redraws the panels and can move the rows, so the double-click is not left to this row.
      onSecondClick(document, () => {
        // The second press focused whatever the redraw put under it, and no click reaches that.
        if (document.activeElement instanceof HTMLElement) releaseFocus(document.activeElement);
        this.host.enter(node);
      });
      if (node.kind !== 'root') this.host.select(node);
    });
    line.append(icon, name);

    if (node.kind !== 'root') line.append(...this.rowButtons(node, name));
    li.appendChild(line);
    if (node.children.length && open) {
      const ul = document.createElement('ul');
      ul.setAttribute('role', 'group');
      node.children.forEach((child, i) => ul.appendChild(this.row(child, depth + 1, i + 1, node.children.length)));
      li.appendChild(ul);
    }
    return li;
  }

  /** The buttons of a row below the root; `name` is the element Rename edits in place. */
  private rowButtons(node: OutlineNode, name: HTMLElement): HTMLButtonElement[] {
    // `part`: which of the row's buttons it is, whatever its sign says now.
    const part = (name: string, button: HTMLButtonElement) => {
      button.dataset.part = name;
      return button;
    };
    const rename = part(
      'Rename',
      this.button('✎', 'Rename', () => this.editText(name, node.name, (text) => this.host.rename(node, text))),
    );
    // A toggle's name stays, and its pressed state says which way it is.
    const visible = part(
      'Visible',
      this.button(
        svgIcon(node.hidden ? ICON_EYE_OFF : ICON_EYE),
        node.hidden ? 'Show' : 'Hide',
        () => this.host.toggleHidden(node),
        !node.hidden,
        'Visible',
      ),
    );
    if (node.kind === 'section') {
      const erase = part(
        'Delete',
        this.button('✕', 'Delete', () => this.host.erase(node)),
      );
      // Under a lock the plane is not changed; what is seen of it still can be.
      rename.disabled = erase.disabled = node.locked;
      const cut = part(
        'Cut',
        this.button(
          node.cutting ? '◪' : '□',
          node.cutting ? 'Deactivate' : 'Activate',
          () => this.host.toggleCut(node),
          node.cutting,
          'Cut',
        ),
      );
      return [rename, erase, visible, cut];
    }
    return [
      rename,
      part(
        'Explode',
        this.button('⛶', 'Explode (ungroup, keep the contents)', () => this.host.explode(node)),
      ),
      visible,
      part(
        'Locked',
        this.button(
          node.locked ? '🔒' : '🔓',
          node.locked ? 'Unlock' : 'Lock',
          () => this.host.toggleLocked(node),
          node.locked,
          'Locked',
        ),
      ),
    ];
  }

  // ------------------------------------------------------------------- drag

  private press(e: PointerEvent): void {
    if (e.button !== 0 || e.pointerType === 'touch' || this.drag) return;
    const handle = (e.target as Element).closest('.outline-name, .outline-icon');
    const row = handle?.closest<HTMLElement>('.outline-row');
    const from = row ? pathOf(row) : [];
    // The Model row and section planes stay where they are.
    if (!row || !from.length || this.nodes.get(row.dataset.path!)?.kind === 'section') return;
    const stop = new AbortController();
    const drag: Drag = {
      from,
      name: row.querySelector('.outline-name')?.textContent ?? '',
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      label: null,
      target: null,
      scrollFrame: 0,
      stop,
    };
    this.drag = drag;
    const { signal } = stop;
    const mine = (event: PointerEvent) => event.pointerId === drag.pointerId;
    document.addEventListener('pointermove', (event) => mine(event) && this.dragTo(event), { signal });
    document.addEventListener('pointerup', (event) => mine(event) && this.release(), { signal });
    document.addEventListener('pointercancel', (event) => mine(event) && this.endDrag(), { signal });
    this.body.addEventListener('lostpointercapture', () => this.endDrag(), { signal });
    // Before the app's own key handling, so Escape cancels the drag and does nothing else.
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape' || !drag.label) return;
        event.preventDefault();
        event.stopPropagation();
        this.endDrag();
        swallowNextClick(true);
      },
      { signal, capture: true },
    );
  }

  private dragTo(e: PointerEvent): void {
    const drag = this.drag!;
    if (!drag.label) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG_THRESHOLD) return;
      drag.label = document.createElement('div');
      drag.label.className = 'outline-drag-label';
      drag.label.textContent = drag.name;
      document.body.appendChild(drag.label);
      this.body.setPointerCapture(drag.pointerId);
      this.scrollAtEdges();
    }
    drag.x = e.clientX;
    drag.y = e.clientY;
    drag.label.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 8}px)`;
    this.markTarget();
  }

  /** Marks the row under the pointer as one that can take the item, or as one that cannot. */
  private markTarget(): void {
    const drag = this.drag!;
    this.clearMarks();
    const row = document.elementFromPoint(drag.x, drag.y)?.closest<HTMLElement>('.outline-row');
    drag.target = null;
    if (!row || !this.body.contains(row)) return;
    const to = pathOf(row);
    const ok = this.host.canMove(drag.from, to);
    row.classList.add(ok ? 'drop-ok' : 'drop-no');
    this.body.classList.add(ok ? 'drag-ok' : 'drag-no');
    if (ok) drag.target = to;
  }

  private clearMarks(): void {
    for (const row of this.body.querySelectorAll('.drop-ok, .drop-no')) row.classList.remove('drop-ok', 'drop-no');
    this.body.classList.remove('drag-ok', 'drag-no');
  }

  /** While dragging near the top or bottom of the dock, scrolls it, also with the pointer still. */
  private scrollAtEdges(): void {
    const drag = this.drag;
    if (!drag) return;
    const dock = this.element.parentElement!;
    const box = dock.getBoundingClientRect();
    const zone = this.body.querySelector('.outline-row')?.getBoundingClientRect().height ?? 28;
    if (drag.x >= box.left && drag.x <= box.right) {
      const step = drag.y < box.top + zone ? -8 : drag.y > box.bottom - zone ? 8 : 0;
      const before = dock.scrollTop;
      dock.scrollTop += step;
      if (dock.scrollTop !== before) this.markTarget(); // another row is under the pointer now
    }
    drag.scrollFrame = requestAnimationFrame(() => this.scrollAtEdges());
  }

  private release(): void {
    const drag = this.drag!;
    const { from, target, label } = drag;
    this.endDrag();
    if (!label) return; // never became a drag: the click goes on as usual
    swallowNextClick(false);
    if (target) this.host.move(from, target);
  }

  private endDrag(): void {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    // The press focused the row it started on: after a drag the keys go back to the shortcuts.
    const active = document.activeElement;
    if (drag.label && active instanceof HTMLElement && this.body.contains(active)) releaseFocus(active);
    drag.stop.abort();
    cancelAnimationFrame(drag.scrollFrame);
    drag.label?.remove();
    this.clearMarks();
    if (this.body.hasPointerCapture(drag.pointerId)) this.body.releasePointerCapture(drag.pointerId);
  }
}

/** What each kind of row shows before its name. */
const ICONS: Record<OutlineNode['kind'], string> = { root: '▦', group: '▣', instance: '◈', section: '▱' };

function rowTitle(node: OutlineNode): string {
  if (node.kind === 'root') return 'Edit the model';
  if (node.kind !== 'section') return 'Click to select, double-click to edit';
  return node.locked ? 'Section plane in a locked group or component' : 'Section plane: click to select';
}

const pathOf = (row: HTMLElement) => (row.dataset.path ? row.dataset.path.split('/').map(Number) : []);

/**
 * The release that ends a drag can still make a click on what is under the pointer: keeps it from
 * acting. After a release the click follows at once; after Escape it comes when the button is let go.
 */
function swallowNextClick(onRelease: boolean): void {
  const stop = new AbortController();
  const remove = () => setTimeout(() => stop.abort());
  window.addEventListener(
    'click',
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      stop.abort();
    },
    { capture: true, signal: stop.signal },
  );
  if (onRelease) window.addEventListener('pointerup', remove, { once: true, signal: stop.signal });
  else remove();
}
