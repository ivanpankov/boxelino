import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SUN,
  dayOfYear,
  declination,
  equationOfTime,
  parseSun,
  solarHours,
  solarPosition,
  sunAngles,
  sunDirection,
} from '../src/render/sun';

describe('solar position', () => {
  it('June solstice, solar noon, 51.5° N: the sun is about 62° up, due south', () => {
    const day = dayOfYear('2026-06-21')!;
    const { azimuth, elevation } = solarPosition(day, 12, 51.5);
    expect(elevation).toBeCloseTo(61.94, 0); // 90 − 51.5 + 23.44
    expect(azimuth).toBeCloseTo(180, 3);
  });

  it('matches known values: equinox at the equator, December solstice in London, the Tropic of Capricorn', () => {
    // March equinox, solar noon, equator: the sun is almost straight up.
    expect(solarPosition(dayOfYear('2026-03-20')!, 12, 0).elevation).toBeGreaterThan(89);
    // December solstice, solar noon, 51.5° N: about 15° (90 − 51.5 − 23.44).
    expect(solarPosition(dayOfYear('2026-12-21')!, 12, 51.5).elevation).toBeCloseTo(15.06, 0);
    // December solstice at the Tropic of Capricorn: overhead.
    expect(solarPosition(dayOfYear('2026-12-21')!, 12, -23.44).elevation).toBeGreaterThan(89.5);
    // Southern hemisphere winter noon: the sun is due north.
    expect(solarPosition(dayOfYear('2026-06-21')!, 12, -33.9).azimuth).toBeCloseTo(0, 3);
  });

  it('rises in the east and sets in the west', () => {
    const day = dayOfYear('2026-09-23')!;
    const morning = solarPosition(day, 9, 45);
    const evening = solarPosition(day, 15, 45);
    expect(morning.azimuth).toBeGreaterThan(90);
    expect(morning.azimuth).toBeLessThan(180);
    expect(evening.azimuth).toBeGreaterThan(180);
    expect(evening.azimuth).toBeLessThan(270);
    expect(Math.abs(morning.elevation - evening.elevation)).toBeLessThan(0.2); // the declination moves a little during the day
    // Near the equinox the sun is close to the horizon around 6:00 solar time.
    expect(Math.abs(solarPosition(day, 6, 45).elevation)).toBeLessThan(2);
  });

  it('has the declination and equation of time of the almanac within a fraction of a degree or minute', () => {
    expect(declination(dayOfYear('2026-06-21')!)).toBeCloseTo(23.44, 0);
    expect(declination(dayOfYear('2026-12-21')!)).toBeCloseTo(-23.44, 0);
    // Early November the sundial is about 16.4 minutes fast; mid February about 14 minutes slow.
    expect(equationOfTime(dayOfYear('2026-11-03')!)).toBeCloseTo(16.4, 0);
    expect(equationOfTime(dayOfYear('2026-02-11')!)).toBeCloseTo(-14.2, 0);
  });

  it('turns clock time into solar time with the longitude and time zone (London in summer: noon near 13:02)', () => {
    const day = dayOfYear('2026-06-21')!;
    const solar = solarHours(day, 13 * 60 + 2, -0.13, 1);
    expect(solar).toBeCloseTo(12, 1);
    const { azimuth, elevation } = sunAngles({
      ...DEFAULT_SUN,
      date: '2026-06-21',
      minutes: 13 * 60 + 2,
      latitude: 51.5,
      longitude: -0.13,
      utcOffset: 1,
    });
    expect(azimuth).toBeCloseTo(180, 0);
    expect(elevation).toBeCloseTo(61.9, 0);
  });

  it('points the model-space direction with the north angle, or straight from azimuth and elevation', () => {
    const south = sunDirection({ ...DEFAULT_SUN, mode: 'direct', azimuth: 180, elevation: 0 });
    expect(south.toArray().map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([0, -1, 0]);
    const east = sunDirection({ ...DEFAULT_SUN, mode: 'direct', azimuth: 90, elevation: 0 });
    expect(east.toArray().map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([1, 0, 0]);
    // North turned 90° clockwise: north is +X, so a south sun shines from −X.
    const turned = sunDirection({ ...DEFAULT_SUN, mode: 'direct', azimuth: 180, elevation: 0, north: 90 });
    expect(turned.toArray().map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([-1, 0, 0]);
    const up = sunDirection({ ...DEFAULT_SUN, mode: 'direct', azimuth: 0, elevation: 90 });
    expect(up.z).toBeCloseTo(1, 9);
  });

  it('reads a sun from a file, with defaults and errors', () => {
    expect(
      parseSun(undefined, () => {
        throw new Error();
      }),
    ).toEqual(DEFAULT_SUN);
    const fail = (key: string, message: string): never => {
      throw new Error(`${key}: ${message}`);
    };
    expect(parseSun({ shadows: true, mode: 'direct', azimuth: 200 }, fail)).toMatchObject({
      shadows: true,
      mode: 'direct',
      azimuth: 200,
      date: DEFAULT_SUN.date,
    });
    expect(() => parseSun({ date: '2026-02-30' }, fail)).toThrow(/date/);
    expect(() => parseSun({ latitude: 95 }, fail)).toThrow(/latitude/);
    expect(dayOfYear('2026-01-01')).toBe(1);
    expect(dayOfYear('2024-12-31')).toBe(366);
  });
});
