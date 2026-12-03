import { describe, expect, it } from 'vitest';
import {
  parseAngle,
  parseArray,
  parseBracketed,
  parseLength,
  parseLengthList,
  parseRadius,
  parseSegments,
} from '../src/units/parse';
import { UnitSettings } from '../src/units/UnitSettings';
import { DEFAULT_PRECISION, formatLength } from '../src/units/units';
import { DEFAULT_PREFERENCES, Preferences } from '../src/app/Preferences';
import { MemoryPlatform } from '../src/io/platform/MemoryPlatform';
import { CircleTool } from '../src/tools/CircleTool';
import { describePreferences, lensHint, readPreferences } from '../src/ui/panels/viewModels';
import { P, World } from './helpers';

describe('parseLength', () => {
  it('uses the default unit for a bare number', () => {
    expect(parseLength('2.5', 'm')).toBe(2500);
    expect(parseLength('2.5', 'cm')).toBe(25);
    expect(parseLength('2500', 'mm')).toBe(2500);
  });

  it('lets an explicit unit win over the default', () => {
    expect(parseLength('250mm', 'm')).toBe(250);
    expect(parseLength('250cm', 'mm')).toBe(2500);
    expect(parseLength('2.5m', 'cm')).toBe(2500);
    expect(parseLength('1.2M', 'mm')).toBe(1200);
  });

  it('accepts signs, leading and trailing decimal points and spaces', () => {
    expect(parseLength('-3', 'm')).toBe(-3000);
    expect(parseLength('+3', 'm')).toBe(3000);
    expect(parseLength('.5', 'm')).toBe(500);
    expect(parseLength('5.', 'm')).toBe(5000);
    expect(parseLength('  2.5 m ', 'mm')).toBe(2500);
  });

  it('rejects anything else, including a decimal comma and unknown units', () => {
    for (const bad of ['', 'abc', '2,5', '2.5.1', '2 ft', '2.5in', '--2', '2m3', 'm', '1e3']) {
      expect(parseLength(bad, 'm'), bad).toBeNull();
    }
  });
});

describe('other parsers', () => {
  it('parses comma lists, each value with its own unit', () => {
    expect(parseLengthList('3,2', 'm')).toEqual([3000, 2000]);
    expect(parseLengthList('300mm, 2m, 0', 'm')).toEqual([300, 2000, 0]);
    expect(parseLengthList('3', 'm')).toEqual([3000]);
    expect(parseLengthList('3,,2', 'm')).toBeNull();
    expect(parseLengthList('3,x', 'm')).toBeNull();
  });

  it('parses bracketed text', () => {
    expect(parseBracketed('[1,2,3]')).toBe('1,2,3');
    expect(parseBracketed(' [ 1 ] ')).toBe(' 1 ');
    expect(parseBracketed('1,2,3')).toBeNull();
    expect(parseBracketed('[1,2')).toBeNull();
  });

  it('parses segment counts, arrays, angles and radii', () => {
    expect(parseSegments('24s')).toBe(24);
    expect(parseSegments('24')).toBeNull();
    expect(parseArray('5x')).toEqual({ count: 5, divide: false });
    expect(parseArray('/5')).toEqual({ count: 5, divide: true });
    expect(parseArray('5')).toBeNull();
    expect(parseAngle('45')).toBe(45);
    expect(parseAngle('45°')).toBe(45);
    expect(parseAngle('-12.5 deg')).toBe(-12.5);
    expect(parseAngle('45m')).toBeNull();
    expect(parseRadius('0.5r', 'm')).toBe(500);
    expect(parseRadius('500mm r', 'm')).toBe(500);
    expect(parseRadius('0.5', 'm')).toBeNull();
  });
});

describe('formatLength', () => {
  it('uses the default decimals for each unit', () => {
    expect(formatLength(3000, 'm')).toBe('3.000m');
    expect(formatLength(3000, 'cm')).toBe('300.0cm');
    expect(formatLength(3000, 'mm')).toBe('3000mm');
    expect(DEFAULT_PRECISION).toEqual({ mm: 0, cm: 1, m: 3 });
  });

  it('rounds, honours a custom precision and never prints -0', () => {
    expect(formatLength(1234.567, 'mm')).toBe('1235mm');
    expect(formatLength(1234.567, 'm', 1)).toBe('1.2m');
    expect(formatLength(-0.0001, 'm')).toBe('0.000m');
    expect(formatLength(-2500, 'm')).toBe('-2.500m');
  });

  it('round-trips through the parser to within the precision', () => {
    for (const unit of ['mm', 'cm', 'm'] as const) {
      const text = formatLength(2345, unit, 3);
      expect(parseLength(text, unit)).toBeCloseTo(2345, 0);
    }
  });
});

