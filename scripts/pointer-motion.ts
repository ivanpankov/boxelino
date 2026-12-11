// How a drawn pointer travels between two places, one position for each frame of a video.

export interface Point {
  x: number;
  y: number;
}

/** Frames a second of a video. */
export const FPS = 60;

const SHORTEST_S = 0.4;
const LONGEST_S = 0.9;
/** A glide this long, in CSS pixels, or longer takes the longest time. */
const LONGEST_PX = 1000;

/** Slow at both ends, as a hand moves. From 0 to 1 over 0 to 1. */
export const easeInOut = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** How long a glide over a distance takes, in seconds: longer for farther, within limits. */
export const glideSeconds = (distance: number): number =>
  SHORTEST_S + (LONGEST_S - SHORTEST_S) * Math.min(1, distance / LONGEST_PX);

/**
 * The places of an eased glide: `from`, then one for each frame, the last being `to`. Between equal
 * places there is nothing to glide over, and the path is just the two.
 */
export function glidePath(from: Point, to: Point, fps = FPS): Point[] {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const frames = distance === 0 ? 1 : Math.round(glideSeconds(distance) * fps);
  const between = (a: number, b: number, share: number) => a + (b - a) * share;
  return Array.from({ length: frames + 1 }, (_, i) => {
    if (i === frames) return { x: to.x, y: to.y };
    const share = easeInOut(i / frames);
    return { x: between(from.x, to.x, share), y: between(from.y, to.y, share) };
  });
}
