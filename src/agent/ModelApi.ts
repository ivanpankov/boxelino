import { Box3, Matrix4, Vector3 } from 'three';
import { componentIds, eraseIds, explodeIds, groupIds, type NodeRef } from '../app/edits';
import type { ChangeSet, Entities } from '../core/Entities';
import type { Edge } from '../core/Edge';
import type { Face } from '../core/Face';
import { drawingBasis, from2D, pointSegment } from '../core/geometry';
import { isPatternTexture, type Texture } from '../core/Material';
import type { Model } from '../core/Model';
import { addPolyline } from '../core/ops/addPolyline';
import { applyFillet, DEFAULT_SEGMENTS, MESSAGES, planFillet } from '../core/ops/fillet';
import { applyCorner, planCorner } from '../core/ops/filletCorner';
import { applyLoopCut, planLoopCut, type CutRequest, type LoopCutPlan } from '../core/ops/loopCut';
import { sweep } from '../core/ops/sweep';
import { offset } from '../core/ops/offset';
import { paintFaces, repaintGroup } from '../core/ops/paint';
import { sameTexture } from '../core/ops/textureMaterial';
import { pushPull } from '../core/ops/pushPull';
import { connectedGeometry, containerBounds, faceArea, verticesOf } from '../core/ops/query';
import type { ViewPreset } from '../render/CameraController';
import { groupOf, orderByGroup } from '../core/textureGroups';
import type { SavedMaterial } from '../io/savedTextureFormat';
import { textureInfo } from '../textures/catalogue';
import type { ToolPreferences } from '../tools/Tool';
import {
  applyTransform,
  rotationMatrix,
  scaleMatrix,
  type SectionMode,
  type TransformSource,
} from '../tools/transformUtils';
import type { Unit } from '../units/units';

/** A point or vector, [x, y, z] in mm, Z up. */
export type Vec3 = [number, number, number];

/** Runs an edit as one undo step and returns its change sets (null when nothing changed). `History` and a merge handle both fit. */
export interface Recorder {
  record(label: string, operation: (entities: Entities) => void, path?: readonly number[]): ChangeSet[] | null;
}

/** A picture of the viewport, for the agent to look at. */
export interface CapturedImage {
  mediaType: 'image/png';
  /** The PNG, base64-encoded. */
  base64: string;
  width: number;
  height: number;
}

/** The view, when there is one (not in Node tests or a headless host). */
export interface AgentView {
  setView(preset: ViewPreset): void;
  zoomExtents(): void;
  capture(): Promise<CapturedImage>;
}

/** The selection, read only. */
export interface SelectionIds {
  readonly edges: ReadonlySet<number>;
  readonly faces: ReadonlySet<number>;
  readonly groups: ReadonlySet<number>;
  readonly instances: ReadonlySet<number>;
  readonly sections: ReadonlySet<number>;
}

/** A texture of the person's list: its id and the material it makes (picture included). */
export interface TextureEntry {
  id: string;
  material: SavedMaterial;
}

/**
 * What the agent tools need from the app. `App` is one host; tests build one from a bare `Model` and
 * `History`; a future MCP bridge can build its own.
 */
export interface AgentHost {
  readonly model: Model;
  readonly recorder: Recorder;
  readonly selection: SelectionIds;
  readonly preferences: ToolPreferences;
  readonly units: { readonly unit: Unit; format(mm: number): string };
  /** Opens a group or instance of the container being edited. False when it is not there. */
  enterContext(id: number): boolean;
  /** Closes the container being edited, one level up. */
  leaveContext(): void;
  /**
   * The person's Textures list, oldest first, read from storage (and filled with the starter set the
   * first time), whether or not they have opened it. A host with no list gives none.
   */
  textures(): Promise<readonly TextureEntry[]>;
  readonly view?: AgentView;
}

/** A mistake in what the agent asked for. The model is unchanged when one is thrown. */
export class ToolError extends Error {}

/** A face the agent can choose by: where it is and which way it points. */
export interface FaceFacts {
  id: number;
  normal: Vec3;
  /** The average of its outer corners. */
  center: Vec3;
  /** mm². */
  area: number;
}

/** What an edit created and removed in the container being edited. */
export interface EditReport {
  changed: boolean;
  created: { faces: FaceFacts[]; edges: number[]; groups: number[]; instances: number[] };
  removed: { faces: number[]; edges: number[]; groups: number[]; instances: number[] };
  /** Said when nothing changed, or to add a detail (for example the id of a new material). */
  note?: string;
}

