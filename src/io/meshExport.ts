import { Matrix3, Vector3 } from 'three';
import type { Entities } from '../core/Entities';
import type { Material } from '../core/Material';
import { effectiveMaterial, isPatternTexture, parseColor } from '../core/Material';
import type { Model } from '../core/Model';
import { type FaceVisit, walkFaces, walkFacesIn } from '../core/ops/query';
import { triangulate } from '../core/ops/triangulate';
import { textureInfo } from '../textures/catalogue';

/**
 * Triangles for export, built from the model, not from the render buffers: the render buffers are
 * chunked, shared between instances and dimmed. Positions are in millimetres, in the world's Z-up
 * axes, with groups and instances placed by their transforms. Each triangle is counter-clockwise seen
 * from outside.
 */
export interface ExportMaterial {
  /** The model's material id, or null for the default look. */
  id: string | null;
  name: string;
  color: [number, number, number];
  opacity: number;
}

export interface ExportPart {
  material: ExportMaterial;
  /** Range in vertices (three per triangle) within `positions` and `normals`. */
  start: number;
  count: number;
}

export interface ExportMesh {
  positions: Float32Array;
  normals: Float32Array;
  /** Triangles grouped by material. */
  parts: ExportPart[];
  triangleCount: number;
}

export const DEFAULT_EXPORT_MATERIAL: ExportMaterial = {
  id: null,
  name: 'Default',
  color: [0.953, 0.945, 0.925],
  opacity: 1,
};

/**
 * The colour a material exports as. These formats carry no textures here, so a library texture
 * exports as its average colour times the material's colour (the tint, as when drawn), and so does
 * an image that has an average colour; an image without one, or a texture this version does not
 * have, exports as the colour alone.
 */
function exportColor(material: Material): [number, number, number] {
  const color = parseColor(material.color);
  const texture = material.texture;
  const averageColor = !texture
    ? undefined
    : isPatternTexture(texture)
      ? textureInfo(texture.pattern)?.color
      : texture.average;
  if (!averageColor) return color;
  const average = parseColor(averageColor);
  return [color[0] * average[0], color[1] * average[1], color[2] * average[2]];
}

/**
 * Builds the mesh. A face is exported with its front material (its own, else the one a
 * painted group or instance passes down); the back material is not exported, because
 * these formats have one-sided surfaces and the front is the outside.
 */
export function buildMesh(visits: Iterable<FaceVisit>, materials: ReadonlyMap<string, Material>): ExportMesh {
  const groups = new Map<string, { material: ExportMaterial; positions: number[]; normals: number[] }>();
  const scratchPositions: number[] = [];
  const scratchNormals: number[] = [];
  const point = new Vector3();

  for (const { face, matrix, inherited } of visits) {
    scratchPositions.length = 0;
    scratchNormals.length = 0;
    triangulate(face, scratchPositions, scratchNormals);
    if (!scratchPositions.length) continue;

    const material = effectiveMaterial(materials, face.frontMaterial, inherited);
    const key = material?.id ?? '';
    let group = groups.get(key);
    if (!group) {
      group = {
        material: material
          ? { id: material.id, name: material.name, color: exportColor(material), opacity: material.opacity }
          : DEFAULT_EXPORT_MATERIAL,
        positions: [],
        normals: [],
      };
      groups.set(key, group);
    }

    const normalMatrix = new Matrix3().getNormalMatrix(matrix);
    const mirrored = matrix.determinant() < 0; // a mirrored group turns the winding inside out
    const normal = face.normal.clone().applyMatrix3(normalMatrix).normalize();
    for (let t = 0; t < scratchPositions.length; t += 9) {
      const corners = [0, 1, 2].map((k) =>
        point
          .set(scratchPositions[t + k * 3]!, scratchPositions[t + k * 3 + 1]!, scratchPositions[t + k * 3 + 2]!)
          .applyMatrix4(matrix)
          .toArray(),
      );
      if (mirrored) [corners[1], corners[2]] = [corners[2]!, corners[1]!];
      for (const c of corners) {
        group.positions.push(c[0]!, c[1]!, c[2]!);
        group.normals.push(normal.x, normal.y, normal.z);
      }
    }
  }

  const all = [...groups.values()];
  const total = all.reduce((n, g) => n + g.positions.length, 0);
  const positions = new Float32Array(total);
  const normals = new Float32Array(total);
  const parts: ExportPart[] = [];
  let offset = 0;
  for (const g of all) {
    positions.set(g.positions, offset);
    normals.set(g.normals, offset);
    parts.push({ material: g.material, start: offset / 3, count: g.positions.length / 3 });
    offset += g.positions.length;
  }
  return { positions, normals, parts, triangleCount: total / 9 };
}

// ------------------------------------------------------------- what to export

/** Every visible face of the model. */
export function visitsForModel(model: Model): FaceVisit[] {
  const out: FaceVisit[] = [];
  walkFaces(model.root, (v) => out.push(v));
  return out;
}

