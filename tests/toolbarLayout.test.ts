import { describe, expect, it } from 'vitest';
import { ToolbarLayout, visibleSeparators } from '../src/app/ToolbarLayout';
import { MemoryPlatform } from '../src/io/platform/MemoryPlatform';
import { createTools } from '../src/tools/catalog';

const IDS = Object.values(createTools())
  .flat()
  .map((t) => t.id);
const KEY = 'boxelino.toolbarHidden';
const shown = (layout: ToolbarLayout) => IDS.filter((id) => layout.isShown(id));

describe('toolbar layout', () => {
  it('shows all 24 tools on first start', () => {
    expect(IDS).toHaveLength(24);
    expect(shown(new ToolbarLayout(new MemoryPlatform().prefs, IDS))).toEqual(IDS);
  });

  it('hides and shows a tool, and remembers it through the platform (Reload)', () => {
    const { prefs } = new MemoryPlatform();
    const layout = new ToolbarLayout(prefs, IDS);
    layout.setShown('offset', false);
    layout.setShown('followMe', false);
    expect(layout.isShown('offset')).toBe(false);
    expect(JSON.parse(prefs.get(KEY)!)).toEqual(['offset', 'followMe']);

    const reloaded = new ToolbarLayout(prefs, IDS);
    expect(IDS.filter((id) => !reloaded.isShown(id))).toEqual(['offset', 'followMe']);
    reloaded.setShown('offset', true);
    expect(JSON.parse(prefs.get(KEY)!)).toEqual(['followMe']);
  });

  it('keeps hiding the Sweep button a person hid under its earlier name (stored id followMe)', () => {
    const { prefs } = new MemoryPlatform();
    prefs.set(KEY, '["followMe"]');
    const tools = Object.values(createTools()).flat();
    const sweep = tools.find((t) => t.label === 'Sweep')!;
    const layout = new ToolbarLayout(prefs, IDS);
    expect(sweep.id).toBe('followMe');
    expect(layout.isShown(sweep.id)).toBe(false);
    expect(tools.filter((t) => !layout.isShown(t.id)).map((t) => t.label)).toEqual(['Sweep']);
  });

  it('never hides Select, whether asked to or stored (Select cannot be hidden)', () => {
    const { prefs } = new MemoryPlatform();
    const layout = new ToolbarLayout(prefs, IDS);
    layout.setShown('select', false);
    expect(layout.isShown('select')).toBe(true);
    expect(layout.canHide('select')).toBe(false);
    prefs.set(KEY, '["select","line"]');
    const stored = new ToolbarLayout(prefs, IDS);
    expect(stored.isShown('select')).toBe(true);
    expect(stored.isShown('line')).toBe(false);
  });

  it('ignores a remembered tool that no longer exists', () => {
    const { prefs } = new MemoryPlatform();
    prefs.set(KEY, '["gone","polygon"]');
    const layout = new ToolbarLayout(prefs, IDS);
    expect(IDS.filter((id) => !layout.isShown(id))).toEqual(['polygon']);
    layout.setShown('arc', false);
    expect(JSON.parse(prefs.get(KEY)!)).toEqual(['polygon', 'arc']);
  });

  it.each(['not json', '["line"', '{"line":true}', '"line"', '7', 'null', '["line",3]', ''])(
    'shows every tool when the stored value is %j (Damaged setting)',
    (value) => {
      const { prefs } = new MemoryPlatform();
      prefs.set(KEY, value);
      expect(shown(new ToolbarLayout(prefs, IDS))).toEqual(IDS);
    },
  );

  it('works without storage, and when storage throws', () => {
    const broken = {
      get: (): string | null => {
        throw new Error('blocked');
      },
      set: () => {
        throw new Error('full');
      },
    };
    for (const prefs of [null, broken]) {
      const layout = new ToolbarLayout(prefs, IDS);
      expect(shown(layout)).toEqual(IDS);
      layout.setShown('line', false);
      expect(layout.isShown('line')).toBe(false);
    }
  });

  it('shows every tool again on reset (Reset)', () => {
    const { prefs } = new MemoryPlatform();
    const layout = new ToolbarLayout(prefs, IDS);
    for (const id of ['line', 'arc', 'zoom']) layout.setShown(id, false);
    layout.reset();
    expect(shown(layout)).toEqual(IDS);
    expect(JSON.parse(prefs.get(KEY)!)).toEqual([]);
  });

  it('tells its listeners once per change, and not when nothing changes', () => {
    const layout = new ToolbarLayout(new MemoryPlatform().prefs, IDS);
    let first = 0;
    let second = 0;
    layout.onChange(() => first++);
    layout.onChange(() => second++);
    layout.reset(); // nothing hidden
    layout.setShown('line', true); // already shown
    layout.setShown('select', false);
    layout.setShown('gone', false);
    expect(first).toBe(0);
    layout.setShown('line', false);
    layout.setShown('line', false);
    expect(first).toBe(1);
    layout.setShown('arc', false);
    layout.reset();
    expect(first).toBe(3);
    expect(second).toBe(3);
  });
});

describe('separators between palette groups', () => {
  const T = true;
  const F = false;

  it.each([
    [
      [T, T, T],
      [T, T],
    ],
    [
      [F, T, T],
      [F, T],
    ], // none before the first shown group
    [
      [T, T, F],
      [T, F],
    ], // none after the last
    [
      [T, F, T],
      [F, T],
    ], // one across a hidden group
    [
      [T, F, F, F, T],
      [F, F, F, T],
    ], // and across any number of them
    [
      [F, F, T, F, T, F],
      [F, F, F, T, F],
    ],
    [
      [F, T, F],
      [F, F],
    ], // none when only one group is shown
    [
      [T, F, F],
      [F, F],
    ],
    [
      [F, F, F],
      [F, F],
    ],
    [[T], []],
    [[], []],
  ])('for groups %j shows %j', (groups, separators) => {
    expect(visibleSeparators(groups)).toEqual(separators);
  });
});
