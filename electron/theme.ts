import { type ThemeSource, isThemeSource } from '../src/app/Theme';

/**
 * The desktop window's side of the theme: Electron's `nativeTheme` colours the native menus and, where the
 * system draws it, the title bar; the window's background shows before the page has drawn.
 */

/** The window's background in each theme: the page's `--bg` (tests/desktopShell.test.ts). */
export const WINDOW_BACKGROUND = Object.freeze({ light: '#f4f5f7', dark: '#15181e' });

export function windowBackground(dark: boolean): string {
  return dark ? WINDOW_BACKGROUND.dark : WINDOW_BACKGROUND.light;
}

/** The parts of Electron the theme sets, so that tests can fake them. */
export interface NativeTheme {
  themeSource: ThemeSource;
  readonly shouldUseDarkColors: boolean;
}
export interface ThemedWindow {
  setBackgroundColor(color: string): void;
}

/** The page's theme choice as it arrived over the bridge: only the three are accepted. */
export function parseThemeSource(value: unknown): ThemeSource {
  if (!isThemeSource(value)) throw new Error('Expected a theme: system, light or dark');
  return value;
}

export function applyThemeSource(native: NativeTheme, window: ThemedWindow, source: ThemeSource): void {
  native.themeSource = source;
  window.setBackgroundColor(windowBackground(native.shouldUseDarkColors));
}
