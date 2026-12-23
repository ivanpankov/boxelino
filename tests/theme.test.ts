import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Document } from '../src/app/Document';
import { DARK_QUERY, type SchemeQuery, Theme } from '../src/app/Theme';
import { History } from '../src/commands/History';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { MemoryPlatform } from '../src/io/platform/MemoryPlatform';
import { AXIS_ROLES, DARK, LIGHT, PALETTES, type SpaceRole, type ViewportPalette } from '../src/render/theme';
import { contrast, deuteranopiaDistance, luminance } from './colorMath';

const THEMES = Object.entries(PALETTES) as [keyof typeof PALETTES, Readonly<ViewportPalette>][];
/** The surfaces a marker or line must show on. */
const SURFACES = [0xffffff, 0x000000, 0x808080];
/** The roles a line drawn in space has as its core. */
const LINE_ROLES: SpaceRole[] = ['ink', 'guide', 'selectionSpace', 'sectionPlane', 'parallel', 'snapOn', ...AXIS_ROLES];

/** The roles a snap marker or grip is filled or stroked with. */
const MARKER_ROLES: SpaceRole[] = [
  'ink',
  'guide',
  'selectionSpace',
  'target',
  'snapPoint',
  'snapOn',
  'free',
  ...AXIS_ROLES,
];

describe.each(THEMES)('the %s palette', (_name, palette) => {
  it('draws every edge colour at 3:1 or more on the default face (Contrast targets)', () => {
    for (const role of ['edge', 'selection', 'hover', 'danger', 'hidden'] as const)
      expect(contrast(palette[role], palette.faceFront), role).toBeGreaterThanOrEqual(3);
  });

  it('keeps hover lighter than selection', () => {
    expect(luminance(palette.hover)).toBeGreaterThan(luminance(palette.selection));
  });

  it('draws the axes at 3:1 or more on the sky and the ground at the horizon (Dark sky and ground)', () => {
    for (const role of AXIS_ROLES)
      for (const surface of ['skyHorizon', 'groundHorizon'] as const)
        expect(contrast(palette[role], palette[surface]), `${role} on ${surface}`).toBeGreaterThanOrEqual(3);
  });

  it('draws loose edges, ink, at 3:1 or more on the sky and the ground', () => {
    for (const surface of ['skyHorizon', 'groundHorizon'] as const)
      expect(contrast(palette.loose, palette[surface]), surface).toBeGreaterThanOrEqual(3);
  });

  it('gives every line in space a core or a halo at 3:1 on white, black and mid-grey', () => {
    for (const role of LINE_ROLES)
      for (const surface of SURFACES) {
        const best = Math.max(contrast(palette[role], surface), contrast(palette.halo, surface));
        expect(best, `${role} on ${surface.toString(16)}`).toBeGreaterThanOrEqual(3);
      }
  });

  it('puts the halo on the other side of every line in space: light behind dark, dark behind light', () => {
    for (const role of LINE_ROLES) {
      if (palette.name === 'light') expect(luminance(palette.halo), role).toBeGreaterThan(luminance(palette[role]));
      else expect(luminance(palette.halo), role).toBeLessThan(luminance(palette[role]));
    }
  });

  it('gives every marker, with its outline and halo, a part at 3:1 on white, black and mid-grey', () => {
    for (const role of MARKER_ROLES)
      for (const surface of SURFACES) {
        const parts = [palette[role], palette.outline, palette.halo];
        const best = Math.max(...parts.map((part) => contrast(part, surface)));
        expect(best, `${role} on ${surface.toString(16)}`).toBeGreaterThanOrEqual(3);
      }
  });

  it('draws the free marker at 3:1 or more on the background, in a grey no snap uses (Free placement marker)', () => {
    expect(contrast(palette.free, palette.background)).toBeGreaterThanOrEqual(3);
    const grey = (c: number) => ((c >> 16) & 255) === ((c >> 8) & 255) && ((c >> 8) & 255) === (c & 255);
    expect(grey(palette.free)).toBe(true);
    const others = [
      palette.snapPoint,
      palette.snapOn,
      palette.parallel,
      palette.guide,
      palette.ink,
      ...AXIS_ROLES.map((r) => palette[r]),
    ];
    expect(others).not.toContain(palette.free);
  });

  it('gives every marker both a dark and a light part', () => {
    for (const role of MARKER_ROLES) {
      const parts = [palette[role], palette.outline, palette.halo].map(luminance);
      expect(Math.min(...parts), role).toBeLessThan(0.05);
      expect(Math.max(...parts), role).toBeGreaterThan(0.25);
    }
  });

  it('keeps the red and green axes apart for deuteranopes (Colour-blind separation)', () => {
    expect(deuteranopiaDistance(palette.axisX, palette.axisY)).toBeGreaterThanOrEqual(0.075);
  });

  it('reads the axes as red, green and blue', () => {
    const strongest = (color: number) => {
      const rgb = [(color >> 16) & 255, (color >> 8) & 255, color & 255];
      return rgb.indexOf(Math.max(...rgb));
    };
    expect(AXIS_ROLES.map((role) => strongest(palette[role]))).toEqual([0, 1, 2]);
  });
});

describe('the two themes', () => {
  it('keep edges dark in both, and give the dark theme a darker default face', () => {
    expect(DARK.edge).toBe(LIGHT.edge);
    expect(luminance(DARK.faceFront)).toBeLessThan(luminance(LIGHT.faceFront));
  });

  it('draw Hidden Line as white faces with dark edges, or dark faces with light edges', () => {
    expect(LIGHT.hiddenLineFace).toBe(0xffffff);
    expect(contrast(LIGHT.hiddenLineEdge, LIGHT.hiddenLineFace)).toBeGreaterThanOrEqual(3);
    expect(luminance(DARK.hiddenLineFace)).toBeLessThan(luminance(DARK.hiddenLineEdge));
    expect(contrast(DARK.hiddenLineEdge, DARK.hiddenLineFace)).toBeGreaterThanOrEqual(3);
  });
});

