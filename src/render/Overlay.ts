import {
  BufferGeometry,
  CanvasTexture,
  Float32BufferAttribute,
  type Matrix4,
  Points,
  PointsMaterial,
  Scene,
  SRGBColorSpace,
  Vector2,
  Vector3,
} from 'three';
import { axisRoleOf } from './Axes';
import type { GuideLine, InferenceResult } from './InferenceEngine';
import { paintMarker } from './markerCanvas';
import { type DrawnShape, MARKER_BOX, type MarkerShape, barAngle, markerDrawing } from './markers';
import { HaloLine, colorHalo, haloMaterials } from './thickLines';
import { LIGHT, type SpaceRole, UNTINTED, type ViewportPalette } from './theme';

const SIZE = new Vector2();
const MAX_GUIDES = 6;
const DASH_PX = 5;
/** The dash and gap of the shape and transform previews, in mm. */
const PREVIEW_DASH = [6, 4] as const;
/** The step along an axis whose length on screen turns the bar marker: 1 m. */
const BAR_STEP = 1000;

export interface Anchor {
  point: Vector3;
  shape: Exclude<MarkerShape, 'none'>;
  role: SpaceRole;
  /** With the `bar` shape: the axis it lies along. */
  barDir?: Vector3;
}

/** What a marker or grip is now, to draw it again in another theme. */
interface Mark {
  shape: DrawnShape;
  role: SpaceRole;
  barDir?: Vector3;
}

/** The places markers are drawn: each has its own materials, as a bar turns its own texture. */
type Slot = 'marker' | 'anchor' | 'grips' | 'activeGrip';

/**
 * Everything drawn on top of the model: the inference marker, the rubber-band line, and two DOM
 * elements, the tooltip and the selection rectangle. Nothing here is part of the model.
 */
export class Overlay {
  /** Rendered after the model, with the depth buffer cleared. */
  readonly scene = new Scene();

  private readonly marker: Points;
  private readonly anchor: Points;
  private readonly markMaterials = new Map<string, PointsMaterial>();
  private readonly band: HaloLine;
  private readonly guides: { solid: HaloLine; dashed: HaloLine }[] = [];
  private readonly preview: HaloLine;
  private readonly segmentPreview: HaloLine;
  private readonly protractor: HaloLine;
  /** Every line object, to colour them again in another theme. */
  private readonly spaceLines: HaloLine[] = [];
  private readonly grips: Points;
  private readonly activeGrip: Points;
  private readonly tooltip = document.createElement('div');
  private readonly marquee = document.createElement('div');
  private palette: Readonly<ViewportPalette> = LIGHT;

  constructor(container: HTMLElement) {
    this.marker = this.markPoints('marker', 10);
    // A second marker that a tool leaves on a point it has taken; the cursor's draws over it.
    this.anchor = this.markPoints('anchor', 9.5);

    this.band = this.spaceLine(9);
    for (let i = 0; i < MAX_GUIDES; i++)
      this.guides.push({ solid: this.spaceLine(8), dashed: this.spaceLine(8, [1, 1]) });
    this.preview = this.spaceLine(9, PREVIEW_DASH);
    this.segmentPreview = this.spaceLine(9, PREVIEW_DASH);
    this.protractor = this.spaceLine(9);

    this.grips = this.markPoints('grips', 10);
    // Above the others, so that it also covers any grip on the same spot.
    this.activeGrip = this.markPoints('activeGrip', 11);

    this.scene.add(this.anchor, this.marker, this.grips, this.activeGrip);

    this.tooltip.className = 'overlay-tooltip';
    this.marquee.className = 'overlay-marquee';
    this.tooltip.hidden = true;
    this.marquee.hidden = true;
    container.append(this.tooltip, this.marquee);
  }

  /** Draws everything in a theme's colours. */
  setTheme(palette: Readonly<ViewportPalette>): void {
    if (palette === this.palette) return;
    this.palette = palette;
    for (const material of this.markMaterials.values()) {
      material.map?.dispose();
      material.dispose();
    }
    this.markMaterials.clear();
    for (const [slot, points] of [
      ['marker', this.marker],
      ['anchor', this.anchor],
      ['grips', this.grips],
      ['activeGrip', this.activeGrip],
    ] as const) {
      const mark = points.userData.mark as Mark | undefined;
      if (mark) this.dress(points, slot, mark);
    }
    for (const line of this.spaceLines) colorHalo(line.materials, palette);
  }

  /** Shows the inference marker, or hides it for `null` and for plain ground points. */
  setMarker(inference: InferenceResult | null): void {
    if (!inference || inference.shape === 'none') {
      this.marker.visible = false;
      return;
    }
    const { shape, role, barDir } = inference;
    this.dress(this.marker, 'marker', { shape, role, barDir: barDir?.clone() });
    this.marker.position.copy(inference.point);
    this.marker.visible = true;
  }