/** The material passed down by the groups and instances on the way to a container. */
function inheritedAt(model: Model, path: readonly number[]): string | undefined {
  let container: Entities = model.root;
  let inherited: string | undefined;
  for (const id of path) {
    const group = container.groups.get(id);
    const instance = container.instances.get(id);
    const item = group ?? instance;
    inherited = item?.material ?? inherited;
    const next = group?.entities ?? (instance && model.registry.definitions.get(instance.definition)?.entities);
    if (!next) break;
    container = next;
  }
  return inherited;
}

export interface SelectionIds {
  faces: ReadonlySet<number>;
  groups: ReadonlySet<number>;
  instances: ReadonlySet<number>;
}

/** The selected faces, groups and component instances of the container being edited. */
export function visitsForSelection(model: Model, selection: SelectionIds): FaceVisit[] {
  const entities = model.activeEntities;
  const world = model.activeTransform;
  const inherited = inheritedAt(model, model.activeContext);
  const out: FaceVisit[] = [];
  for (const id of selection.faces) {
    const face = entities.faces.get(id);
    if (face) out.push({ face, matrix: world, inherited });
  }
  for (const id of selection.groups) {
    const group = entities.groups.get(id);
    if (group)
      walkFacesIn(group.entities, world.clone().multiply(group.transform), group.material ?? inherited, (v) =>
        out.push(v),
      );
  }
  for (const id of selection.instances) {
    const instance = entities.instances.get(id);
    const definition = instance && model.registry.definitions.get(instance.definition);
    if (instance && definition)
      walkFacesIn(
        definition.entities,
        world.clone().multiply(instance.transform),
        instance.material ?? inherited,
        (v) => out.push(v),
      );
  }
  return out;
}

// --------------------------------------------------------------------- checks

export interface MeshReport {
  triangles: number;
  /** Edges that only one triangle uses: a hole in the surface. */
  openEdges: number;
  /** Edges shared by triangles that disagree about direction, or by more than two. */
  inconsistentEdges: number;
  /** Every edge has two triangles that agree: a closed, consistently turned surface. */
  closed: boolean;
  /** Enclosed volume (mm³), meaningful when `closed`. */
  volume: number;
  /** Closed, but turned inside out (negative volume). */
  inverted: boolean;
}

/** Joins points that are closer than this (mm) when looking for shared edges. */
const WELD = 0.01;

/**
 * Checks the surface a slicer will see: every edge must be used by exactly two triangles
 * that run it in opposite directions. Reports what is not.
 */
export function analyzeMesh(mesh: ExportMesh): MeshReport {
  const ids = new Map<string, number>();
  const weld = (i: number): number => {
    const key = `${Math.round(mesh.positions[i * 3]! / WELD)},${Math.round(mesh.positions[i * 3 + 1]! / WELD)},${Math.round(mesh.positions[i * 3 + 2]! / WELD)}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
    }
    return id;
  };
  const directed = new Map<string, number>();
  let triangles = 0;
  let volume = 0;
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  for (let t = 0; t < mesh.triangleCount; t++) {
    const [i, j, k] = [t * 3, t * 3 + 1, t * 3 + 2];
    const [u, v, w] = [weld(i), weld(j), weld(k)];
    if (u === v || v === w || u === w) continue; // a sliver that collapsed: it has no edges of its own
    triangles++;
    for (const [from, to] of [
      [u, v],
      [v, w],
      [w, u],
    ] as const) {
      const key = `${from}>${to}`;
      directed.set(key, (directed.get(key) ?? 0) + 1);
    }
    a.fromArray(mesh.positions, i * 3);
    b.fromArray(mesh.positions, j * 3);
    c.fromArray(mesh.positions, k * 3);
    volume += a.dot(b.clone().cross(c)) / 6;
  }
  let openEdges = 0;
  let inconsistentEdges = 0;
  const seen = new Set<string>();
  for (const key of directed.keys()) {
    const [from, to] = key.split('>').map(Number) as [number, number];
    const pair = from < to ? `${from}|${to}` : `${to}|${from}`;
    if (seen.has(pair)) continue;
    seen.add(pair);
    const forward = directed.get(`${from}>${to}`) ?? 0;
    const backward = directed.get(`${to}>${from}`) ?? 0;
    if (forward === 1 && backward === 1) continue;
    if (forward + backward === 1) openEdges++;
    else inconsistentEdges++;
  }
  const closed = triangles > 0 && openEdges === 0 && inconsistentEdges === 0;
  return { triangles, openEdges, inconsistentEdges, closed, volume, inverted: closed && volume < 0 };
}

/** Takes a point from the model's axes (millimetres, Z up) to glTF's and OBJ's (metres, Y up). */
export function toMetresYUp(x: number, y: number, z: number, scale = 0.001): [number, number, number] {
  return [x * scale, z * scale, -y * scale];
}
