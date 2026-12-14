import { Matrix4, Vector3 } from 'three';
import { alignment, type Alignment } from '../core/ops/align';
import type { ToolAction, ToolPointerEvent } from '../input/types';
import type { InferenceContext, InferenceResult } from '../render/InferenceEngine';
import type { NodeRef, PickFilter, Surface } from '../render/Picker';
import { iconCursor } from './iconCursor';
import type { Tool, ToolContext } from './Tool';
import { NO_SNAP_HINT } from './hints';
import { LiveTransform, applyTransform, type TransformSource } from './transformUtils';

const ALL: PickFilter = { vertices: true, edges: true, faces: true, nodes: true };
const LABEL = 'Align';

/** What the first click took: what turns, about which point, and the face that is to become parallel. */
interface Source {
  turned: TransformSource;
  /** The same groups and instances, for the surface query to see through. */
  nodes: NodeRef[];
  pivot: Vector3;
  /** The face's unit normal on the side seen at the click, and its outline. */
  normal: Vector3;
  loops: Vector3[][];
  /** Where on screen it was clicked. */
  at: { x: number; y: number };
}

/** The face under the pointer in the second step, and the turn a click would make: null for none to make. */
interface Target {
  surface: Surface;
  alignment: Alignment | null;
}

/** Why a click now would take no source face. */
type Refusal = 'loose' | 'locked' | 'outside';

/**
 * The first step's instruction, then what is wrong with the face under the pointer. It starts with
 * the instruction because it also shows right after an alignment, with the pointer still on the target.
 */
const ASK = 'Click a face of a group or component.';
const REFUSALS: Record<Refusal, string> = {
  loose: `${ASK} Loose geometry does not turn: make a group of it first.`,
  locked: `${ASK} This one is locked: unlock it to align it.`,
  outside: `${ASK} Only those inside the group being edited can turn.`,
};

/**
 * Align. Click a face of a group or component, then another face: what the first belongs to turns
 * about the point clicked until the two are parallel. It takes the smallest turn, Shift gives the
 * other way round, and hovering the second face previews the result.
 */
export class AlignTool implements Tool {
  readonly id = 'align';
  readonly touchToggles = ['flip', 'lockInference', 'noSnap'] as const;
  readonly label = 'Align';
  /** A square turning to lie along a slanted line. */
  readonly icon = '<path d="M2 7l8-4 4 8-8 4zM5 21.5l17-8.5M15.5 3c3 .2 5 2.3 5.2 5.3M18.5 6.4l2.2 2 1.8-2.4"/>';
  readonly cursor = iconCursor(this.icon, 'crosshair');
  readonly pickFilter = ALL;