/** Entities named by id in the container being edited, with an optional whole solid by one of its faces. */
export interface Target {
  faces?: number[];
  edges?: number[];
  groups?: number[];
  instances?: number[];
  /** Adds every face and edge connected to this face: the whole solid it belongs to. */
  connected_to_face?: number;
}

export interface ArrayOptions {
  copy?: boolean;
  /** Number of copies (with `copy`): 3 makes three copies, each one step further. */
  copies?: number;
  /** With `copies`: put the copies between the original and the full move instead of beyond it. */
  divide?: boolean;
}

/** An `EditReport` that also says where each loop cut was made and whether it closed. */
export interface LoopCutReport extends EditReport {
  cuts: { point: Vec3; closed: boolean }[];
}

export type EntityKind = 'faces' | 'edges' | 'groups' | 'instances' | 'materials';

const LIST_LIMIT = 200;
const IDENTITY = new Matrix4();

/**
 * The model as the agent tools see it. Every length is in mm and every angle in degrees. Each edit is
 * one `recorder.record` step in the container being edited and returns an `EditReport`; a mistake
 * throws a `ToolError` before anything changes.
 */
export class ModelApi {
  constructor(readonly host: AgentHost) {}

  private get model(): Model {
    return this.host.model;
  }

  private get entities(): Entities {
    return this.model.activeEntities;
  }

  // ------------------------------------------------------------------ reading

  summary() {
    const e = this.entities;
    return {
      counts: {
        faces: e.faces.size,
        edges: e.edges.size,
        groups: e.groups.size,
        instances: e.instances.size,
        materials: this.model.registry.materials.size,
      },
      bounds: boxFacts(containerBounds(e)),
      edit_context: { path: [...this.model.activeContext], name: this.contextName() },
      display_unit: this.host.units.unit,
      selected: countSelection(this.host.selection),
    };
  }

  list(kind: EntityKind, offsetBy = 0, limit = LIST_LIMIT) {
    const all = this.describeAll(kind);
    return { kind, total: all.length, offset: offsetBy, items: all.slice(offsetBy, offsetBy + limit) };
  }

  selection() {
    const s = this.host.selection;
    return {
      faces: [...s.faces],
      edges: [...s.edges],
      groups: [...s.groups],
      instances: [...s.instances],
      sections: [...s.sections],
    };
  }

  /** Faces pointing along `normal` (within `toleranceDegrees`), nearest to `near` first. */
  findFaces(options: { normal?: Vec3; toleranceDegrees?: number; near?: Vec3; max?: number }): FaceFacts[] {
    const direction = options.normal && this.direction(options.normal, 'normal');
    const minDot = Math.cos(((options.toleranceDegrees ?? 1) * Math.PI) / 180);
    const near = options.near && vec(options.near);
    const found = [...this.entities.faces.values()]
      .filter((face) => !direction || face.normal.dot(direction) >= minDot)
      .map((face) => ({ face, distance: near ? centerOf(face).distanceTo(near) : 0 }));
    if (near) found.sort((a, b) => a.distance - b.distance);
    return found.slice(0, options.max ?? 20).map(({ face }) => faceFacts(face));
  }

  // ------------------------------------------------------------------ drawing

  drawLines(points: Vec3[], closed = false): EditReport {
    if (points.length < 2) throw new ToolError('At least two points are needed');
    const p = points.map(vec);
    return this.edit(closed ? 'Lines' : 'Line', (e) => addPolyline(e, p, { closed }));
  }

  drawRectangle(corner: Vec3, sideA: Vec3, sideB: Vec3): EditReport {
    const o = vec(corner);
    const a = vec(sideA);
    const b = vec(sideB);
    if (a.length() < 1e-3 || b.length() < 1e-3) throw new ToolError('Both sides must be longer than 0');
    if (Math.abs(a.dot(b)) > 1e-6 * a.length() * b.length())
      throw new ToolError('The two sides are not perpendicular. Use draw_lines for any other four-sided shape');
    const points = [o, o.clone().add(a), o.clone().add(a).add(b), o.clone().add(b)];
    return this.edit('Rectangle', (e) => addPolyline(e, points, { closed: true }));
  }