describe('UnitSettings', () => {
  const memory = () => {
    const data = new Map<string, string>();
    return {
      data,
      get: (k: string) => data.get(k) ?? null,
      set: (k: string, v: string) => void data.set(k, v),
    };
  };

  it('defaults to metres', () => {
    const s = new UnitSettings();
    expect(s.unit).toBe('m');
    expect(s.format(2500)).toBe('2.500m');
    expect(s.parse('2.5')).toBe(2500);
  });

  it('changes how values are formatted and parsed, and notifies once per change', () => {
    const s = new UnitSettings();
    let calls = 0;
    s.onChange(() => calls++);
    s.setUnit('mm');
    expect(s.format(2500)).toBe('2500mm');
    expect(s.parse('2500')).toBe(2500);
    s.setUnit('mm'); // no change
    s.setUnit('cm');
    expect(s.format(2500)).toBe('250.0cm');
    expect(calls).toBe(2);
  });

  it('supports a custom precision per unit', () => {
    const s = new UnitSettings();
    s.setPrecision('m', 1);
    expect(s.format(2540)).toBe('2.5m');
    s.setUnit('cm');
    expect(s.format(2540)).toBe('254.0cm'); // cm keeps its own default
    s.setPrecision('m', 99);
    s.setUnit('m');
    expect(s.precision).toBe(6);
  });

  it('remembers the last-used settings for the next session', () => {
    const storage = memory();
    const first = UnitSettings.load(storage);
    first.setUnit('cm');
    first.setPrecision('cm', 2);
    const second = UnitSettings.load(storage);
    expect(second.unit).toBe('cm');
    expect(second.format(1234)).toBe('123.40cm');
  });

  it('falls back to the defaults for corrupt or unavailable storage', () => {
    const bad = { get: () => '{not json', set: () => {} };
    expect(UnitSettings.load(bad).unit).toBe('m');
    const wrong = { get: () => JSON.stringify({ unit: 'ft', precision: { m: 99 } }), set: () => {} };
    expect(UnitSettings.load(wrong).unit).toBe('m');
    expect(UnitSettings.load(null).unit).toBe('m');
    const throwing = {
      get: () => null,
      set: () => {
        throw new Error('full');
      },
    };
    expect(() => UnitSettings.load(throwing).setUnit('cm')).not.toThrow();
  });
});

describe('preferences', () => {
  it('precision for m set to 2 decimals shows a 1.2345 m edge as 1.23', () => {
    const units = new UnitSettings();
    units.setUnit('m');
    units.setPrecision('m', 2);
    expect(units.format(1234.5)).toBe('1.23m');
    // Each unit keeps its own decimals.
    units.setUnit('cm');
    expect(units.format(1234.5)).toBe('123.5cm');
  });

  it('reads the dialog: units, decimals, segment counts, autosave and a field of view or focal length', () => {
    const fields = describePreferences('m', { mm: 0, cm: 1, m: 3 }, DEFAULT_PREFERENCES);
    expect(fields).toEqual({
      unit: 'm',
      precisionMm: '0',
      precisionCm: '1',
      precisionM: '3',
      circleSegments: '24',
      polygonSides: '6',
      arcSegments: '12',
      autosaveSeconds: '3',
      fov: '35',
    });
    const result = readPreferences({ ...fields, unit: 'cm', precisionM: '2', circleSegments: '48', fov: '35mm' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.unit).toBe('cm');
    expect(result.precision).toEqual({ mm: 0, cm: 1, m: 2 });
    expect(result.values.circleSegments).toBe(48);
    expect(result.values.fov).toBeCloseTo(37.85, 2);
    expect(lensHint(result.values.fov)).toBe('≈ 35mm lens');

    expect(readPreferences({ ...fields, precisionM: '7' })).toEqual({
      ok: false,
      field: 'precisionM',
      error: 'Decimals for m must be a whole number from 0 to 6.',
    });
    expect(readPreferences({ ...fields, polygonSides: '2' })).toMatchObject({ ok: false, field: 'polygonSides' });
    expect(readPreferences({ ...fields, autosaveSeconds: 'soon' })).toMatchObject({
      ok: false,
      field: 'autosaveSeconds',
    });
    expect(readPreferences({ ...fields, fov: '170' })).toMatchObject({ ok: false, field: 'fov' });
    expect(readPreferences({ ...fields, unit: 'in' })).toMatchObject({ ok: false, field: 'unit' });
  });

  it('are saved through the platform, and apply to new documents and new shapes', () => {
    const platform = new MemoryPlatform();
    const prefs = new Preferences(platform.prefs);
    prefs.update({ circleSegments: 36, autosaveSeconds: 10 });
    const reloaded = new Preferences(platform.prefs);
    expect(reloaded.values).toMatchObject({ circleSegments: 36, autosaveSeconds: 10, polygonSides: 6 });

    // A new document starts in the unit chosen by hand, not in the last opened file's unit.
    const units = UnitSettings.load(platform.prefs);
    units.setUnit('mm');
    units.apply('cm', { mm: 0, cm: 2, m: 3 }); // a file in cm was opened
    expect(units.unit).toBe('cm');
    units.applyPreferred();
    expect(units.unit).toBe('mm');
    expect(UnitSettings.load(platform.prefs).unit).toBe('mm');

    // The Circle tool starts with the preferred count.
    const w = new World();
    w.ctx.preferences = reloaded;
    const circle = new CircleTool();
    w.use(circle);
    w.click(P(0, 0));
    w.click(P(1000, 0));
    expect(w.edges).toHaveLength(36);
  });
});