  /** Pins a marker at a point a tool has taken, or hides it for `null`. It stays while the cursor moves on. */
  setAnchor(anchor: Anchor | null): void {
    if (!anchor) {
      this.anchor.visible = false;
      return;
    }
    const { shape, role, barDir } = anchor;
    this.dress(this.anchor, 'anchor', { shape, role, barDir: barDir?.clone() });
    this.anchor.position.copy(anchor.point);
    this.anchor.visible = true;
  }

  /** Draws a rubber-band line, or hides it. */
  setRubberBand(a: Vector3 | null, b?: Vector3, role: SpaceRole = 'ink'): void {
    if (!a || !b) {
      this.band.visible = false;
      return;
    }
    this.draw(this.band, [a.x, a.y, a.z, b.x, b.y, b.z], role);
  }

  /**
   * Draws inference guide lines: solid ones for directions from the start point, dotted
   * ones for tracking from a remembered point. `worldPerPixel` sizes the dots.
   */
  setGuides(guides: readonly GuideLine[], worldPerPixel: number): void {
    for (const g of this.guides) g.solid.visible = g.dashed.visible = false;
    guides.slice(0, MAX_GUIDES).forEach((guide, i) => {
      const slot = this.guides[i]!;
      const line = guide.dashed ? slot.dashed : slot.solid;
      if (guide.dashed) {
        const dash = DASH_PX * Math.max(worldPerPixel, 1e-6);
        for (const material of [line.materials.core, line.materials.halo]) material.dashSize = material.gapSize = dash;
      }
      const { from, to } = guide;
      this.draw(line, [from.x, from.y, from.z, to.x, to.y, to.z], guide.role);
    });
  }

  /** Draws a dashed polyline preview (Rectangle, Circle, Polygon, Arc), or hides it. */
  setPreview(points: readonly Vector3[], closed: boolean, role: SpaceRole = 'ink'): void {
    if (points.length < 2) {
      this.preview.visible = false;
      return;
    }
    const pts = closed ? [...points, points[0]!] : points;
    const positions = pts.slice(1).flatMap((p, i) => [...pts[i]!.toArray(), ...p.toArray()]);
    this.draw(this.preview, positions, role);
  }

  /** Draws independent dashed segments, used for transform outlines and scale bounds. */
  setSegments(segments: readonly (readonly [Vector3, Vector3])[], role: SpaceRole = 'ink'): void {
    if (!segments.length) {
      this.segmentPreview.visible = false;
      return;
    }
    this.draw(this.segmentPreview, flatten(segments), role);
  }

  /**
   * Places everything the overlay draws in the edited container's space: tools work in
   * that space, and this carries their previews to where the container sits in the world.
   */
  setSpace(matrix: Matrix4): void {
    this.scene.matrixAutoUpdate = false;
    this.scene.matrix.copy(matrix);
    this.scene.matrixWorldNeedsUpdate = true;
  }