  drawCircle(center: Vec3, normal: Vec3, radius: number, segments?: number): EditReport {
    return this.regular('Circle', 'circle', center, normal, radius, segments ?? this.host.preferences.circleSegments);
  }

  drawPolygon(center: Vec3, normal: Vec3, radius: number, sides?: number): EditReport {
    return this.regular('Polygon', 'polygon', center, normal, radius, sides ?? this.host.preferences.polygonSides);
  }

  /** An arc about `center` from `start`, turning `angleDegrees` counter-clockwise about `normal`. */
  drawArc(center: Vec3, start: Vec3, angleDegrees: number, normal: Vec3, segments?: number): EditReport {
    const c = vec(center);
    const n = this.direction(normal, 'normal');
    const from = vec(start).sub(c);
    const radius = from.length();
    if (radius < 1e-3) throw new ToolError('The start point must not be the centre');
    if (Math.abs(from.dot(n)) > 1e-6 * radius)
      throw new ToolError('The start point must lie in the plane through the centre, perpendicular to the normal');
    const count = segments ?? this.host.preferences.arcSegments;
    const angle = (angleDegrees * Math.PI) / 180;
    const points: Vector3[] = [];
    for (let i = 0; i <= count; i++)
      points.push(
        from
          .clone()
          .applyAxisAngle(n, (angle * i) / count)
          .add(c),
      );
    return this.edit('Arc', (e) =>
      addPolyline(e, points, { closed: false, curve: { kind: 'arc', center: c, normal: n, radius } }),
    );
  }

  // ------------------------------------------------------------------ modifying

  /**
   * Pushes or pulls a face along its normal (negative: into the solid). Past the solid's far face it
   * cuts the opening and makes the rest a block in a new group, as the tool does.
   */
  pushPull(faceId: number, distance: number, keepOriginal = false): EditReport {
    this.face(faceId);
    return this.edit('Push/Pull', (e) => pushPull(e, e.faces.get(faceId)!, distance, { keepOriginal }));
  }

  /** Offsets a face's edges: positive grows the outline, negative shrinks it (drawing a new loop on the face). */
  offset(faceId: number, distance: number): EditReport {
    this.face(faceId);
    return this.edit('Offset', (e) => {
      if (!offset(e, { kind: 'face', face: e.faces.get(faceId)! }, distance).edges.length)
        throw new ToolError(`Face ${faceId} cannot be offset by ${distance} mm`);
    });
  }

  /**
   * Rounds edges that join two flat faces, or a corner of a flat face, with an arc of `radius` made of
   * `segments` flat strips (1 is a chamfer). A radius the faces cannot take is reduced, and the note says so.
   */
  fillet(options: { edges?: number[]; face?: number; corner?: Vec3; radius: number; segments?: number }): EditReport {
    const { edges, face, corner, radius } = options;
    const segments = options.segments ?? DEFAULT_SEGMENTS;
    const hasEdges = edges !== undefined && edges.length > 0;
    const hasCorner = face !== undefined || corner !== undefined;
    if (hasEdges && hasCorner) throw new ToolError('Give either edges or a face with a corner point, not both');
    if (!hasEdges && !hasCorner) throw new ToolError('Give the edges to round, or a face and a corner point on it');
    if (!hasEdges && (face === undefined || corner === undefined))
      throw new ToolError('To round a corner, give both the face and a point at its corner');
    if (!(radius > 0)) throw new ToolError(MESSAGES.radius);

    let used = radius;
    let run: (entities: Entities) => number;
    if (hasEdges) {
      edges.forEach((id) => this.edge(id));
      run = (e) => {
        const out = planFillet(
          e,
          edges.map((id) => e.edges.get(id)!),
          radius,
          segments,
        );
        if (!out.ok) throw new ToolError(out.reason);
        applyFillet(e, out.plan);
        return out.plan.radius;
      };
    } else {
      const target = this.face(face!);
      const at = vec(corner!);
      const vertex = target
        .loops()
        .flat()
        .find((v) => v.position.distanceTo(at) <= 1);
      if (!vertex) throw new ToolError(`The point is not within 1 mm of a corner of face ${face}`);
      const vertexId = vertex.id;
      run = (e) => {
        const f = e.faces.get(face!)!;
        const out = planCorner(e, f, e.vertices.get(vertexId)!, radius, segments);
        if (!out.ok) throw new ToolError(out.reason);
        applyCorner(e, out.plan);
        return out.plan.radius;
      };
    }
    const report = this.edit('Fillet', (e) => {
      used = run(e);
    });
    if (report.changed && used < radius - 1e-6)
      report.note = `The radius was reduced to ${round(used)} mm: the faces could not take ${round(radius)} mm`;
    return report;
  }

