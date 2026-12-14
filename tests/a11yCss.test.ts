import { describe, expect, it } from 'vitest';
import { DARK, LIGHT } from '../src/render/theme';
import { contrast } from './colorMath';
import { RULES, rulesFor } from './cssRules';

/** The accessibility rules of the stylesheet, which Node cannot render. */

const tokens = (selector: string) => rulesFor(selector)[0]!.declarations;
const light = tokens(':root');
const dark = new Map([...light, ...tokens(":root[data-theme='dark']")]);

/** A token's colour, following one `var(--other)`. */
function color(theme: Map<string, string>, name: string): number {
  const value = theme.get(name)!;
  const other = /^var\((--[\w-]+)\)$/.exec(value);
  if (other) return color(theme, other[1]!);
  expect(value, name).toMatch(/^#[0-9a-f]{6}$/i);
  return parseInt(value.slice(1), 16);
}

describe('visible keyboard focus', () => {
  it('has one global focus outline in the focus colour', () => {
    const [rule] = rulesFor(':focus-visible');
    expect(rule!.declarations.get('outline')).toBe('2px solid var(--focus)');
    expect(rule!.declarations.get('outline-offset')).toBe('2px');
  });

  it('takes no outline away but from the canvas, which takes no focus', () => {
    const removed = RULES.filter((r) => /^(none|0)\b/.test(r.declarations.get('outline') ?? ''));
    expect(removed.map((r) => r.selectors.join())).toEqual(['.viewport-canvas']);
  });

  it('draws no other focus outline of its own for a component', () => {
    const own = RULES.filter(
      (r) => !r.within.length && r.selectors.some((s) => s.includes(':focus')) && r.declarations.has('outline'),
    );
    expect(own.map((r) => r.selectors.join())).toEqual([':focus-visible']);
  });

  it.each([
    ['light', light, LIGHT],
    ['dark', dark, DARK],
  ])('reaches 3:1 against the panel, the page and the sky in the %s theme', (_name, theme, palette) => {
    const focus = color(theme, '--focus');
    for (const surface of ['--panel', '--bg'])
      expect(contrast(focus, color(theme, surface)), surface).toBeGreaterThanOrEqual(3);
    // The view cube and the scene tabs sit on the viewport.
    for (const surface of [palette.skyHorizon, palette.groundHorizon])
      expect(contrast(focus, surface)).toBeGreaterThanOrEqual(3);
  });
});

describe('reduced motion', () => {
  const NO_PREFERENCE = ['@media (prefers-reduced-motion: no-preference)'];
  const REDUCE = ['@media (prefers-reduced-motion: reduce)'];
  const MOVES = /^(animation|transition|scroll-behavior)/;

  it('keeps every animation and transition for those who did not ask for less (no part moves)', () => {
    const moving = RULES.filter((r) => [...r.declarations.keys()].some((property) => MOVES.test(property)));
    expect(moving.length).toBeGreaterThan(0);
    for (const rule of moving) expect(rule.within, rule.selectors.join()).toEqual(NO_PREFERENCE);
  });

  it('shakes a rejected value and blinks the caret only then', () => {
    expect(rulesFor('.vcb.rejected', NO_PREFERENCE)[0]!.declarations.get('animation')).toContain('reject');
    expect(rulesFor('.vcb.typing .vcb-value::after', NO_PREFERENCE)[0]!.declarations.get('animation')).toContain(
      'blink',
    );
  });

  it('marks a rejected value in the danger colour, without moving (Bad value with reduced motion)', () => {
    const rules = RULES.filter((r) => r.within.join() === REDUCE.join());
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules)
      for (const property of rule.declarations.keys())
        expect(property).not.toMatch(/^(animation|transition|transform)/);
    const mark = rulesFor('.vcb.rejected', REDUCE)[0]!.declarations;
    expect(mark.get('border-color')).toBe('var(--danger)');
    expect(mark.get('background')).toContain('var(--danger)');
  });
});

