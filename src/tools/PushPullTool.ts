import { Vector3 } from 'three';
import type { Entities } from '../core/Entities';
import type { Face } from '../core/Face';
import { maxPushDistance, pushPull } from '../core/ops/pushPull';
import { connectedGeometry } from '../core/ops/query';
import { copyRegion, pushRegion } from '../core/ops/region';
import type { ToolAction, ToolPointerEvent } from '../input/types';
import { PREVIEW_FACE_LIMIT } from '../render/EditPreview';
import type { InferenceContext } from '../render/InferenceEngine';
import { lineRayClosest } from '../render/inferenceMath';
import type { PickFilter } from '../render/Picker';
import type { Tool, ToolContext } from './Tool';
import { NO_SNAP_HINT } from './hints';
import { iconCursor } from './iconCursor';

/** Before the push: only faces, so the face under the cursor is always the one taken. */
const FACES: PickFilter = { vertices: false, edges: false, faces: true };
/** During the push: everything, so the distance can snap to points and edges elsewhere. */
const ALL: PickFilter = { vertices: true, edges: true, faces: true };
const LABEL = 'Push/Pull';
const FAR_FACE = 'Far Face';

interface Last {
  faceId: number;
  distance: number;
  keep: boolean;
}

/** What a push can change (`pushRegion`), copied once when the face is taken, and what it hides in the model. */
interface Region {
  copy: Entities;
  faces: number[];
  edges: number[];
}

/**
 * Push/Pull. Hover a face, click it (or press on it), move along its normal and
 * click (or release). The push starts where the face was clicked. The distance snaps to the height
 * of points and edges elsewhere in the model and to the far face of the solid, where a push cuts
 * through (past it, the rest becomes a block in a new group), and can be typed. A value typed right after a push replaces it; a double click repeats
 * the last distance on another face; Ctrl keeps the starting face.
 */
export class PushPullTool implements Tool {
  readonly id = 'pushpull';
  readonly touchToggles = ['copy', 'lockInference', 'noSnap'] as const;
  readonly label = 'Push/Pull';
  readonly shortcut = 'p';
  /** Two arrows passing each other in a frame, to the upper left and to the lower right. */
  readonly icon = '<path d="M3 3H21V21H3ZM18 14.5L9.5 6M13 6H9.5V9.5M6 9.5L14.5 18M11 18H14.5V14.5"/>';
  readonly cursor = iconCursor(this.icon, 'crosshair');

  private ctx: ToolContext | null = null;
  private face: Face | null = null;
  private origin = new Vector3();
  private normal = new Vector3();
  private distance = 0;
  /** The faces the push changes, which it does not snap onto: they move with it. */
  private changing = new Set<number>();
  /** Where a push into the solid reaches its far face and cuts through: a snap stop, or none. */
  private stops: { point: Vector3; tooltip: string }[] = [];
  private pressed = false;
  private keepOverride: boolean | null = null;
  private keepNow = false;
  private last: Last | null = null;
  /** The live preview's region: undefined until the first preview, null above the size limit (outline). */
  private region: Region | null | undefined = undefined;
  /** How many parts the preview showing has: the region, and past the far face the block's group. */
  private previewParts = 0;

  /** `previewFaceLimit`: region faces above which the preview is an outline. */
  constructor(private readonly previewFaceLimit = PREVIEW_FACE_LIMIT) {}