  /**
   * Cuts across four-sided faces from `edge` until the cut closes or has to stop: through `point` on
   * the edge, or `cuts` evenly spaced times, or once in the middle. As with the Loop Cut tool, a cut
   * too near a corner is moved, and the note says where to.
   */
  loopCut(options: { edge: number; point?: Vec3; cuts?: number }): LoopCutReport {
    const { point: through, cuts } = options;
    if (through && cuts !== undefined) throw new ToolError('Give either a point or a number of cuts, not both');
    const edge = this.edge(options.edge);
    const start = edge.start.position.clone();
    const end = edge.end.position.clone();
    const length = edge.length();

    let request: CutRequest;
    if (cuts !== undefined) request = { cuts };
    else {
      const on = through && pointSegment(vec(through), start, end);
      if (on && on.dist > 1) throw new ToolError(`The point is not within 1 mm of edge ${edge.id}`);
      request = { distance: on ? on.t * length : length / 2, from: edge.start };
    }

    let plan: LoopCutPlan | undefined;
    const report = this.edit('Loop Cut', (e) => {
      const out = planLoopCut(e, e.edges.get(options.edge)!, request);
      if (!out.ok) throw new ToolError(out.reason);
      plan = out.plan;
      applyLoopCut(e, out.plan);
    });
    const made = plan!.cuts.map((cut) => ({
      point: point(start.clone().lerp(end, cut.at / length)),
      closed: cut.closed,
    }));
    if (plan!.moved) report.note = `The cut cannot go nearer a corner: it was made at [${made[0]!.point.join(', ')}]`;
    return { ...report, cuts: made };
  }

  /** Sweeps a profile face along a chain of edges. */
  sweep(profileFaceId: number, pathEdgeIds: number[]): EditReport {
    this.face(profileFaceId);
    pathEdgeIds.forEach((id) => this.edge(id));
    return this.edit('Sweep', (e) => {
      const path = pathEdgeIds.map((id) => e.edges.get(id)!);
      if (!sweep(e, e.faces.get(profileFaceId)!, path))
        throw new ToolError(
          'Sweep needs the path to be one chain of connected edges, starting at a corner of the profile, roughly perpendicular to it',
        );
    });
  }

  move(target: Target, vector: Vec3, options: ArrayOptions = {}): EditReport {
    const v = vec(vector);
    const { count, copy } = arrayOf(options);
    const step = options.divide ? v.clone().divideScalar(count) : v;
    const matrices = range(count).map((i) => {
      const d = step.clone().multiplyScalar(i);
      return new Matrix4().makeTranslation(d.x, d.y, d.z);
    });
    return this.transform('Move', target, matrices, copy, 'alongNormal');
  }

  rotate(target: Target, origin: Vec3, axis: Vec3, angleDegrees: number, options: ArrayOptions = {}): EditReport {
    const center = vec(origin);
    const a = this.direction(axis, 'axis');
    const { count, copy } = arrayOf(options);
    const angle = (angleDegrees * Math.PI) / 180;
    const step = options.divide ? angle / count : angle;
    const matrices = range(count).map((i) => rotationMatrix(center, a, step * i));
    return this.transform('Rotate', target, matrices, copy, 'turn');
  }

  scale(target: Target, origin: Vec3, factors: Vec3): EditReport {
    if (factors.some((f) => Math.abs(f) < 1e-9)) throw new ToolError('A scale factor of 0 would flatten the geometry');
    return this.transform('Scale', target, [scaleMatrix(vec(origin), vec(factors))], false, 'keep');
  }

  erase(target: Target): EditReport {
    const ids = this.resolveTarget(target);
    return this.edit('Erase', (e) => eraseIds(e, ids));
  }

  // ------------------------------------------------------------------ organising

  makeGroup(target: Target, name = 'Group'): EditReport {
    const ids = this.resolveTarget(target);
    return this.edit('Make Group', (e) => {
      if (groupIds(e, ids, name) === undefined) throw new ToolError('Nothing could be grouped');
    });
  }

