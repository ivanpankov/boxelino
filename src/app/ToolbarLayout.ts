const KEY = 'boxelino.toolbarHidden';

/** The tool whose button is always on the palette, so that the palette is never empty. */
export const ALWAYS_SHOWN = 'select';

interface Prefs {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/**
 * Which tool buttons the palette shows. Only the hidden ids are remembered, so a tool added later is
 * shown. Hiding a button takes nothing else from the tool: the keymap, the menus and the shortcut
 * sheet do not ask here. Remembered through the platform.
 */
export class ToolbarLayout {
  private readonly hidden = new Set<string>();
  private readonly listeners: (() => void)[] = [];

  constructor(
    private readonly prefs: Prefs | null,
    private readonly toolIds: readonly string[],
  ) {
    for (const id of this.saved()) if (this.canHide(id)) this.hidden.add(id);
  }

  /** The remembered ids; none when storage cannot be read or holds something else. */
  private saved(): string[] {
    try {
      const value: unknown = JSON.parse(this.prefs?.get(KEY) ?? '[]');
      return Array.isArray(value) && value.every((id) => typeof id === 'string') ? value : [];
    } catch {
      return [];
    }
  }

  canHide(id: string): boolean {
    return id !== ALWAYS_SHOWN && this.toolIds.includes(id);
  }

  isShown(id: string): boolean {
    return !this.hidden.has(id);
  }

  setShown(id: string, shown: boolean): void {
    if (shown === this.isShown(id) || !this.canHide(id)) return;
    if (shown) this.hidden.delete(id);
    else this.hidden.add(id);
    this.changed();
  }

  /** Shows every tool again. */
  reset(): void {
    if (!this.hidden.size) return;
    this.hidden.clear();
    this.changed();
  }

  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  private changed(): void {
    try {
      this.prefs?.set(KEY, JSON.stringify([...this.hidden]));
    } catch {
      /* storage unavailable: the choice lasts for this session */
    }
    for (const listener of this.listeners) listener();
  }
}

/**
 * Whether to show each separator between palette groups: element `i` is the one above group
 * `i + 1`. A separator stands before every shown group but the first, so hidden groups leave no
 * double line and no line at either end.
 */
export function visibleSeparators(groupsShown: boolean[]): boolean[] {
  let above = false;
  return groupsShown
    .map((shown) => {
      const separator = shown && above;
      above ||= shown;
      return separator;
    })
    .slice(1);
}
