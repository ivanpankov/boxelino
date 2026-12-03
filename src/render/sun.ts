import { Vector3 } from 'three';

/**
 * The sun: where it is, from a date, a time and a place, or set directly with
 * azimuth and elevation; and whether it casts shadows. Plain data: saved in files and scenes.
 */
export interface Sun {
  /** `time`: from the date, time and location below. `direct`: from `azimuth` and `elevation`. */
  mode: 'time' | 'direct';
  /** Calendar date, `YYYY-MM-DD`. */
  date: string;
  /** Local clock time in minutes after midnight. */
  minutes: number;
  /** Degrees, north positive. */
  latitude: number;
  /** Degrees, east positive. */
  longitude: number;
  /** Hours the local clock is ahead of UTC. */
  utcOffset: number;
  /** Where true north points in the model: degrees clockwise from the green (+Y) axis, seen from above. */
  north: number;
  /** Degrees clockwise from north (direct mode). */
  azimuth: number;
  /** Degrees above the horizon (direct mode). */
  elevation: number;
  /** Shadows are off by default. */
  shadows: boolean;
}

export const DEFAULT_SUN: Readonly<Sun> = Object.freeze({
  mode: 'time',
  date: '2026-06-21',
  minutes: 13 * 60,
  latitude: 51.5,
  longitude: 0,
  utcOffset: 1,
  north: 0,
  azimuth: 135,
  elevation: 45,
  shadows: false,
});

const RAD = Math.PI / 180;

/** Day of the year (1 = 1 January) of a `YYYY-MM-DD` date, or null when it is not a real date. */
export function dayOfYear(date: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(year, month - 1, day);
  const d = new Date(t);
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return Math.round((t - Date.UTC(year, 0, 1)) / 86_400_000) + 1;
}

/** The fractional year angle (radians) used by the NOAA approximations, at `hours` UTC of day `day`. */
function yearAngle(day: number, hours: number): number {
  return ((2 * Math.PI) / 365) * (day - 1 + (hours - 12) / 24);
}

/** Solar declination in degrees (NOAA approximation, about ±0.1°). */
export function declination(day: number, hours = 12): number {
  const g = yearAngle(day, hours);
  return (
    (0.006918 -
      0.399912 * Math.cos(g) +
      0.070257 * Math.sin(g) -
      0.006758 * Math.cos(2 * g) +
      0.000907 * Math.sin(2 * g) -
      0.002697 * Math.cos(3 * g) +
      0.00148 * Math.sin(3 * g)) /
    RAD
  );
}

/** Equation of time in minutes: how far the sundial is ahead of mean solar time. */
export function equationOfTime(day: number, hours = 12): number {
  const g = yearAngle(day, hours);
  return (
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(g) -
      0.032077 * Math.sin(g) -
      0.014615 * Math.cos(2 * g) -
      0.040849 * Math.sin(2 * g))
  );
}

/**
 * The sun's azimuth (degrees clockwise from north) and elevation (degrees above the horizon)
 * at local apparent solar time `solarHours` (12 = solar noon) on day `day`, at `latitude`.
 */
export function solarPosition(
  day: number,
  solarHours: number,
  latitude: number,
): { azimuth: number; elevation: number } {
  const decl = declination(day, solarHours) * RAD;
  const lat = latitude * RAD;
  const hourAngle = (solarHours - 12) * 15 * RAD;
  const sinEl = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(hourAngle);
  const elevation = Math.asin(Math.max(-1, Math.min(1, sinEl)));
  // Azimuth from north, clockwise: atan2 of the east and north components of the sun's direction.
  const east = -Math.cos(decl) * Math.sin(hourAngle);
  const north = Math.cos(lat) * Math.sin(decl) - Math.sin(lat) * Math.cos(decl) * Math.cos(hourAngle);
  const azimuth = (Math.atan2(east, north) / RAD + 360) % 360;
  return { azimuth, elevation: elevation / RAD };
}

/** Local apparent solar time (hours) for a clock time, a longitude and a time zone. */
export function solarHours(day: number, minutes: number, longitude: number, utcOffset: number): number {
  const utcHours = minutes / 60 - utcOffset;
  return utcHours + longitude / 15 + equationOfTime(day, utcHours) / 60;
}

/** The sun's azimuth and elevation (degrees) for a sun setting, whichever mode it is in. */
export function sunAngles(sun: Readonly<Sun>): { azimuth: number; elevation: number } {
  if (sun.mode === 'direct') return { azimuth: sun.azimuth, elevation: sun.elevation };
  const day = dayOfYear(sun.date) ?? 172;
  return solarPosition(day, solarHours(day, sun.minutes, sun.longitude, sun.utcOffset), sun.latitude);
}

/** A unit vector from the model towards the sun, in model space (Z up, north at `sun.north` from +Y). */
export function sunDirection(sun: Readonly<Sun>): Vector3 {
  const { azimuth, elevation } = sunAngles(sun);
  const n = sun.north * RAD;
  const north = new Vector3(Math.sin(n), Math.cos(n), 0);
  const east = new Vector3(Math.cos(n), -Math.sin(n), 0);
  const az = azimuth * RAD;
  const el = elevation * RAD;
  return north
    .multiplyScalar(Math.cos(el) * Math.cos(az))
    .addScaledVector(east, Math.cos(el) * Math.sin(az))
    .add(new Vector3(0, 0, Math.sin(el)))
    .normalize();
}

export function cloneSun(sun: Readonly<Sun>): Sun {
  return { ...sun };
}

export function sameSun(a: Readonly<Sun>, b: Readonly<Sun>): boolean {
  return (Object.keys(DEFAULT_SUN) as (keyof Sun)[]).every((k) => a[k] === b[k]);
}

/** Reads a sun setting from untrusted data. Missing fields take their default; a wrong one is reported through `fail`. */
export function parseSun(value: unknown, fail: (key: string, message: string) => never): Sun {
  if (value === undefined) return cloneSun(DEFAULT_SUN);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail('', 'expected an object');
  const data = value as Record<string, unknown>;
  const sun = cloneSun(DEFAULT_SUN);
  if (data.mode !== undefined) {
    if (data.mode !== 'time' && data.mode !== 'direct') return fail('mode', 'expected time or direct');
    sun.mode = data.mode;
  }
  if (data.date !== undefined) {
    if (typeof data.date !== 'string' || dayOfYear(data.date) === null)
      return fail('date', 'expected a date like 2026-06-21');
    sun.date = data.date;
  }
  const number = (
    key: 'minutes' | 'latitude' | 'longitude' | 'utcOffset' | 'north' | 'azimuth' | 'elevation',
    min: number,
    max: number,
  ) => {
    const v = data[key];
    if (v === undefined) return;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max)
      fail(key, `expected a number from ${min} to ${max}`);
    sun[key] = v as number;
  };
  number('minutes', 0, 1440);
  number('latitude', -90, 90);
  number('longitude', -180, 180);
  number('utcOffset', -14, 14);
  number('north', -360, 360);
  number('azimuth', 0, 360);
  number('elevation', -90, 90);
  if (data.shadows !== undefined) {
    if (typeof data.shadows !== 'boolean') return fail('shadows', 'expected true or false');
    sun.shadows = data.shadows;
  }
  return sun;
}