  makeComponent(target: Target, name = 'Component'): EditReport {
    const ids = this.resolveTarget(target);
    return this.edit('Make Component', (e) => {
      if (componentIds(e, ids, name) === undefined) throw new ToolError('Nothing could be made into a component');
    });
  }

  explode(groups: number[] = [], instances: number[] = []): EditReport {
    groups.forEach((id) => this.group(id));
    instances.forEach((id) => this.instance(id));
    const nodes: NodeRef[] = [
      ...groups.map((id) => ({ kind: 'group' as const, id })),
      ...instances.map((id) => ({ kind: 'instance' as const, id })),
    ];
    return this.edit('Explode', (e) => explodeIds(e, nodes));
  }

  rename(kind: 'group' | 'instance', id: number, name: string): EditReport {
    if (!name.trim()) throw new ToolError('The name must not be empty');
    if (kind === 'group') this.group(id);
    else this.instance(id);
    return this.edit('Rename', (e) =>
      kind === 'group' ? e.updateGroup(id, { name }) : e.updateInstance(id, { name }),
    );
  }

  /** Opens a group or instance for editing. Not an undo step, as double-clicking is not. */
  enterContext(id: number) {
    if (!this.entities.groups.has(id) && !this.entities.instances.has(id))
      throw new ToolError(`There is no group or component instance ${id} in ${this.contextName()}`);
    if (!this.host.enterContext(id)) throw new ToolError(`Group or component ${id} cannot be opened`);
    return this.summary();
  }

  leaveContext() {
    if (!this.model.activeContext.length) throw new ToolError('Already editing the top level');
    this.host.leaveContext();
    return this.summary();
  }

  // ------------------------------------------------------------------ materials

  /**
   * The person's Textures, in the order the Materials panel shows them (by group, the oldest first),
   * without their pictures. Reads only: the model, the selection, the history and the list are not
   * changed. `color` is the texture's average colour; `tint` and `opacity` are given only when the
   * texture was saved with a colour or translucency.
   */
  async listTextures() {
    const entries = orderByGroup(await this.host.textures(), (e) => groupOf(e.material));
    const textures = entries.map(({ id, material }) => {
      const t = material.texture;
      const average = isPatternTexture(t) ? textureInfo(t.pattern)?.color : t.average;
      return {
        id,
        name: material.name,
        group: groupOf(material) ?? null,
        width: t.width,
        height: t.height,
        turned: t.turned === true,
        color: average ?? material.color,
        ...(material.color.toLowerCase() !== '#ffffff' && { tint: material.color }),
        ...(material.opacity !== 1 && { opacity: material.opacity }),
      };
    });
    return {
      count: textures.length,
      textures,
      ...(textures.length === 0 && {
        note: 'There are no textures. The person can add some in the Materials panel (Textures: Get Textures…, Import from .boxe…, Import Image…).',
      }),
    };
  }

  /**
   * The texture of the person's list that `asked` names: an id, or a name in any letter case that one
   * texture has. Throws a `ToolError` saying how to list the textures, or giving the ids of those that
   * share a name.
   */
  private async findTexture(asked: string): Promise<TextureEntry> {
    const entries = await this.host.textures();
    const byId = entries.find((e) => e.id === asked);
    if (byId) return byId;
    const named = entries.filter((e) => e.material.name.toLowerCase() === asked.trim().toLowerCase());
    if (named.length === 1) return named[0]!;
    if (named.length > 1)
      throw new ToolError(
        `Several textures are named "${asked}" (ids ${named.map((e) => e.id).join(', ')}). Use one of the ids`,
      );
    throw new ToolError(
      `There is no texture "${asked}" in the person's Textures. list_textures shows the textures there are`,
    );
  }