  private ctx: ToolContext | null = null;
  private source: Source | null = null;
  private target: Target | null = null;
  private refusal: Refusal | null = null;
  /** The pointer has left the source click, so what is under it may be a target. */
  private moved = false;
  private unsubscribe: (() => void)[] = [];
  private readonly live = new LiveTransform();

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
    // An undo, an edit from elsewhere or leaving the group can take away what the operation holds,
    // and the app does not interrupt the tool for these.
    this.unsubscribe = [ctx.model.onChange(() => this.cancel()), ctx.model.onContextChange(() => this.cancel())];
  }

  deactivate(): void {
    this.cancel();
    for (const stop of this.unsubscribe) stop();
    this.unsubscribe = [];
    this.ctx = null;
  }

  /** Only the pivot snaps: of the second face just the direction counts, so no marker points anywhere. */
  inferenceContext(): InferenceContext | null {
    return this.source ? null : { start: null, onSurface: true };
  }

  onPointerDown(e: ToolPointerEvent): void {
    if (!this.ctx) return;
    if (!this.source) return this.takeSource(e);
    this.showTarget(e);
    this.commit();
  }

  onPointerMove(e: ToolPointerEvent): void {
    if (!this.ctx) return;
    if (this.source) this.showTarget(e);
    else this.showCandidate(e);
  }

  /** Press–drag–release: releasing after a drag is the next click, at the release point. */
  onPointerUp(e: ToolPointerEvent): void {
    if (e.dragged && this.source) this.onPointerDown(e);
  }

  onAction(action: ToolAction): boolean {
    if (action.type !== 'finish') return false;
    this.cancel();
    return true;
  }

  cancel(): void {
    this.source = null;
    this.target = null;
    this.refusal = null;
    this.moved = false;
    this.live.clear(this.ctx);
    this.ctx?.overlay.setSegments([]);
    this.ctx?.overlay.setPreview([], false);
    this.ctx?.overlay.setAnchor(null);
  }

  statusText(): string {
    if (!this.source) {
      return this.refusal ? REFUSALS[this.refusal] : `${ASK} It will turn about the point you click. ${NO_SNAP_HINT}`;
    }
    if (this.target && !this.target.alignment)
      return 'These faces are already parallel. Hold Shift to turn the group round.';
    return 'Click the face to make it parallel to. Hold Shift to face it the other way. Esc cancels.';
  }

  vcbLabel(): string {
    return 'Angle';
  }

  vcbValue(): string {
    if (!this.target) return '';
    return `${(((this.target.alignment?.angle ?? 0) * 180) / Math.PI).toFixed(1)}°`;
  }

  // ----------------------------------------------------------------- source

  /** The face a click would take as the source, or why it would take none; null over no face. */
  private sourceAt(e: ToolPointerEvent): { surface: Surface; node: NodeRef } | Refusal | null {
    const surface = this.ctx!.picker.surfaceAt(e.x, e.y);
    if (!surface) return null;
    const { owner } = surface;
    if (owner.kind === 'own') return 'loose';
    if (owner.kind === 'outside') return 'outside';
    return owner.pickable ? { surface, node: owner.node } : 'locked';
  }

  /** Before the source click: outlines the face it would take. */
  private showCandidate(e: ToolPointerEvent): void {
    const found = this.sourceAt(e);
    this.refusal = typeof found === 'string' ? found : null;
    const loops = found && typeof found !== 'string' ? found.surface.loops : [];
    this.ctx!.overlay.setSegments(segmentsOf(loops), 'target');
  }

  private takeSource(e: ToolPointerEvent): void {
    const found = this.sourceAt(e);
    this.refusal = typeof found === 'string' ? found : null;
    if (!found || typeof found === 'string') return;
    const ctx = this.ctx!;
    const { surface, node } = found;
    const nodes = this.turnedWith(node);
    const ids = (kind: NodeRef['kind']) => nodes.filter((n) => n.kind === kind).map((n) => n.id);
    this.source = {
      turned: { vertexIds: [], edgeIds: [], faceIds: [], groupIds: ids('group'), instanceIds: ids('instance') },
      nodes,
      pivot: (e.inference?.point ?? surface.point).clone(),
      normal: this.seen(surface, e),
      loops: surface.loops,
      at: { x: e.x, y: e.y },
    };
    this.target = null;
    this.moved = false;
    ctx.inference.clearLocks();
    ctx.overlay.setSegments(segmentsOf(surface.loops), 'target');
    this.showPivot(e.inference);
  }

  /** What turns with a click on `clicked`: every selected group and instance if it is one of them, else it alone. */
  private turnedWith(clicked: NodeRef): NodeRef[] {
    const { groups, instances } = this.ctx!.selection;
    const selected = clicked.kind === 'group' ? groups.has(clicked.id) : instances.has(clicked.id);
    if (!selected) return [clicked];
    return [
      ...[...groups].map((id): NodeRef => ({ kind: 'group', id })),
      ...[...instances].map((id): NodeRef => ({ kind: 'instance', id })),
    ];
  }

  /** Keeps the snap marker of the source click on the pivot for the rest of the operation. */
  private showPivot(inference: InferenceResult | null | undefined): void {
    const shape = inference?.shape ?? 'none';
    const point = this.source!.pivot;
    this.ctx!.overlay.setAnchor(
      shape === 'none' ? { point, shape: 'circle', role: 'ink' } : { point, shape, role: inference!.role },
    );
  }

  // ----------------------------------------------------------------- target

  private targetAt(e: ToolPointerEvent): Target | null {
    const ctx = this.ctx!;
    const source = this.source!;
    // Not before the pointer moves: a second click on the spot would take what is behind the face.
    this.moved ||= Math.hypot(e.x - source.at.x, e.y - source.at.y) > e.thresholds.dragStart;
    if (!this.moved) return null;
    const surface = ctx.picker.surfaceAt(e.x, e.y, source.nodes);
    if (!surface) return null;
    const turn = alignment({
      space: ctx.model.space.matrix,
      pivot: source.pivot,
      source: source.normal,
      target: this.seen(surface, e),
      flip: e.modifiers.flip,
    });
    return { surface, alignment: turn };
  }

  /** Shows what a click here would do: the groups turned, both faces outlined. */
  private showTarget(e: ToolPointerEvent): void {
    const ctx = this.ctx!;
    const source = this.source!;
    this.target = this.targetAt(e);
    const matrix = this.target?.alignment?.matrix;
    if (matrix) this.live.show(ctx, source.turned, matrix, { role: 'ink', sections: false });
    else this.live.clear(ctx);
    // After the preview, which clears the overlay's segments.
    ctx.overlay.setSegments(segmentsOf(source.loops, matrix), 'target');
    ctx.overlay.setPreview(this.target?.surface.loops[0] ?? [], true, 'selectionSpace');
  }

  private commit(): void {
    const ctx = this.ctx!;
    const turned = this.source?.turned;
    const matrix = this.target?.alignment?.matrix;
    if (!turned || !matrix) return;
    this.cancel();
    ctx.history.run(LABEL, (entities) => applyTransform(entities, turned, [matrix], { copy: false, sections: 'keep' }));
  }

  /** A surface's normal on the side the pointer sees it from. */
  private seen(surface: Surface, e: ToolPointerEvent): Vector3 {
    const normal = surface.normal.clone();
    return normal.dot(this.ctx!.picker.ray(e.x, e.y).direction) > 0 ? normal.negate() : normal;
  }
}

/** The edges of a face's loops, moved by `matrix`. */
function segmentsOf(loops: readonly Vector3[][], matrix = new Matrix4()): [Vector3, Vector3][] {
  return loops.flatMap((loop) => {
    const moved = loop.map((v) => v.clone().applyMatrix4(matrix));
    return moved.map((v, i): [Vector3, Vector3] => [v, moved[(i + 1) % moved.length]!]);
  });
}
