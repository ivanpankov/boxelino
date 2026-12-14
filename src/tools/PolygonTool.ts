import type { Curve } from '../core/Curve';
import type { TouchToggle } from '../input/touchToggles';
import type { ToolAction } from '../input/types';
import { CircleLikeTool } from './CircleLikeTool';
import { NO_SNAP_HINT } from './hints';

/**
 * Draws a regular polygon, centre then radius: default 6 sides. A Ctrl tap (`toggleFromCenter`)
 * switches between the typed/dragged radius being circumscribed (to a vertex, the default) and
 * inscribed (to a side's midpoint).
 */
export class PolygonTool extends CircleLikeTool {
  readonly id = 'polygon';
  readonly label = 'Polygon';
  readonly shortcut = 'n';
  readonly touchToggles: readonly TouchToggle[] = ['inscribed', 'axisLocks', 'lockInference', 'noSnap'];
  readonly icon = '<path d="M12 3l8 6-3 11H7L4 9z"/>';
  protected readonly curveKind: Curve['kind'] = 'polygon';
  protected readonly defaultSegments = 6;
  protected readonly segmentsPreference = 'polygonSides' as const;
  private inscribed = false;

  protected effectiveRadius(radius: number): number {
    return this.inscribed ? radius / Math.cos(Math.PI / this.segments) : radius;
  }

  toggleState(id: string): boolean {
    return id === 'inscribed' && this.inscribed;
  }

  onAction(a: ToolAction): boolean {
    if (a.type === 'toggleFromCenter') {
      this.inscribed = !this.inscribed;
      this.refreshPreview();
      return true;
    }
    return super.onAction(a);
  }

  statusText(): string {
    return this.start
      ? `Click to set the radius, or type a number and press Enter. Ctrl: ${this.inscribed ? 'circumscribed' : 'inscribed'} radius. Type Ns for the number of sides. ${NO_SNAP_HINT}`
      : `Click the center of the polygon. ${NO_SNAP_HINT}`;
  }
}
