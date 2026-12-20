import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DARK, LIGHT, type ViewportPalette } from '../src/render/theme';
import { contrast } from './colorMath';

/** The interface's side of the themes: the tokens in style.css. */
const css = readFileSync(join(__dirname, '../src/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations of the first rule whose selector is exactly `selector`, at or after `from`. */
function declarations(selector: string, from = 0): Map<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|[}{])\\s*${escaped}\\s*\\{([^{}]*)\\}`).exec(css.slice(from));
  if (!match) throw new Error(`No rule ${selector}`);
  return new Map(
    match[1]!
      .split(';')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()]),
  );
}

const media = css.indexOf('@media (prefers-color-scheme: dark)');
const light = declarations(':root');
const systemDark = declarations(":root:not([data-theme='light'])", media);
const chosenDark = declarations(":root[data-theme='dark']");

const hex = (tokens: Map<string, string>, name: string): number => {
  const value = tokens.get(name);
  if (!value || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`${name} is not a #rrggbb colour: ${value}`);
  return parseInt(value.slice(1), 16);
};

const THEMES: [string, Map<string, string>, Readonly<ViewportPalette>][] = [
  ['light', light, LIGHT],
  ['dark', new Map([...light, ...chosenDark]), DARK],
];

describe('theme tokens in style.css', () => {
  it('are dark both with Dark chosen and with a dark system unless Light is chosen, with the same values', () => {
    expect(media).toBeGreaterThan(0);
    expect(Object.fromEntries(systemDark)).toEqual(Object.fromEntries(chosenDark));
    expect(light.get('color-scheme')).toBe('light');
    expect(chosenDark.get('color-scheme')).toBe('dark');
  });

  it('give every colour token of the light theme a dark value', () => {
    const colors = [...light].filter(([, value]) => value.startsWith('#')).map(([name]) => name);
    expect(colors.filter((name) => !chosenDark.has(name))).toEqual([]);
  });

  describe.each(THEMES)('in the %s theme', (_name, tokens, palette) => {
    it('repeat the axis and accent colours of the viewport palette', () => {
      expect([hex(tokens, '--axis-x'), hex(tokens, '--axis-y'), hex(tokens, '--axis-z')]).toEqual([
        palette.axisX,
        palette.axisY,
        palette.axisZ,
      ]);
      expect(hex(tokens, '--accent')).toBe(palette.selectionSpace);
    });

    it('give interface text 4.5:1 or more on what it sits on (Contrast targets, Muted text)', () => {
      const pairs: [string, string][] = [
        ...['--text', '--text-secondary', '--muted', '--success', '--danger'].flatMap((text): [string, string][] => [
          [text, '--bg'],
          [text, '--panel'],
        ]),
        ['--text', '--accent-soft'],
        ['--text', '--control-bg'],
        ['--accent-text', '--accent-soft'],
        ['--accent-text', '--panel'],
        ['--on-accent', '--accent'],
        ['--vc-label', '--vc-face'],
        ['--vc-label', '--vc-hover'],
      ];
      for (const [text, background] of pairs)
        expect(contrast(hex(tokens, text), hex(tokens, background)), `${text} on ${background}`).toBeGreaterThanOrEqual(
          4.5,
        );
    });
  });

  /** Every rule for the view cube (classes starting `.vc-` or `.viewcube`), with its body. */
  const viewCube = [...css.matchAll(/([^{}]*\.(?:vc-|viewcube)[^{}]*)\{([^{}]*)\}/g)].map(
    (m) => [m[1]!.trim(), m[2]!] as const,
  );

  it('leave no fixed colour in the view cube rules', () => {
    expect(viewCube.length).toBeGreaterThan(10);
    const fixed = viewCube.filter(([, body]) => /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i.test(body));
    expect(fixed.map(([selector]) => selector)).toEqual([]);
  });

  it("colour the view cube's axis edges with the axis tokens (View cube matches the axes)", () => {
    const edges = (selector: string) => Object.fromEntries(declarations(selector));
    expect(edges('.vc-face-front')).toEqual({
      'border-left-color': 'var(--axis-z)',
      'border-bottom-color': 'var(--axis-x)',
    });
    expect(edges('.vc-face-bottom')).toEqual({
      'border-top-color': 'var(--axis-x)',
      'border-left-color': 'var(--axis-y)',
    });
    expect(edges('.vc-face-left')).toEqual({
      'border-right-color': 'var(--axis-z)',
      'border-bottom-color': 'var(--axis-y)',
    });
  });

  it('leave no fixed colour outside the token blocks, but for shadows and the transparency checkerboard', () => {
    const rules = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)]
      .map((m) => [m[1]!.trim(), m[2]!] as const)
      .filter(([selector]) => !selector.startsWith(':root'));
    const fixed = rules.flatMap(([selector, body]) =>
      body
        .split(';')
        .filter((line) => /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i.test(line))
        .filter((line) => !/^\s*box-shadow\s*:/.test(line) && !/\.(checklist-)?swatch$/.test(selector))
        .filter(() => !selector.endsWith('::backdrop'))
        .map((line) => `${selector}: ${line.trim()}`),
    );
    expect(fixed).toEqual([]);
  });
});
