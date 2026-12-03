import { Matrix4, Vector3 } from 'three';
import { type FbxArray, type FbxNode, type FbxValue, readFbxContainer } from './fbxContainer';
import { ImportError, MAX_IMPORT_TRIANGLES, type SoupMaterial, type TriangleSoup, emptySoup, toHex } from './soup';

/** Models nested deeper than this (or in a loop) are refused. */
const MAX_MODEL_DEPTH = 64;
/** FBX counts lengths in centimetres: one unit-scale factor is this many millimetres. */
const MM_PER_FACTOR = 10;

interface Settings {
  up: number;
  upSign: number;
  front: number;
  frontSign: number;
  coord: number;
  coordSign: number;
  unitFactor: number;
}

interface Model {
  name: string;
  /** Its own transform: translation, pre-rotation, rotation, inverse post-rotation and scale. */
  local: Matrix4;
  /** The transform of its geometry alone (not of its children). */
  geometric: Matrix4;
  parent: number | null;
}

interface Geometry {
  vertices: FbxArray;
  indices: FbxArray;
  /** `ByPolygon`, `AllSame`, or null when the geometry has no material layer. */
  mapping: string | null;
  slots: FbxArray | null;
}

/**
 * Reads the mesh models of an FBX file (binary or ASCII, version 7.0 or later) into triangles, in
 * millimetres and Z up: each model is placed by its own transform and its parents', polygons are
 * fanned, and each material's diffuse colour and opacity are kept. Lengths follow the file's unit
 * setting and its up axis becomes Z. Skinning, animation, pivots, offsets, cameras, lights and
 * textures are not read.
 */
export function parseFbx(bytes: Uint8Array): TriangleSoup {
  const file = readFbxContainer(bytes);
  if (file.version < 7000) {
    const which = file.version
      ? `This is an FBX ${Math.floor(file.version / 1000)}.${Math.floor((file.version % 1000) / 100)} file`
      : 'This FBX file does not say which version it is';
    throw new ImportError(
      `${which}, and FBX 7.0 or later is needed. Save it again as FBX 2011 or newer from the program that made it.`,
    );
  }
  const top = (name: string) => file.nodes.find((n) => n.name === name);
  const objects = top('Objects');
  if (!objects) throw new ImportError('The FBX file has no objects to import.');

  const scene = sceneMatrix(readSettings(top('GlobalSettings')));

  const models = new Map<number, Model>();
  const geometries = new Map<number, Geometry>();
  const materials = new Map<number, SoupMaterial>();
  for (const node of objects.children) {
    const id = node.props[0];
    if (typeof id !== 'number') continue;
    if (node.name === 'Model') models.set(id, readModel(node));
    else if (node.name === 'Geometry' && node.props[2] === 'Mesh') {
      const geometry = readGeometry(node);
      if (geometry) geometries.set(id, geometry);
    } else if (node.name === 'Material') materials.set(id, readMaterial(node));
  }

  // Connections link a child object to its parent: a model to its parent model, a geometry or a
  // material to the model that shows or uses it (materials in the order of the model's slots).
  const geometryOf = new Map<number, number>();
  const materialsOf = new Map<number, number[]>();
  for (const c of top('Connections')?.children ?? []) {
    if (c.name !== 'C' || c.props[0] !== 'OO') continue;
    const child = c.props[1];
    const parent = c.props[2];
    if (typeof child !== 'number' || typeof parent !== 'number') continue;
    const model = models.get(child);
    if (model) model.parent = models.has(parent) ? parent : null;
    else if (models.has(parent) && geometries.has(child)) geometryOf.set(parent, child);
    else if (models.has(parent) && materials.has(child))
      materialsOf.set(parent, [...(materialsOf.get(parent) ?? []), child]);
  }

  const worlds = new Map<number, Matrix4>();
  const world = (id: number, depth = 0): Matrix4 => {
    const known = worlds.get(id);
    if (known) return known;
    if (depth > MAX_MODEL_DEPTH) throw new ImportError('The FBX file has models nested too deeply, or in a loop.');
    const model = models.get(id)!;
    const own = model.local;
    const matrix =
      model.parent === null
        ? own.clone()
        : world(model.parent, depth + 1)
            .clone()
            .multiply(own);
    worlds.set(id, matrix);
    return matrix;
  };

  const soup = emptySoup();
  const soupMaterial = new Map<number, number>();
  const perTriangle: number[] = [];
  const point = new Vector3();

  for (const [id, model] of models) {
    const geometryId = geometryOf.get(id);
    const geometry = geometryId === undefined ? undefined : geometries.get(geometryId);
    if (!geometry) continue;
    const { vertices, indices } = geometry;
    if (vertices.length % 3 !== 0)
      throw new ImportError('The FBX file has a vertex list that is not a whole number of points.');
    const vertexCount = vertices.length / 3;
    const total = scene.clone().multiply(world(id)).multiply(model.geometric);
    // A transform that mirrors (a negative scale, or axes of the other handedness) turns every
    // polygon inside out, so the winding is reversed to keep faces outward.
    const mirrored = total.determinant() < 0;
    const first = soup.vertices.length / 3;
    for (let k = 0; k < vertexCount; k++) {
      point.set(vertices[k * 3]!, vertices[k * 3 + 1]!, vertices[k * 3 + 2]!).applyMatrix4(total);
      soup.vertices.push(point.x, point.y, point.z);
    }

    const slots = materialsOf.get(id) ?? [];
    const slotMaterial = (slot: number): number => {
      const materialId = slots[slot];
      const material = materialId === undefined ? undefined : materials.get(materialId);
      if (!material || materialId === undefined) return -1;
      let index = soupMaterial.get(materialId);
      if (index === undefined) {
        index = soup.materials.length;
        soup.materials.push(material);
        soupMaterial.set(materialId, index);
      }
      return index;
    };

    let polygon = 0;
    let corners: number[] = [];
    for (let k = 0; k < indices.length; k++) {
      const raw = indices[k]!;
      const last = raw < 0;
      const vertex = last ? -raw - 1 : raw;
      if (!Number.isInteger(vertex) || vertex >= vertexCount)
        throw new ImportError('The FBX file has a polygon that refers to a vertex that does not exist.');
      corners.push(vertex);
      if (!last) continue;
      if (corners.length >= 3) {
        const slot =
          geometry.mapping === 'ByPolygon'
            ? (geometry.slots?.[polygon] ?? 0)
            : geometry.mapping === 'AllSame'
              ? (geometry.slots?.[0] ?? 0)
              : 0; // no material layer: the model's first material, if it has one
        const material = slotMaterial(slot);
        const triangles = corners.length - 2;
        if (soup.triangles.length / 3 + triangles > MAX_IMPORT_TRIANGLES)
          throw new ImportError('The FBX file has more triangles tha Boxelino can import.');
        for (let t = 1; t + 1 < corners.length; t++) {
          const [a, b, c] = [corners[0]!, corners[t]!, corners[t + 1]!];
          soup.triangles.push(first + a, first + (mirrored ? c : b), first + (mirrored ? b : c));
          perTriangle.push(material);
        }
      }
      corners = [];
      polygon++;
    }
    if (corners.length) throw new ImportError('The FBX file has a polygon list that ends in the middle of a polygon.');
  }

  if (!soup.triangles.length) throw new ImportError('The FBX file has no meshes to import.');
  if (soup.materials.length) soup.triangleMaterial = perTriangle;
  return soup;
}

