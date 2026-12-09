import { fbm, hash2, valueNoise } from '../noise';
import { type Pixel, type RGB, blendOver, coverage, pick, render, scaleInto, setInto } from './shared';

/** Bricks or blocks in running bond: every other course is moved half a brick along. */
export interface BricksParams {
  seed: number;
  /** Bricks along one repeat, and courses up it (even, so that the bond repeats). */
  columns: number;
  courses: number;
  /** Joint width as a fraction of a brick's pitch (length including a joint) and of a course's. */
  jointAlong: number;
  jointUp: number;
  /** The tones bricks are chosen from, one per brick. */
  tones: readonly RGB[];
  mortar: RGB;
  /** How much a brick's brightness varies, and how strong the fine surface texture is. */
  variation: number;
  speckle: number;
}

export function bricks(size: number, p: BricksParams): Uint8ClampedArray {
  const pitchU = size / p.columns;
  const pitchV = size / p.courses;
  const body: Pixel = [0, 0, 0];
  return render(size, (u, v, out) => {
    const course = Math.floor(v * p.courses);
    const lv = v * p.courses - course;
    const cu = u * p.columns + (course & 1) * 0.5;
    const column = Math.floor(cu);
    const lu = cu - column;
    const id = (((column % p.columns) + p.columns) % p.columns) + course * p.columns;

    // Distance in pixels to the edge of the brick (negative inside the joint).
    const inside = Math.min(
      (lu - p.jointAlong / 2) * pitchU,
      (1 - p.jointAlong / 2 - lu) * pitchU,
      (lv - p.jointUp / 2) * pitchV,
      (1 - p.jointUp / 2 - lv) * pitchV,
    );
    const grain = valueNoise(u, v, p.columns * 10, p.courses * 10, p.seed + 5) - 0.5;
    const cloud = fbm(u, v, p.columns * 2, p.courses * 2, 3, p.seed + 9) - 0.5;

    // The joint: sand-coloured and finely grained.
    setInto(out, p.mortar);
    scaleInto(out, 1 + (valueNoise(u, v, p.columns * 24, p.courses * 24, p.seed + 21) - 0.5) * 0.12);

    const brick = pick(p.tones, id, 0, p.seed);
    const shade = 1 + (hash2(id, 1, p.seed + 3) - 0.5) * p.variation + cloud * p.variation * 0.8 + grain * p.speckle;
    body[0] = brick[0] * shade;
    body[1] = brick[1] * shade;
    body[2] = brick[2] * shade;
    // The face is slightly rounded: darker at the edges, lighter just inside the top edge.
    scaleInto(body, 0.88 + 0.12 * Math.min(1, inside / 3));
    blendOver(out, body, coverage(inside));
  });
}