  /**
   * Adds a material, or returns the one that already has this name. With a texture of the person's list
   * (its id, or its name) what is not given is as the list has it: the colour (white shows the texture
   * as it is), the opacity, the size of one repeat, the quarter turn and the group. A name that is taken
   * by a material without that texture, size or turn is an error that names the existing material, so
   * nothing is silently reused for something it is not.
   */
  async createMaterial(
    name: string,
    color: string | undefined,
    opacity?: number,
    texture?: { pattern?: string; width?: number; height?: number; turned?: boolean },
  ): Promise<EditReport & { material: string }> {
    if (!name.trim()) throw new ToolError('The name must not be empty');
    const asked = texture?.pattern !== undefined;
    if (!asked && (texture?.width !== undefined || texture?.height !== undefined || texture?.turned !== undefined))
      throw new ToolError('A texture size or turn needs a texture: give the texture id as well');
    if (color === undefined && !asked) throw new ToolError('A colour (#rrggbb) or a texture is needed');
    if (color !== undefined && !/^#[0-9a-fA-F]{6}$/.test(color))
      throw new ToolError('The colour must look like #rrggbb');
    for (const [label, value] of [
      ['width', texture?.width],
      ['height', texture?.height],
    ] as const)
      if (value !== undefined && !(value > 0 && Number.isFinite(value)))
        throw new ToolError(`The texture ${label} must be above zero (mm)`);
    const entry = asked ? await this.findTexture(texture.pattern!) : undefined;

    // What the material would have: the entry's texture, with the size and the turn given.
    const wanted: Texture | undefined = entry && {
      ...structuredClone(entry.material.texture),
      width: texture!.width ?? entry.material.texture.width,
      height: texture!.height ?? entry.material.texture.height,
    };
    if (wanted) {
      const turned = texture!.turned ?? entry!.material.texture.turned === true;
      if (turned) wanted.turned = true;
      else delete wanted.turned;
    }

    const existing = [...this.model.registry.materials.values()].find((m) => m.name === name);
    if (existing) {
      if (wanted && !(existing.texture && sameTexture(existing.texture, wanted)))
        throw new ToolError(
          `A material named "${name}" already exists (${existing.id}) without that texture, size or turn. Paint with ${existing.id}, or choose another name`,
        );
      return { ...emptyReport(`Material "${name}" already exists`), material: existing.id };
    }

    let id = '';
    const report = this.edit('New Material', (e) => {
      id = e.addMaterial(
        name,
        (color ?? entry?.material.color ?? '#ffffff').toLowerCase(),
        opacity ?? entry?.material.opacity ?? 1,
      ).id;
      if (wanted) e.updateMaterial(id, { texture: wanted });
      if (entry?.material.group) e.updateMaterial(id, { group: entry.material.group });
    });
    return { ...report, note: `Created material ${id}`, material: id };
  }

  /** `repaintContents`: a group's faces and groups lose their own paint, so all of it shows `materialId`. */
  paint(
    materialId: string,
    target: Target,
    side: 'front' | 'back' | 'both' = 'front',
    repaintContents = false,
  ): EditReport {
    if (!this.model.registry.materials.has(materialId)) throw new ToolError(`There is no material ${materialId}`);
    const ids = this.resolveTarget(target);
    return this.edit('Paint', (e) => {
      const faces = ids.faces.map((id) => e.faces.get(id)!);
      if (side !== 'back') paintFaces(e, faces, materialId, 'front');
      if (side !== 'front') paintFaces(e, faces, materialId, 'back');
      for (const id of ids.groups) {
        if (repaintContents) repaintGroup(e, id, materialId);
        else e.updateGroup(id, { material: materialId });
      }
      for (const id of ids.instances) e.updateInstance(id, { material: materialId });
    });
  }

  // ------------------------------------------------------------------ view

  setView(preset?: ViewPreset, zoomExtents = false) {
    const view = this.view();
    if (preset) view.setView(preset);
    if (zoomExtents) view.zoomExtents();
    return { view: preset ?? 'unchanged', zoomed_to_extents: zoomExtents };
  }

  capture(): Promise<CapturedImage> {
    return this.view().capture();
  }

  // ------------------------------------------------------------------ helpers

  /**
   * Runs `operation` as one step and reports what it created and removed in the container being
   * edited. Groups and instances are compared before and after, as the change set does not tell
   * a new one from an edited one.
   */
  private edit(label: string, operation: (entities: Entities) => void): EditReport {
    const e = this.entities;
    const groupsBefore = new Set(e.groups.keys());
    const instancesBefore = new Set(e.instances.keys());
    const changes = this.host.recorder.record(label, operation);
    if (!changes) return emptyReport('Nothing changed');
    const here = changes.filter((c) => c.container === e);
    const ids = (pick: (c: ChangeSet) => Iterable<number>) => new Set(here.flatMap((c) => [...pick(c)]));
    const addedFaces = ids((c) => c.added.faces);
    const addedEdges = ids((c) => c.added.edges);
    const removedFaces = ids((c) => c.removed.faces);
    const removedEdges = ids((c) => c.removed.edges);
    return {
      changed: true,
      created: {
        faces: [...addedFaces].flatMap((id) => e.faces.get(id) ?? []).map(faceFacts),
        edges: [...addedEdges].filter((id) => e.edges.has(id)),
        groups: [...e.groups.keys()].filter((id) => !groupsBefore.has(id)),
        instances: [...e.instances.keys()].filter((id) => !instancesBefore.has(id)),
      },
      removed: {
        faces: [...removedFaces].filter((id) => !e.faces.has(id)),
        edges: [...removedEdges].filter((id) => !e.edges.has(id)),
        groups: [...groupsBefore].filter((id) => !e.groups.has(id)),
        instances: [...instancesBefore].filter((id) => !e.instances.has(id)),
      },
    };
  }

  private regular(
    label: string,
    kind: 'circle' | 'polygon',
    center: Vec3,
    normal: Vec3,
    radius: number,
    segments: number,
  ): EditReport {
    if (radius < 1e-3) throw new ToolError('The radius must be greater than 0');
    const c = vec(center);
    const n = this.direction(normal, 'normal');
    const basis = drawingBasis(n, c);
    const points = range(segments).map((i) => {
      const a = ((i - 1) / segments) * Math.PI * 2;
      return from2D(basis, { x: radius * Math.cos(a), y: radius * Math.sin(a) });
    });
    return this.edit(label, (e) =>
      addPolyline(e, points, { closed: true, curve: { kind, center: c, normal: n, radius } }),
    );
  }

  private transform(
    label: string,
    target: Target,
    matrices: Matrix4[],
    copy: boolean,
    sections: SectionMode,
  ): EditReport {
    const ids = this.resolveTarget(target);
    // A transform that leaves everything where it is (a move by [0, 0, 0], a turn by 0°) would
    // still rewrite group transforms; say that nothing changed instead of recording a step.
    if (matrices.every((m) => m.equals(IDENTITY))) return emptyReport('Nothing changed');
    const source: TransformSource = {
      vertexIds: [
        ...verticesOf(
          ids.edges.map((id) => this.entities.edges.get(id)!),
          ids.faces.map((id) => this.entities.faces.get(id)!),
        ),
      ].map((v) => v.id),
      edgeIds: ids.edges,
      faceIds: ids.faces,
      groupIds: ids.groups,
      instanceIds: ids.instances,
    };
    return this.edit(label, (e) => applyTransform(e, source, matrices, { copy, sections }));
  }

  /** Checks every id of `target` and expands `connected_to_face`. Throws when an id is not in the container. */
  private resolveTarget(target: Target): { faces: number[]; edges: number[]; groups: number[]; instances: number[] } {
    const faces = new Set((target.faces ?? []).map((id) => this.face(id).id));
    const edges = new Set((target.edges ?? []).map((id) => this.edge(id).id));
    const groups = new Set((target.groups ?? []).map((id) => this.group(id)));
    const instances = new Set((target.instances ?? []).map((id) => this.instance(id)));
    if (target.connected_to_face !== undefined) {
      const solid = connectedGeometry([], [this.face(target.connected_to_face)]);
      for (const f of solid.faces) faces.add(f.id);
      for (const e of solid.edges) edges.add(e.id);
    }
    if (!faces.size && !edges.size && !groups.size && !instances.size)
      throw new ToolError('Nothing to act on: give faces, edges, groups, instances or connected_to_face');
    return { faces: [...faces], edges: [...edges], groups: [...groups], instances: [...instances] };
  }

  private face(id: number): Face {
    const face = this.entities.faces.get(id);
    if (!face) throw new ToolError(`There is no face ${id} in ${this.contextName()}`);
    return face;
  }

  private edge(id: number): Edge {
    const edge = this.entities.edges.get(id);
    if (!edge) throw new ToolError(`There is no edge ${id} in ${this.contextName()}`);
    return edge;
  }

  private group(id: number): number {
    if (!this.entities.groups.has(id)) throw new ToolError(`There is no group ${id} in ${this.contextName()}`);
    return id;
  }

  private instance(id: number): number {
    if (!this.entities.instances.has(id))
      throw new ToolError(`There is no component instance ${id} in ${this.contextName()}`);
    return id;
  }

  private direction(value: Vec3, name: string): Vector3 {
    const v = vec(value);
    if (v.length() < 1e-9) throw new ToolError(`The ${name} must not be [0, 0, 0]`);
    return v.normalize();
  }

  private view(): AgentView {
    if (!this.host.view) throw new ToolError('No view is available here, so the view cannot be set or captured');
    return this.host.view;
  }

  /** "the top level", or the open group's or component's name and id. */
  private contextName(): string {
    const path = this.model.activeContext;
    if (!path.length) return 'the top level';
    const id = path[path.length - 1]!;
    const parent = this.model.resolve(path.slice(0, -1));
    const node = parent?.groups.get(id) ?? parent?.instances.get(id);
    return `"${node?.name ?? '?'}" (${id})`;
  }

  private describeAll(kind: EntityKind): unknown[] {
    const e = this.entities;
    switch (kind) {
      case 'faces':
        return [...e.faces.values()].map((f) => ({
          ...faceFacts(f),
          ...(f.frontMaterial && { front_material: f.frontMaterial }),
          ...(f.backMaterial && { back_material: f.backMaterial }),
        }));
      case 'edges':
        return [...e.edges.values()].map((edge) => ({
          id: edge.id,
          start: point(edge.start.position),
          end: point(edge.end.position),
          ...(edge.curveId && { curve: edge.curveId }),
        }));
      case 'groups':
        return [...e.groups.values()].map((g) => ({
          id: g.id,
          name: g.name,
          bounds: boxFacts(containerBounds(g.entities)?.applyMatrix4(g.transform) ?? null),
          ...(g.material && { material: g.material }),
          ...(g.hidden && { hidden: true }),
          ...(g.locked && { locked: true }),
        }));
      case 'instances':
        return [...e.instances.values()].map((i) => {
          const definition = this.model.registry.definitions.get(i.definition);
          return {
            id: i.id,
            name: i.name,
            component: definition?.name,
            bounds: boxFacts((definition && containerBounds(definition.entities)?.applyMatrix4(i.transform)) ?? null),
            ...(i.material && { material: i.material }),
            ...(i.hidden && { hidden: true }),
            ...(i.locked && { locked: true }),
          };
        });
      case 'materials':
        return [...this.model.registry.materials.values()].map((m) => ({
          id: m.id,
          name: m.name,
          color: m.color,
          opacity: m.opacity,
          // An image shows as `image` with its size and turn, never its data (it is large, and not for an agent).
          ...(groupOf(m) !== undefined && m.texture && { group: groupOf(m) }),
          ...(m.texture && {
            texture: isPatternTexture(m.texture) ? m.texture.pattern : 'image',
            texture_width: m.texture.width,
            texture_height: m.texture.height,
            texture_turned: m.texture.turned === true,
          }),
        }));
    }
  }
}

// --------------------------------------------------------------------------------------------

function vec([x, y, z]: Vec3): Vector3 {
  return new Vector3(x, y, z);
}

/** Lengths to a thousandth of a mm, so reports stay short. */
function round(n: number, places = 3): number {
  const f = 10 ** places;
  const r = Math.round(n * f) / f;
  return r === 0 ? 0 : r; // no -0
}

function point(p: Vector3, places = 3): Vec3 {
  return [round(p.x, places), round(p.y, places), round(p.z, places)];
}

function centerOf(face: Face): Vector3 {
  const c = new Vector3();
  for (const v of face.outer) c.add(v.position);
  return c.divideScalar(face.outer.length);
}

function faceFacts(face: Face): FaceFacts {
  return { id: face.id, normal: point(face.normal, 4), center: point(centerOf(face)), area: round(faceArea(face)) };
}

function boxFacts(box: Box3 | null): { min: Vec3; max: Vec3 } | null {
  return box ? { min: point(box.min), max: point(box.max) } : null;
}

function countSelection(s: SelectionIds): number {
  return s.edges.size + s.faces.size + s.groups.size + s.instances.size + s.sections.size;
}

function emptyReport(note: string): EditReport {
  return {
    changed: false,
    created: { faces: [], edges: [], groups: [], instances: [] },
    removed: { faces: [], edges: [], groups: [], instances: [] },
    note,
  };
}

/** 1 … n. */
function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i + 1);
}

function arrayOf(options: ArrayOptions): { count: number; copy: boolean } {
  const count = options.copies ?? 1;
  if (count > 1 && options.copy === false) throw new ToolError('copies needs copy: true');
  return { count, copy: options.copy ?? count > 1 };
}
