import type { Curve } from '../core/Curve';
import { CircleLikeTool } from './CircleLikeTool';
import { NO_SNAP_HINT } from './hints';

/** Draws a circle, centre then radius: a regular N-gon, default 24 sides. */
export class CircleTool extends CircleLikeTool {
  readonly id = 'circle';
  readonly label = 'Circle';
  readonly shortcut = 'c';
  readonly icon = '<circle cx="12" cy="12" r="8"/>';
  protected readonly curveKind: Curve['kind'] = 'circle';
  protected readonly defaultSegments = 24;
  protected readonly segmentsPreference = 'circleSegments' as const;

  statusText(): string {
    return this.start
      ? `Click to set the radius, or type a number and press Enter. Type Ns to change the number of segments. ${NO_SNAP_HINT}`
      : `Click the center of the circle. ${NO_SNAP_HINT}`;
  }
}
