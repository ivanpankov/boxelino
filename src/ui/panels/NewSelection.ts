/**
 * Which groups and instances have just become selected. They are known by their paths, because the
 * same id exists in more than one container. Keeps no DOM.
 */
export class NewSelection {
  private selected = new Set<string>();

  /** Takes what is selected now and returns the paths that were not selected before. */
  added(paths: readonly (readonly number[])[]): number[][] {
    const before = this.selected;
    this.selected = new Set(paths.map((path) => path.join('/')));
    return paths.filter((path) => !before.has(path.join('/'))).map((path) => [...path]);
  }
}