/** The operating system's dark setting, which a test can switch. */
function fakeScheme(dark = false) {
  let matches = dark;
  const listeners: (() => void)[] = [];
  const queries: string[] = [];
  const query: SchemeQuery = {
    get matches() {
      return matches;
    },
    addEventListener: (_type, listener) => void listeners.push(listener),
  };
  return {
    queries,
    matchMedia: (q: string) => {
      queries.push(q);
      return query;
    },
    turn(next: boolean) {
      matches = next;
      for (const listener of listeners) listener();
    },
  };
}

describe('changing the theme with a document open', () => {
  it('tells listeners once and leaves the undo history and the unsaved state as they were', () => {
    const platform = new MemoryPlatform();
    const model = new Model();
    const history = new History(model);
    const doc = new Document(platform, history, {
      serialize: () => '',
      load: () => {},
      reset: () => {},
      askSave: async () => null,
      showError: () => {},
      changed: () => {},
    });
    history.run('Line', (e) => void addEdge(e, new Vector3(), new Vector3(1000, 0, 0)));
    const before = () => [history.position, history.canUndo, history.undoLabel, history.canRedo, doc.dirty];
    const state = before();
    const theme = new Theme(platform.prefs, fakeScheme(false));
    let told = 0;
    theme.onChange(() => told++);
    theme.set('dark');
    theme.set('dark');
    expect(told).toBe(1);
    expect(before()).toEqual(state);
    expect([history.undoLabel, doc.dirty, model.root.edges.size]).toEqual(['Line', true, 1]);
  });
});

describe('Theme', () => {
  it('follows the operating system by default (System)', () => {
    const scheme = fakeScheme(true);
    const theme = new Theme(new MemoryPlatform().prefs, scheme);
    expect([theme.source, theme.resolved, theme.palette]).toEqual(['system', 'dark', DARK]);
    expect(scheme.queries).toEqual([DARK_QUERY]);
    expect(new Theme(null, fakeScheme(false)).resolved).toBe('light');
    expect(new Theme(null).resolved).toBe('light'); // no matchMedia at all
  });

  it('follows a change of the operating system while open (Operating system turns dark)', () => {
    const scheme = fakeScheme(false);
    const theme = new Theme(new MemoryPlatform().prefs, scheme);
    const seen: string[] = [];
    theme.onChange(() => seen.push(theme.resolved));
    scheme.turn(true);
    scheme.turn(true); // no change: nobody is told
    scheme.turn(false);
    expect(seen).toEqual(['dark', 'light']);
    expect(theme.palette).toBe(LIGHT);
  });

  it('keeps a chosen theme when the operating system turns dark (A chosen theme stays)', () => {
    const scheme = fakeScheme(false);
    const theme = new Theme(new MemoryPlatform().prefs, scheme);
    theme.set('light');
    let told = 0;
    theme.onChange(() => told++);
    scheme.turn(true);
    expect([theme.resolved, told]).toEqual(['light', 0]);
    theme.set('system');
    expect([theme.resolved, told]).toEqual(['dark', 1]);
  });

  it('marks the page only while Light or Dark is chosen, from the start', () => {
    const attributes = new Map<string, string>();
    const root = {
      setAttribute: (name: string, value: string) => void attributes.set(name, value),
      removeAttribute: (name: string) => void attributes.delete(name),
    };
    const platform = new MemoryPlatform();
    const theme = new Theme(platform.prefs, { ...fakeScheme(true), root });
    expect(attributes.size).toBe(0);
    theme.set('light');
    expect(Object.fromEntries(attributes)).toEqual({ 'data-theme': 'light' });
    attributes.clear();
    // oxlint-disable-next-line no-new -- constructing it is the action under test (it reads the stored choice).
    new Theme(platform.prefs, { root });
    expect(Object.fromEntries(attributes)).toEqual({ 'data-theme': 'light' });
    theme.set('system');
    expect(attributes.size).toBe(0);
  });

  it('tells a desktop window the choice at start-up and on each change, not when only the system changes', () => {
    const told: string[] = [];
    const scheme = fakeScheme(false);
    const theme = new Theme(new MemoryPlatform().prefs, { ...scheme, host: { setTheme: (s) => void told.push(s) } });
    scheme.turn(true);
    theme.set('light');
    theme.set('light');
    theme.set('system');
    expect(told).toEqual(['system', 'light', 'system']);
  });

  it('remembers the choice through the platform (Survives reload)', () => {
    const platform = new MemoryPlatform();
    new Theme(platform.prefs, fakeScheme(true)).set('light');
    const reloaded = new Theme(platform.prefs, fakeScheme(true));
    expect([reloaded.source, reloaded.resolved]).toEqual(['light', 'light']);
  });

  it('ignores a stored value it does not know, and storage that fails', () => {
    const platform = new MemoryPlatform();
    platform.prefs.set('boxelino.theme', 'sepia');
    expect(new Theme(platform.prefs).source).toBe('system');
    const broken = {
      get: () => {
        throw new Error('no storage');
      },
      set: () => {
        throw new Error('no storage');
      },
    };
    const theme = new Theme(broken);
    theme.set('dark');
    expect(theme.resolved).toBe('dark');
  });
});