// ------------------------------------------------------------------------------- properties

/** The `Properties70` of a node: each property's values (after its name, type, label and flags). */
function properties(node: FbxNode | undefined): Map<string, FbxValue[]> {
  const out = new Map<string, FbxValue[]>();
  const list = node?.children.find((c) => c.name === 'Properties70');
  for (const p of list?.children ?? []) {
    if (p.name === 'P' && typeof p.props[0] === 'string') out.set(p.props[0], p.props.slice(4));
  }
  return out;
}

function numberOf(props: Map<string, FbxValue[]>, name: string, fallback: number): number {
  const v = props.get(name)?.[0];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function vectorOf(
  props: Map<string, FbxValue[]>,
  name: string,
  fallback: [number, number, number],
): [number, number, number] {
  const v = props.get(name);
  if (!v || v.length < 3) return fallback;
  const [x, y, z] = v;
  return typeof x === 'number' && typeof y === 'number' && typeof z === 'number' ? [x, y, z] : fallback;
}

function readSettings(node: FbxNode | undefined): Settings {
  const p = properties(node);
  return {
    up: numberOf(p, 'UpAxis', 1),
    upSign: numberOf(p, 'UpAxisSign', 1),
    front: numberOf(p, 'FrontAxis', 2),
    frontSign: numberOf(p, 'FrontAxisSign', 1),
    coord: numberOf(p, 'CoordAxis', 0),
    coordSign: numberOf(p, 'CoordAxisSign', 1),
    unitFactor: numberOf(p, 'UnitScaleFactor', 1),
  };
}

/**
 * The matrix from the file's axes and units to the model's. The file's up axis becomes +Z, its
 * coordinate axis +X and its front axis (toward the viewer) -Y, which for Y-up files is the usual
 * (x, y, z) to (x, -z, y) and for the usual Z-up ones the identity. Axes that are not three
 * different directions fall back to Y up.
 */
function sceneMatrix(s: Settings): Matrix4 {
  const axis = (index: number, sign: number): Vector3 => {
    const v = new Vector3();
    v.setComponent(Math.min(2, Math.max(0, index | 0)), sign < 0 ? -1 : 1);
    return v;
  };
  let coord = axis(s.coord, s.coordSign);
  let up = axis(s.up, s.upSign);
  let front = axis(s.front, s.frontSign);
  if (Math.abs(coord.dot(up)) > 0 || Math.abs(coord.dot(front)) > 0 || Math.abs(up.dot(front)) > 0) {
    coord = new Vector3(1, 0, 0);
    up = new Vector3(0, 1, 0);
    front = new Vector3(0, 0, 1);
  }
  const file = new Matrix4().makeBasis(coord, up, front); // the file's axes, as columns
  const model = new Matrix4().makeBasis(new Vector3(1, 0, 0), new Vector3(0, 0, 1), new Vector3(0, -1, 0));
  const turn = model.multiply(file.transpose());
  const k = (Number.isFinite(s.unitFactor) && s.unitFactor > 0 ? s.unitFactor : 1) * MM_PER_FACTOR;
  return new Matrix4().makeScale(k, k, k).multiply(turn);
}

const ORDERS = ['XYZ', 'XZY', 'YZX', 'YXZ', 'ZXY', 'ZYX'];

/** FBX rotation order `abc` turns about a, then b, then c about the fixed axes: R = Rc * Rb * Ra. */
function rotation(degrees: [number, number, number], order: number): Matrix4 {
  const letters = ORDERS[order] ?? 'XYZ';
  let m = new Matrix4();
  for (const letter of letters) {
    const angle = (degrees['XYZ'.indexOf(letter)]! * Math.PI) / 180;
    const turn =
      letter === 'X'
        ? new Matrix4().makeRotationX(angle)
        : letter === 'Y'
          ? new Matrix4().makeRotationY(angle)
          : new Matrix4().makeRotationZ(angle);
    m = turn.multiply(m);
  }
  return m;
}

function readModel(node: FbxNode): Model {
  const p = properties(node);
  const order = numberOf(p, 'RotationOrder', 0);
  const [tx, ty, tz] = vectorOf(p, 'Lcl Translation', [0, 0, 0]);
  const [sx, sy, sz] = vectorOf(p, 'Lcl Scaling', [1, 1, 1]);
  const local = new Matrix4()
    .makeTranslation(tx, ty, tz)
    .multiply(rotation(vectorOf(p, 'PreRotation', [0, 0, 0]), 0))
    .multiply(rotation(vectorOf(p, 'Lcl Rotation', [0, 0, 0]), order))
    .multiply(rotation(vectorOf(p, 'PostRotation', [0, 0, 0]), 0).invert())
    .multiply(new Matrix4().makeScale(sx, sy, sz));
  const [gtx, gty, gtz] = vectorOf(p, 'GeometricTranslation', [0, 0, 0]);
  const [gsx, gsy, gsz] = vectorOf(p, 'GeometricScaling', [1, 1, 1]);
  const geometric = new Matrix4()
    .makeTranslation(gtx, gty, gtz)
    .multiply(rotation(vectorOf(p, 'GeometricRotation', [0, 0, 0]), order))
    .multiply(new Matrix4().makeScale(gsx, gsy, gsz));
  return { name: shortName(node.props[1]), local, geometric, parent: null };
}

function readGeometry(node: FbxNode): Geometry | null {
  const child = (name: string) => node.children.find((c) => c.name === name);
  const vertices = child('Vertices')?.props[0];
  const indices = child('PolygonVertexIndex')?.props[0];
  if (typeof vertices === 'string' || typeof vertices === 'number' || !vertices) return null;
  if (typeof indices === 'string' || typeof indices === 'number' || !indices) return null;
  const layer = child('LayerElementMaterial');
  const mapping = layer?.children.find((c) => c.name === 'MappingInformationType')?.props[0];
  const slots = layer?.children.find((c) => c.name === 'Materials')?.props[0];
  return {
    vertices,
    indices,
    mapping: typeof mapping === 'string' ? mapping : layer ? 'AllSame' : null,
    slots: typeof slots === 'string' || typeof slots === 'number' || !slots ? null : slots,
  };
}

function readMaterial(node: FbxNode): SoupMaterial {
  const p = properties(node);
  const [r, g, b] = vectorOf(p, 'DiffuseColor', vectorOf(p, 'Diffuse', [0.8, 0.8, 0.8]));
  const opacity = p.has('Opacity') ? numberOf(p, 'Opacity', 1) : 1 - numberOf(p, 'TransparencyFactor', 0);
  return {
    name: shortName(node.props[1]) || 'Material',
    color: toHex(r, g, b),
    opacity: Number.isFinite(opacity) ? Math.min(1, Math.max(0.05, opacity)) : 1,
  };
}

/** `Model::Cube` as `Cube`. */
function shortName(value: FbxValue | undefined): string {
  if (typeof value !== 'string') return '';
  const at = value.indexOf('::');
  return at < 0 ? value : value.slice(at + 2);
}