describe('forced colours (Windows high contrast)', () => {
  const FORCED = ['@media (forced-colors: active)'];
  const forced = RULES.filter((r) => r.within.join() === FORCED.join());
  const ruleWith = (selector: string) => {
    const found = forced.filter((r) => r.selectors.includes(selector));
    expect(found.length, selector).toBeGreaterThan(0);
    return new Map(found.flatMap((r) => [...r.declarations]));
  };

  it('borders buttons and panels, whose backgrounds go', () => {
    for (const selector of ['button:not(.viewcube button, .swatch)', '.panel', '.dialog', '.menu-dropdown'])
      expect(ruleWith(selector).get('border'), selector).toBe('1px solid ButtonText');
  });

  const STATES = [
    '.tool-button.active',
    '.bar-button.active',
    '.scene-tab.active',
    '.panel-button.active',
    '.panel-chips .panel-button.active',
    '.outline-row.selected',
  ];

  it('marks pressed and selected things in the highlight colour, as set here (Pressed tool in forced colours)', () => {
    for (const selector of STATES) {
      const declarations = ruleWith(selector);
      expect(declarations.get('background'), selector).toBe('Highlight');
      expect(declarations.get('color'), selector).toBe('HighlightText');
      expect(declarations.get('border-color'), selector).toBe('Highlight');
      // Without this the system paints a plate behind the text, in the page's colour.
      expect(declarations.get('forced-color-adjust'), selector).toBe('none');
    }
  });

  it('adds an outline to them, so that they do not depend on a background, and leaves focus its own', () => {
    for (const selector of STATES) {
      const outline = ruleWith(`${selector}:not(:focus-visible)`);
      expect(outline.get('outline'), selector).toBe('1px solid HighlightText');
    }
    expect(ruleWith(':focus-visible').get('outline-color')).toBe('Highlight');
    expect(ruleWith('.swatch.current:not(:focus-visible)').get('outline')).toContain('Highlight');
    expect(ruleWith('.outline-row.active').get('border-left')).toContain('Highlight');
  });

  it('lets material swatches and the view cube keep their colours', () => {
    for (const selector of ['.swatch', '.viewcube'])
      expect(ruleWith(selector).get('forced-color-adjust'), selector).toBe('none');
  });

  it('uses system colours only', () => {
    for (const rule of forced)
      for (const [property, value] of rule.declarations)
        expect(value, `${rule.selectors.join()} ${property}`).not.toMatch(/#[0-9a-f]{3}|var\(|rgb/i);
  });
});

describe('UI scale', () => {
  const zoomed = RULES.filter((r) => r.declarations.has('zoom'));

  it('zooms exactly the interface areas of the design, and never the viewport (200 % in a small window)', () => {
    expect(zoomed).toHaveLength(1);
    expect(zoomed[0]!.declarations.get('zoom')).toBe('var(--ui-scale)');
    expect(zoomed[0]!.selectors).toEqual([
      '.menubar',
      '.viewbar',
      '.modifierbar',
      '.toolbar',
      '.statusbar',
      '.dock > *',
      '.assistant > :not(.assistant-resize)',
      '.dialog',
      '.viewcube',
    ]);
    expect(zoomed[0]!.selectors.join()).not.toMatch(/\.viewport\b|canvas|overlay|dimension-label|#app\b/);
    expect(light.get('--ui-scale')).toBe('1');
  });

  it('keeps Outliner names from being squeezed away, and the assistant pane in its own place', () => {
    expect(rulesFor('.outline-name')[0]!.declarations.get('min-width')).toBe('4em');
    expect(rulesFor('.assistant')[0]!.declarations.get('overflow')).toBe('hidden auto');
  });

  it('sizes what is measured against the window by the scale too, so that it stays inside', () => {
    const sized = RULES.filter((r) =>
      r.selectors.some((s) => /^\.(dialog|dialog-wide|menu-dropdown)$/.test(s) || s === '.assistant-input textarea'),
    );
    const viewportSized = sized.flatMap((r) => [...r.declarations.values()].filter((v) => /\d(vw|vh)\b/.test(v)));
    expect(viewportSized.length).toBeGreaterThanOrEqual(4);
    for (const value of viewportSized) expect(value).toContain('/ var(--ui-scale)');
    expect(rulesFor('.scene-tabs')[0]!.declarations.get('right')).toContain('var(--ui-scale)');
  });
});
