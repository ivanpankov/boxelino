import { PALETTES, type ThemeName, type ViewportPalette } from '../render/theme';

/** The person's choice: follow the operating system, or one theme always. */
export const THEME_SOURCES = ['system', 'light', 'dark'] as const;
export type ThemeSource = (typeof THEME_SOURCES)[number];

export const THEME_LABELS: Readonly<Record<ThemeSource, string>> = Object.freeze({
  system: 'System',
  light: 'Light',
  dark: 'Dark',
});

const KEY = 'boxelino.theme';
/** What the operating system asks for. */
export const DARK_QUERY = '(prefers-color-scheme: dark)';

interface Prefs {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/** The part of a `MediaQueryList` the theme uses, so tests can fake it. */
export interface SchemeQuery {
  readonly matches: boolean;
  addEventListener(type: 'change', listener: () => void): void;
}

export interface ThemeEnvironment {
  /** `window.matchMedia`; without it, System is light. */
  matchMedia?: (query: string) => SchemeQuery;
  /**
   * `<html>`: it carries `data-theme` while Light or Dark is chosen, which picks the stylesheet's
   * tokens. With System the stylesheet follows the operating system by itself.
   */
  root?: { setAttribute(name: string, value: string): void; removeAttribute(name: string): void };
  /** The platform: a desktop one themes its window to match (`Platform.setTheme`). */
  host?: { setTheme?(source: ThemeSource): void };
}

/**
 * The theme in use: the stored choice, resolved against the operating system's setting, which it
 * follows while the app runs. It changes colours only: never the model, the undo history or the file.
 */
export class Theme {
  private chosen: ThemeSource = 'system';
  private readonly query: SchemeQuery | null;
  private readonly listeners = new Set<() => void>();
  private shown: ThemeName;

  private readonly root: ThemeEnvironment['root'];
  private readonly host: ThemeEnvironment['host'];

  constructor(
    private readonly prefs: Prefs | null = null,
    environment: ThemeEnvironment = {},
  ) {
    this.root = environment.root;
    this.host = environment.host;
    try {
      const saved = prefs?.get(KEY);
      if (isThemeSource(saved)) this.chosen = saved;
    } catch {
      /* unavailable storage: the default */
    }
    this.query = environment.matchMedia?.(DARK_QUERY) ?? null;
    this.shown = this.resolve();
    this.announce();
    this.query?.addEventListener('change', () => {
      const next = this.resolve();
      if (next === this.shown) return;
      this.shown = next;
      this.notify();
    });
  }

  get source(): ThemeSource {
    return this.chosen;
  }

  get resolved(): ThemeName {
    return this.shown;
  }

  get palette(): Readonly<ViewportPalette> {
    return PALETTES[this.shown];
  }

  set(source: ThemeSource): void {
    if (source === this.chosen) return;
    this.chosen = source;
    try {
      this.prefs?.set(KEY, source);
    } catch {
      /* storage unavailable: the choice lasts for this session */
    }
    this.shown = this.resolve();
    this.announce();
    this.notify();
  }

  /** Called when the choice changes, or the theme it resolves to. */
  onChange(listener: () => void): void {
    this.listeners.add(listener);
  }

  /** Tells the page's stylesheet and the host window the choice. */
  private announce(): void {
    this.host?.setTheme?.(this.chosen);
    if (this.chosen === 'system') this.root?.removeAttribute('data-theme');
    else this.root?.setAttribute('data-theme', this.chosen);
  }

  private resolve(): ThemeName {
    if (this.chosen !== 'system') return this.chosen;
    return this.query?.matches ? 'dark' : 'light';
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

export function isThemeSource(value: unknown): value is ThemeSource {
  return (THEME_SOURCES as readonly unknown[]).includes(value);
}