  get pickFilter(): PickFilter {
    return this.face ? ALL : FACES;
  }

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
    ctx.hover.style = 'target'; // the face it will push is orange
  }

  deactivate(): void {
    this.cancel();
    this.ctx?.hover.clear();
    if (this.ctx) this.ctx.hover.style = 'select';
    this.last = null;
    this.ctx = null;
  }

  inferenceContext(): InferenceContext | null {
    if (!this.face) return null; // no snap marker before a push: it starts where the face is clicked
    return {
      start: this.origin,
      line: { origin: this.origin, dir: this.normal },
      ignoreFaces: this.changing,
      stops: this.stops,
    };
  }

  onPointerDown(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.face) {
      const face = e.pick?.kind === 'face' ? e.pick.face : undefined;
      const point = e.pick?.point;
      if (!face || !point) return;
      this.face = face;
      this.changing = new Set(pushRegion(face).faces.map((f) => f.id));
      this.origin.copy(point);
      this.normal.copy(face.normal).normalize();
      const far = maxPushDistance(face, -1);
      this.stops = Number.isFinite(far)
        ? [{ point: this.origin.clone().addScaledVector(this.normal, -far), tooltip: FAR_FACE }]
        : [];
      this.distance = 0;
      this.pressed = true;
      this.keepNow = this.keepFor(e);
      ctx.inference.clearLocks();
      ctx.hover.set([], [face.id]);
      return;
    }
    if (e.clickCount >= 2) return; // the second press of a double click: onDoubleClick handles it
    this.track(e);
    this.commit(this.distance, this.keepFor(e));
  }

  onPointerMove(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.face) {
      const face = e.pick?.kind === 'face' ? e.pick.face : undefined;
      ctx.hover.set([], face ? [face.id] : []);
      return;
    }
    this.track(e);
  }

  onPointerUp(e: ToolPointerEvent): void {
    if (!this.pressed) return;
    this.pressed = false;
    if (e.dragged && Math.abs(this.distance) > 0) this.commit(this.distance, this.keepFor(e));
  }

  onDoubleClick(e: ToolPointerEvent): void {
    const previous = this.last;
    if (!this.ctx || !previous) return;
    const face = this.face ?? (e.pick?.kind === 'face' ? e.pick.face : undefined);
    if (!face) return;
    this.face = face;
    this.commit(previous.distance, previous.keep);
  }

  onAction(a: ToolAction): boolean {
    if (a.type === 'toggleCopy') {
      // Back off leaves it to the held key again.
      this.keepOverride = this.keepOverride ? null : true;
      this.keepNow = this.keepOverride ?? false;
      return true;
    }
    if (a.type === 'finish') {
      this.cancel();
      return true;
    }
    return false;
  }

  /**
   * A distance. A value with a sign is along the face's normal, as the footer shows it (`-10` pushes
   * into the solid, `+10` pulls out); one without follows the direction the pointer pushed (along
   * the normal before it has moved). Right after a push it replaces that push.
   */
  onVcbInput(text: string): boolean {
    const ctx = this.ctx;
    if (!ctx) return false;
    const parsed = ctx.units.parse(text);
    if (parsed === null || parsed === 0) return false;
    const signed = /^\s*[+-]/.test(text);
    if (this.face) return this.commit(signed ? parsed : (Math.sign(this.distance) || 1) * parsed, this.keepNow);
    const last = this.last;
    if (!last || ctx.history.undoLabel !== LABEL) return false;
    const distance = signed ? parsed : (Math.sign(last.distance) || 1) * parsed;
    const ok = ctx.history.replaceLast(LABEL, (entities) => this.apply(entities, last.faceId, distance, last.keep));
    if (ok) this.last = { ...last, distance };
    return ok;
  }

  cancel(): void {
    this.face = null;
    this.stops = [];
    this.distance = 0;
    this.pressed = false;
    this.keepOverride = null;
    this.region = undefined;
    this.previewParts = 0;
    this.ctx?.preview.clear();
    this.ctx?.hover.clear();
    this.ctx?.inference.clearLocks();
    this.ctx?.overlay.setSegments([]);
  }

  statusText(): string {
    const on = this.keepOverride ? 'Keeping the starting face (tap Ctrl to stop). ' : '';
    if (this.face)
      return `${on}Move to set the distance and click, or type one. Ctrl keeps the starting face. ${NO_SNAP_HINT} Esc cancels.`;
    return `${on}Click a face to push or pull it. Double-click repeats the last distance.`;
  }

  vcbLabel(): string {
    return 'Distance';
  }

  vcbValue(): string {
    return this.ctx && this.face && this.distance ? this.ctx.units.format(this.distance) : '';
  }

  // ----------------------------------------------------------------- helpers

  /** The distance from the pointer (snapped onto the normal by inference, or to the far face), and its preview. */
  private track(e: ToolPointerEvent): void {
    const ctx = this.ctx;
    const face = this.face;
    if (!ctx || !face) return;
    const point = e.inference?.point ?? lineRayClosest(this.origin, this.normal, ctx.picker.ray(e.x, e.y));
    if (!point) return;
    let distance = this.along(point);
    if (Math.abs(distance) < 1e-6) distance = 0; // rounding must not give a typed value its sign
    // Exactly at the far face, so a click there cuts the opening and makes no sliver of a block.
    if (e.inference?.tooltip === FAR_FACE) distance = this.along(this.stops[0]!.point);
    this.distance = distance;
    this.keepNow = this.keepFor(e);
    this.preview(face, distance);
  }

  /** How far along the push line `point` is from where the push starts. */
  private along(point: Vector3): number {
    return point.clone().sub(this.origin).dot(this.normal);
  }

  /**
   * The solid the push would make, as a live preview: `pushPull` run on a copy of the region, with
   * the region hidden in the model, and past the far face the block it makes in a group, as a second
   * part. Above the size limit, the outline.
   */
  private preview(face: Face, distance: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.region === undefined || ctx.preview.stale) this.region = this.copyRegionOf(face);
    const region = this.region;
    if (!region) return this.outline(face, distance);
    // A fresh copy each time: a push changes the copy it runs on. The face is the same id there.
    const part = copyRegion(region.copy, region.copy.faces.values(), region.copy.edges.values());
    const pushed = part.faces.get(face.id);
    if (pushed && Math.abs(distance) >= 1e-6) pushPull(part, pushed, distance, { keepOriginal: this.keepNow });
    const block = [...part.groups.values()][0]?.entities;
    const parts = block ? [part, block] : [part];
    if (ctx.preview.showing && this.previewParts === parts.length)
      parts.forEach((p, i) => ctx.preview.rebuildPart(i, p));
    else {
      const shown = parts.map((entities) => ({ entities }));
      ctx.preview.show({ hiddenFaces: region.faces, hiddenEdges: region.edges, parts: shown });
    }
    this.previewParts = parts.length;
    ctx.overlay.setSegments([]);
  }

  /**
   * The region a push of `face` can change, copied, or null when it is over the size limit. When the
   * push can reach a far face, the whole solid: the push cuts through that face, which the region
   * around the face does not hold.
   */
  private copyRegionOf(face: Face): Region | null {
    const entities = this.ctx!.model.activeEntities;
    if (entities.faces.get(face.id) !== face) return null; // gone in a model change: the outline until the commit
    const solid = this.stops.length ? connectedGeometry([], [face]) : null;
    const { faces, edges } = solid ? { faces: [...solid.faces], edges: [...solid.edges] } : pushRegion(face);
    if (faces.length > this.previewFaceLimit) return null;
    const copy = copyRegion(entities, faces, edges);
    return { copy, faces: [...copy.faces.keys()], edges: [...copy.edges.keys()] };
  }

  /**
   * The face's outline at the distance, and the edges that join it to where it starts; past the far
   * face, its outline there too, where the block starts.
   */
  private outline(face: Face, distance: number): void {
    const offset = this.normal.clone().multiplyScalar(distance);
    const stop = this.stops[0];
    const far =
      stop && distance < this.along(stop.point) ? this.normal.clone().multiplyScalar(this.along(stop.point)) : null;
    const segments: [Vector3, Vector3][] = [];
    for (const loop of face.loops()) {
      for (let i = 0; i < loop.length; i++) {
        const a = loop[i]!.position;
        const b = loop[(i + 1) % loop.length]!.position;
        segments.push([a.clone().add(offset), b.clone().add(offset)], [a.clone(), a.clone().add(offset)]);
        if (far) segments.push([a.clone().add(far), b.clone().add(far)]);
      }
    }
    this.ctx?.overlay.setSegments(distance ? segments : [], this.keepNow ? 'selectionSpace' : 'ink');
  }

  private commit(distance: number, keep: boolean): boolean {
    const ctx = this.ctx;
    const face = this.face;
    if (!ctx || !face || Math.abs(distance) < 1e-6) return false;
    const faceId = face.id;
    const ok = ctx.history.run(LABEL, (entities) => this.apply(entities, faceId, distance, keep));
    if (ok) this.last = { faceId, distance, keep };
    this.cancel();
    ctx.selection.clear();
    return ok;
  }

  /** Looks the face up again by id: after an undo it is the same id in `entities`. */
  private apply(entities: Entities, faceId: number, distance: number, keep: boolean): void {
    const face = entities.faces.get(faceId);
    if (face) pushPull(entities, face, distance, { keepOriginal: keep });
  }

  private keepFor(e: ToolPointerEvent): boolean {
    return this.keepOverride ?? e.modifiers.copy;
  }
}
