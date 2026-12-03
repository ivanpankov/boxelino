import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Colours come from the theme: renderers and tools ask for a role, so no file under src/render or
 * src/tools names a colour value but the theme module. Pointer artwork is drawn by the browser
 * outside the viewport and keeps its own colours. Material presets, importers and exporters, which
 * hold model colours and file magic numbers, are in src/core and src/io.
 */
const THEME_MODULE = 'src/render/theme.ts';
const POINTER_ARTWORK = /Cursor\.ts$/;

/** `0xrrggbb`, `0xaarrggbb`, `#rgb`, `#rrggbb` or `#rrggbbaa`, and CSS colour functions. */
const LITERAL = /\b0x(?:[0-9a-f]{8}|[0-9a-f]{6})\b|#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgba?|hsla?)\(/gi;

const root = join(__dirname, '..');
const files = (folder: string): string[] =>
  readdirSync(join(root, folder)).flatMap((name) => {
    const path = `${folder}/${name}`;
    return statSync(join(root, path)).isDirectory() ? files(path) : path.endsWith('.ts') ? [path] : [];
  });

/** The code without its comments, which may name colours. */
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const literalsIn = (source: string): string[] => code(source).match(LITERAL) ?? [];

describe('colour literals', () => {
  const checked = [...files('src/render'), ...files('src/tools')].filter(
    (path) => path !== THEME_MODULE && !POINTER_ARTWORK.test(path),
  );

  it('are found in each form, and not in comments or shader directives', () => {
    expect(literalsIn("a(0x1a2b3c); b('#fff'); c('#1A2B3C'); d('rgba(0, 0, 0, 1)')")).toEqual([
      '0x1a2b3c',
      '#fff',
      '#1A2B3C',
      'rgba(',
    ]);
    expect(literalsIn('// 0x1a2b3c\n/* #fff */\n#include <common>\n#define X 1\nflags & 0xff')).toEqual([]);
    expect(literalsIn(readFileSync(join(root, THEME_MODULE), 'utf8')).length).toBeGreaterThan(30);
  });

  it('are nowhere in src/render and src/tools but in the theme module', () => {
    expect(checked.length).toBeGreaterThan(40);
    expect(checked.filter((path) => literalsIn(readFileSync(join(root, path), 'utf8')).length)).toEqual([]);
  });
});
