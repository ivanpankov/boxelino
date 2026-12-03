/**
 * Which Outliner items are open. Items are known by their path, the group and instance ids from the
 * root, so two instances of one component open separately. Anything not opened is closed; the root is
 * always open. Not saved and not an undo step.
 */
export class OutlineExpansion {
  private readonly open = new Set<string>();
  private context: readonly number[] = [];

  isOpen(path: readonly number[]): boolean {
    return path.length === 0 || this.open.has(key(path));
  }

  toggle(path: readonly number[]): void {
    if (path.length === 0) return;
    const k = key(path);
    if (!this.open.delete(k)) this.open.add(k);
  }

  /** Opens the item at `path` and every item above it. */
  openPath(path: readonly number[]): void {
    for (let n = 1; n <= path.length; n++) this.open.add(key(path.slice(0, n)));
  }

  /**
   * The edit context changed. Entering opens the way to it. Leaving (a path above the previous
   * one) opens nothing, so items the person closed while inside stay closed.
   */
  contextChanged(path: readonly number[]): void {
    const leaving = path.length < this.context.length && path.every((id, i) => id === this.context[i]);
    this.context = [...path];
    if (!leaving) this.openPath(path);
  }

  /** Another document: everything closes. Its ids may repeat this one's. */
  clear(): void {
    this.open.clear();
    this.context = [];
  }
}

const key = (path: readonly number[]) => path.join('/');