  /** Shows the rotation protractor in the plane through `center` with normal `normal`. */
  setProtractor(center: Vector3 | null, normal = new Vector3(0, 0, 1), radius = 1000): void {
    if (!center || radius <= 0) {
      this.protractor.visible = false;
      return;
    }
    // Drawn in an axis colour when the plane is perpendicular to that axis.
    const reference = Math.abs(normal.z) < 0.9 ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0);
    const u = new Vector3().crossVectors(reference, normal).normalize();
    const v = new Vector3().crossVectors(normal, u).normalize();
    const segments: [Vector3, Vector3][] = [];
    const count = 72;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const b = ((i + 1) / count) * Math.PI * 2;
      segments.push([pointOnCircle(center, u, v, a, radius), pointOnCircle(center, u, v, b, radius)]);
    }
    for (let i = 0; i < 24; i++) {
      const angle = (i / 24) * Math.PI * 2;
      segments.push([
        pointOnCircle(center, u, v, angle, radius * (i % 3 === 0 ? 0.86 : 0.94)),
        pointOnCircle(center, u, v, angle, radius),
      ]);
    }
    this.draw(this.protractor, flatten(segments), axisRoleOf(normal) ?? 'ink');
  }

  /** Draws square grips, or hides them; the one at `active` is drawn orange, over the others. */
  setGrips(points: readonly Vector3[], active: Vector3 | null = null): void {
    this.dress(this.grips, 'grips', { shape: 'grip', role: 'selectionSpace' });
    this.dress(this.activeGrip, 'activeGrip', { shape: 'grip', role: 'target' });
    this.setPoints(this.grips, points);
    this.setPoints(this.activeGrip, active && points.length ? [active] : []);
  }

  private setPoints(object: Points, points: readonly Vector3[]): void {
    if (!points.length) {
      object.visible = false;
      return;
    }
    const positions = new Float32Array(points.length * 3);
    points.forEach((point, i) => positions.set([point.x, point.y, point.z], i * 3));
    object.geometry.dispose();
    object.geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(positions, 3));
    object.visible = true;
  }

  /** A marker's points: one at the origin until placed. A bar is turned as it is drawn. */
  private markPoints(slot: Slot, renderOrder: number): Points {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0], 3));
    const points = new Points(geometry);
    points.frustumCulled = false;
    points.visible = false;
    points.renderOrder = renderOrder;
    // Turned as each frame is drawn, so that it follows the view as well as the pointer.
    points.onBeforeRender = (renderer, _scene, camera) => {
      const mark = points.userData.mark as Mark | undefined;
      if (!mark || (mark.shape !== 'bar' && mark.shape !== 'dot') || !mark.barDir) return;
      const { width, height } = renderer.getSize(SIZE);
      const onScreen = (local: Vector3) => {
        const ndc = local.applyMatrix4(this.scene.matrix).project(camera);
        return { x: ((ndc.x + 1) / 2) * width, y: ((1 - ndc.y) / 2) * height };
      };
      const from = onScreen(points.position.clone());
      const to = onScreen(points.position.clone().addScaledVector(mark.barDir, BAR_STEP));
      const angle = barAngle(from, to);
      const material = this.markMaterial(slot, angle === null ? 'dot' : 'bar', mark.role);
      if (angle !== null) material.map!.rotation = angle;
      points.material = material;
    };
    return points;
  }

  /** Gives points the drawing of `mark` in the current theme. */
  private dress(points: Points, slot: Slot, mark: Mark): void {
    points.userData.mark = mark;
    points.material = this.markMaterial(slot, mark.shape, mark.role);
  }

  private markMaterial(slot: Slot, shape: DrawnShape, role: SpaceRole): PointsMaterial {
    const key = `${slot}|${shape}|${role}`;
    let material = this.markMaterials.get(key);
    if (!material) {
      const { palette } = this;
      const map = new CanvasTexture(paintMarker(markerDrawing(shape, palette[role], palette.outline, palette.halo)));
      map.colorSpace = SRGBColorSpace;
      map.center.set(0.5, 0.5);
      material = new PointsMaterial({
        map,
        color: UNTINTED,
        size: MARKER_BOX,
        sizeAttenuation: false,
        transparent: true,
        alphaTest: 0.05,
        depthTest: false,
        depthWrite: false,
      });
      this.markMaterials.set(key, material);
    }
    return material;
  }

  /** A hidden line over everything, its core at `order`. */
  private spaceLine(order: number, dash?: readonly [number, number]): HaloLine {
    const line = new HaloLine(haloMaterials('ink', this.palette, { dash, depthTest: false }), order);
    line.visible = false;
    this.spaceLines.push(line);
    this.scene.add(line);
    return line;
  }

  /** Shows `line` with these segments (flat positions), in a role's colour. */
  private draw(line: HaloLine, positions: readonly number[], role: SpaceRole): void {
    colorHalo(line.materials, this.palette, role);
    line.setSegments(positions);
    line.visible = true;
  }

  /** Shows the tooltip next to the pointer (CSS px in the viewport), or hides it. */
  setTooltip(text: string | null, x = 0, y = 0): void {
    if (!text) {
      this.tooltip.hidden = true;
      return;
    }
    this.tooltip.textContent = text;
    this.tooltip.style.transform = `translate(${x + 14}px, ${y + 18}px)`;
    this.tooltip.hidden = false;
  }

  /** The selection rectangle. Solid for a window select, dashed for a crossing select. */
  setMarquee(rect: { x0: number; y0: number; x1: number; y1: number } | null, crossing = false): void {
    if (!rect) {
      this.marquee.hidden = true;
      return;
    }
    const s = this.marquee.style;
    s.left = `${Math.min(rect.x0, rect.x1)}px`;
    s.top = `${Math.min(rect.y0, rect.y1)}px`;
    s.width = `${Math.abs(rect.x1 - rect.x0)}px`;
    s.height = `${Math.abs(rect.y1 - rect.y0)}px`;
    this.marquee.classList.toggle('crossing', crossing);
    this.marquee.hidden = false;
  }

  clear(): void {
    this.setMarker(null);
    this.setAnchor(null);
    this.setRubberBand(null);
    this.setGuides([], 1);
    this.setPreview([], false);
    this.setSegments([]);
    this.setProtractor(null);
    this.setGrips([]);
    this.setTooltip(null);
    this.setMarquee(null);
  }
}

/** Segments as flat `[x, y, z, x, y, z, …]` positions. */
function flatten(segments: readonly (readonly [Vector3, Vector3])[]): number[] {
  return segments.flatMap(([a, b]) => [a.x, a.y, a.z, b.x, b.y, b.z]);
}

function pointOnCircle(center: Vector3, u: Vector3, v: Vector3, angle: number, radius: number): Vector3 {
  return center
    .clone()
    .addScaledVector(u, Math.cos(angle) * radius)
    .addScaledVector(v, Math.sin(angle) * radius);
}
