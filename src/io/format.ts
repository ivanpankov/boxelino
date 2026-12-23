import { Model } from '../core/Model';
import { Vector3 } from 'three';
import type { Curve } from '../core/Curve';
import type { Dimension, TextNote } from '../core/Annotation';
import { Entities } from '../core/Entities';
import { matrixFromArray } from '../core/Group';
import type { SectionPlane } from '../core/Section';
import type { Edge } from '../core/Edge';
import type { Vertex } from '../core/Vertex';
import { type EntitiesSnapshot, type ModelSnapshot, restoreRegistry, snapshotModel } from '../core/serialize';
import { UNITS, type Unit, isUnit } from '../units/units';
import { DEFAULT_STYLE, type Style, cloneStyle, parseStyle } from '../render/Style';
import { DEFAULT_SUN, type Sun, cloneSun, parseSun } from '../render/sun';
import type { Scene } from '../core/Scene';

/** The native file format: versioned JSON. */
export const FORMAT = 'boxelino';
export const VERSION = 3;

/** What a file keeps besides the model: the display unit, the camera and the display style. */
export interface ViewState {
  unit: Unit;
  /** Decimals shown, per unit. */
  precision: Record<Unit, number>;
  camera: {
    target: [number, number, number];
    yaw: number;
    elevation: number;
    distance: number;
    mode: 'perspective' | 'parallel';
  };
  /** The display style. Missing in older files: the default style. */
  style?: Style;
  /** The sun and whether it casts shadows. Missing in older files: the default (shadows off). */
  sun?: Sun;
}

export type FileData = {
  format: typeof FORMAT;
  version: number;
  units: { unit: Unit; precision: Record<Unit, number> };
  camera: ViewState['camera'];
  style: Style;
  sun: Sun;
} & ModelSnapshot;

/** A file that cannot be read. `message` says where and why, for the person who opened it. */
export class FormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FormatError';
  }
}

type Data = Record<string, unknown>;

/**
 * Upgrades a file from `version` to `version + 1`. A format change adds an entry here and
 * bumps `VERSION`, so old files keep opening.
 */
export type Migration = (data: Data) => Data;
export const MIGRATIONS: Record<number, Migration> = {
  /** Version 2 adds section planes in containers (a version-1 file has none), the display style, the sun and scenes. */
  1: (data) => ({ ...data, style: cloneStyle(DEFAULT_STYLE), sun: cloneSun(DEFAULT_SUN), scenes: [] }),
  /**
   * Version 3 lets a material's texture be a library pattern as well as an image. Nothing in a
   * version 2 file changes; the version only keeps an older build from misreading a pattern.
   */
  2: (data) => data,
};

export function write(model: Model, view: ViewState): string {
  const data: FileData = {
    format: FORMAT,
    version: VERSION,
    units: { unit: view.unit, precision: view.precision },
    camera: view.camera,
    style: cloneStyle(view.style ?? DEFAULT_STYLE),
    sun: cloneSun(view.sun ?? DEFAULT_SUN),
    ...snapshotModel(model),
  };
  return JSON.stringify(data);
}

/**
 * Receives how long each phase of opening took, in milliseconds, once per phase and in order. For the
 * benchmarks; the app passes none.
 */
export type PhaseRecorder = (phase: string, ms: number) => void;

/**
 * Reads a file into a new model. The text is checked before anything is built, and the
 * model is built apart from the one in use, so a bad file throws a `FormatError` and
 * changes nothing. `phases` receives `parse` (JSON and migrations), then `check and build`.
 */
export function read(
  text: string,
  migrations: Record<number, Migration> = MIGRATIONS,
  phases?: PhaseRecorder,
): { model: Model; view: ViewState } {
  let mark = performance.now();
  const phase = (name: string) => {
    if (!phases) return;
    const now = performance.now();
    phases(name, now - mark);
    mark = now;
  };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new FormatError('This is not a Boxelino file (it is not valid JSON).');
  }
  let data = object(parsed, 'file');
  if (data.format !== FORMAT) throw new FormatError('This is not a Boxelino file (wrong format marker).');
  let version = data.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0)
    throw new FormatError('The file has no valid version number.');
  if (version > VERSION)
    throw new FormatError(
      `This file was made by a newer version of Boxelino (file version ${version}, this one reads up to ${VERSION}).`,
    );
  while (version < VERSION) {
    const migrate = migrations[version];
    if (!migrate) throw new FormatError(`The file is version ${version} and cannot be upgraded.`);
    data = { ...migrate(data), version: version + 1 };
    version++;
  }

  phase('parse');
  const view = readView(data);
  // Checked and built in one pass, into a model the app has not seen: a failure leaves nothing behind.
  const model = new Model();
  let definitions: ReturnType<typeof loadModel>;
  try {
    definitions = loadModel(data, model);
  } catch (error) {
    if (error instanceof FormatError) throw error;
    throw new FormatError(`The file could not be built: ${error instanceof Error ? error.message : String(error)}`);
  }
  const scenes = readScenes(data.scenes);
  restoreRegistry(model, {
    materials: data.materials as ModelSnapshot['materials'],
    tags: data.tags as ModelSnapshot['tags'],
    scenes,
  });
  for (const d of definitions) {
    model.registry.definitions.set(d.id, d);
    model.registry.nextId = Math.max(model.registry.nextId, d.id + 1);
  }
  phase('check and build');
  return { model, view };
}

// ---------------------------------------------------------------- validation

function fail(path: string, message: string): never {
  throw new FormatError(`${path}: ${message}`);
}

function object(value: unknown, path: string): Data {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail(path, 'expected an object');
  return value as Data;
}

/**
 * Checks what a material is apart from its id: name, colour, opacity and, when it has them, its
 * group and texture. Throws a `FormatError` that says where (`at` is the material's path, such as
 * `materials[3]`) and why. A `.boxe` file's materials and a saved texture are held to these rules alike.
 */
export function checkMaterial(material: Record<string, unknown>, at: string): void {
  if (typeof material.name !== 'string') fail(`${at}.name`, 'expected text');
  if (typeof material.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(material.color))
    fail(`${at}.color`, 'expected a colour like #aabbcc');
  const opacity = num(material.opacity, `${at}.opacity`);
  if (opacity <= 0 || opacity > 1) fail(`${at}.opacity`, 'expected a number above 0 and up to 1');
  if (material.group !== undefined && typeof material.group !== 'string') fail(`${at}.group`, 'expected text');
  if (material.texture !== undefined) {
    const textureAt = `${at}.texture`;
    const texture = object(material.texture, textureAt);
    if ('pattern' in texture) {
      if (typeof texture.pattern !== 'string' || !texture.pattern)
        fail(`${textureAt}.pattern`, 'expected a texture id');
    } else {
      if (typeof texture.image !== 'string') fail(`${textureAt}.image`, 'expected an image');
      if (
        texture.average !== undefined &&
        (typeof texture.average !== 'string' || !/^#[0-9a-f]{6}$/i.test(texture.average))
      )
        fail(`${textureAt}.average`, 'expected a #rrggbb colour');
    }
    if (texture.turned !== undefined && texture.turned !== true) fail(`${textureAt}.turned`, 'expected true');
    if (num(texture.width, `${textureAt}.width`) <= 0 || num(texture.height, `${textureAt}.height`) <= 0)
      fail(textureAt, 'expected a positive size');
  }
}

function array(value: unknown, path: string, optional = false): unknown[] {
  if (value === undefined && optional) return [];
  if (!Array.isArray(value)) return fail(path, 'expected a list');
  return value;
}

function isObject(value: unknown): value is Data {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNum(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

function num(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fail(path, 'expected a number');
  return value;
}

function id(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1)
    return fail(path, 'expected a whole number id');
  return value;
}

function vec(value: unknown, path: string, length = 3): number[] {
  const list = array(value, path);
  if (list.length !== length) return fail(path, `expected ${length} numbers`);
  return list.map((v, i) => num(v, `${path}[${i}]`));
}

function readView(data: Data): ViewState {
  const units = object(data.units, 'units');
  if (!isUnit(units.unit)) fail('units.unit', 'expected mm, cm or m');
  const precisionIn = object(units.precision ?? {}, 'units.precision');
  const precision = { mm: 0, cm: 1, m: 3 } as Record<Unit, number>;
  for (const u of UNITS) {
    const p = precisionIn[u];
    if (p === undefined) continue;
    if (typeof p !== 'number' || !Number.isInteger(p) || p < 0 || p > 6)
      fail(`units.precision.${u}`, 'expected a whole number from 0 to 6');
    precision[u] = p;
  }
  const camera = object(data.camera, 'camera');
  const mode = camera.mode === 'parallel' ? 'parallel' : 'perspective';
  const style = parseStyle(data.style, (key) =>
    fail(key ? `style.${key}` : 'style', key ? 'expected true or false' : 'expected an object'),
  );
  const sun = parseSun(data.sun, (key, message) => fail(key ? `sun.${key}` : 'sun', message));
  return {
    unit: units.unit as Unit,
    precision,
    camera: {
      target: vec(camera.target, 'camera.target') as [number, number, number],
      yaw: num(camera.yaw, 'camera.yaw'),
      elevation: num(camera.elevation, 'camera.elevation'),
      distance: num(camera.distance, 'camera.distance'),
      mode,
    },
    style,
    sun,
  };
}

/** Checks the saved scenes and fills in what an older scene may lack (style and sun defaults). */
function readScenes(value: unknown): Scene[] {
  const ids = new Set<number>();
  return array(value, 'scenes', true).map((s, i) => {
    const where = `scenes[${i}]`;
    const scene = object(s, where);
    const sceneId = id(scene.id, `${where}.id`);
    if (ids.has(sceneId)) fail(`${where}.id`, `duplicate id ${sceneId}`);
    ids.add(sceneId);
    if (typeof scene.name !== 'string') fail(`${where}.name`, 'expected text');
    const camera = object(scene.camera, `${where}.camera`);
    if (camera.mode !== 'perspective' && camera.mode !== 'parallel')
      fail(`${where}.camera.mode`, 'expected perspective or parallel');
    const sections = array(scene.sections, `${where}.sections`, true).map((x, k) => {
      const entry = object(x, `${where}.sections[${k}]`);
      return {
        path: array(entry.path, `${where}.sections[${k}].path`).map((p, j) =>
          id(p, `${where}.sections[${k}].path[${j}]`),
        ),
        id: id(entry.id, `${where}.sections[${k}].id`),
      };
    });
    return {
      id: sceneId,
      name: scene.name as string,
      camera: {
        target: vec(camera.target, `${where}.camera.target`) as [number, number, number],
        yaw: num(camera.yaw, `${where}.camera.yaw`),
        elevation: num(camera.elevation, `${where}.camera.elevation`),
        distance: num(camera.distance, `${where}.camera.distance`),
        mode: camera.mode as 'perspective' | 'parallel',
      },
      style: parseStyle(scene.style, (key) =>
        fail(`${where}.style${key ? `.${key}` : ''}`, key ? 'expected true or false' : 'expected an object'),
      ),
      hiddenTags: array(scene.hiddenTags, `${where}.hiddenTags`, true).map((t, k) =>
        id(t, `${where}.hiddenTags[${k}]`),
      ),
      sections,
      sun: parseSun(scene.sun, (key, message) => fail(`${where}.sun${key ? `.${key}` : ''}`, message)),
    };
  });
}

/**
 * Checks the model part of a file and builds it in the same pass (the whole file is checked before
 * the model in use changes). `model` is new and not yet seen by the app, so a failure leaves nothing
 * behind. Returns the component definitions, built, for the caller to register once the rest of the
 * file has passed.
 */
function loadModel(data: Data, model: Model): { id: number; name: string; entities: Entities }[] {
  const definitionIds = new Set<number>();
  const definitions = array(data.definitions, 'definitions');
  for (const [i, d] of definitions.entries()) {
    const def = object(d, `definitions[${i}]`);
    const defId = id(def.id, `definitions[${i}].id`);
    if (definitionIds.has(defId)) fail(`definitions[${i}].id`, `duplicate id ${defId}`);
    definitionIds.add(defId);
    if (typeof def.name !== 'string') fail(`definitions[${i}].name`, 'expected text');
  }

  const tagIds = new Set<number>();
  for (const [i, t] of array(data.tags, 'tags').entries()) {
    const tag = object(t, `tags[${i}]`);
    const tagId = id(tag.id, `tags[${i}].id`);
    if (tagIds.has(tagId)) fail(`tags[${i}].id`, `duplicate id ${tagId}`);
    tagIds.add(tagId);
    if (typeof tag.name !== 'string' || typeof tag.visible !== 'boolean')
      fail(`tags[${i}]`, 'expected a name and a visible flag');
  }

  const materialIds = new Set<string>();
  for (const [i, m] of array(data.materials, 'materials').entries()) {
    const material = object(m, `materials[${i}]`);
    if (typeof material.id !== 'string' || !material.id) fail(`materials[${i}].id`, 'expected an id');
    if (materialIds.has(material.id)) fail(`materials[${i}].id`, `duplicate id ${material.id}`);
    materialIds.add(material.id);
    checkMaterial(material, `materials[${i}]`);
  }

  // Which definitions each container uses, to reject components that contain themselves.
  const uses = new Map<number, Set<number>>();
  loadContainer(model.root, data.root, 'root', definitionIds, null);
  const built: { id: number; name: string; entities: Entities }[] = [];
  for (const [i, d] of definitions.entries()) {
    const def = d as Data;
    const used = new Set<number>();
    const entities = new Entities(model.registry);
    loadContainer(entities, def.contents, `definitions[${i}].contents`, definitionIds, used);
    uses.set(def.id as number, used);
    built.push({ id: def.id as number, name: def.name as string, entities });
  }
  const state = new Map<number, 'visiting' | 'done'>();
  const visit = (defId: number, trail: number[]): void => {
    if (state.get(defId) === 'done') return;
    if (state.get(defId) === 'visiting')
      fail('definitions', `component ${[...trail, defId].join(' → ')} contains itself`);
    state.set(defId, 'visiting');
    for (const next of uses.get(defId) ?? []) visit(next, [...trail, defId]);
    state.set(defId, 'done');
  };
  for (const defId of uses.keys()) visit(defId, []);
  return built;
}

const CURVE_KINDS = new Set(['circle', 'arc', 'polygon']);
/** Vertex ids stay below this (2^26), as they always had to (pairs of them were once one number). */
const PAIR_BASE = 2 ** 26;
/** Scratch vectors: `addVertex` and `addFace` copy what they are given. */
const POINT = new Vector3();
const NORMAL = new Vector3();

/** Whether two vertices of a container being built are joined by an edge: scans the one with fewer edges. */
function joined(a: Vertex, b: Vertex): boolean {
  return edgeOf(a, b) !== undefined;
}

/** The edge between two vertices of a container being built, if any: scans the one with fewer edges. */
function edgeOf(a: Vertex, b: Vertex): Edge | undefined {
  // No destructuring into a pair and no iterator: this runs for every edge and every loop step of a large file.
  const few = a.edges.size <= b.edges.size ? a : b;
  const other = few === a ? b : a;
  const edges = few.edges;
  for (let i = 0; i < edges.size; i++) {
    const edge = edges.at(i);
    if (edge.start === other || edge.end === other) return edge;
  }
  return undefined;
}

/** The edges around the face being loaded, in loop order (outer, then each hole): reused from face to face. */
const LOOP_EDGES: Edge[] = [];

/**
 * Checks one container and builds it into `e` in the same pass, the groups inside it too. The
 * checks run in the order they always have (vertices, curves, edges, faces, guides, dimensions,
 * sections, notes, groups, instances), so a bad file names the same first problem. Ids already
 * used and "joined by an edge" are looked up in the container being built. Each row is first
 * checked with plain tests and added; the path for a message is built only when one fails. `used`
 * collects the component definitions its instances use.
 */
function loadContainer(
  e: Entities,
  value: unknown,
  path: string,
  definitionIds: Set<number>,
  used: Set<number> | null,
): void {
  const c = object(value, path) as Partial<EntitiesSnapshot> & Data;
  e.load(() => {
    e.clear();
    const vertices = e.vertices;
    const vertexRows = array(c.vertices, `${path}.vertices`);
    for (let i = 0; i < vertexRows.length; i++) {
      const row = vertexRows[i] as unknown[];
      if (!(
        Array.isArray(row) &&
        row.length === 4 &&
        isId(row[0]) &&
        isNum(row[1]) &&
        isNum(row[2]) &&
        isNum(row[3]) &&
        !vertices.has(row[0])
      )) {
        array(row, `${path}.vertices[${i}]`);
        if (row.length !== 4) fail(`${path}.vertices[${i}]`, 'expected an id and three coordinates');
        const vid = id(row[0], `${path}.vertices[${i}][0]`);
        for (let k = 1; k < 4; k++) num(row[k], `${path}.vertices[${i}][${k}]`);
        if (vertices.has(vid)) fail(`${path}.vertices[${i}]`, `duplicate vertex id ${vid}`);
      }
      e.addVertex(POINT.set(row[1] as number, row[2] as number, row[3] as number), row[0] as number);
    }
    // Each section's parsed rows are let go once built, so the collector stops tracing them.
    vertexRows.length = 0;

    const curveIds = new Set<string>();
    for (const [i, k] of array(c.curves, `${path}.curves`, true).entries()) {
      const curve = object(k, `${path}.curves[${i}]`);
      if (typeof curve.id !== 'string' || curveIds.has(curve.id))
        fail(`${path}.curves[${i}].id`, 'expected a unique id');
      curveIds.add(curve.id);
      if (typeof curve.kind !== 'string' || !CURVE_KINDS.has(curve.kind))
        fail(`${path}.curves[${i}].kind`, 'expected circle, arc or polygon');
      const center = vec(curve.center, `${path}.curves[${i}].center`);
      const normal = vec(curve.normal, `${path}.curves[${i}].normal`);
      const radius = num(curve.radius, `${path}.curves[${i}].radius`);
      if (radius < 0) fail(`${path}.curves[${i}].radius`, 'expected a radius of zero or more');
      e.addCurve(curve.kind as Curve['kind'], new Vector3(...center), new Vector3(...normal), radius, curve.id);
    }

    const edges = e.edges;
    const edgeRows = array(c.edges, `${path}.edges`);
    for (let i = 0; i < edgeRows.length; i++) {
      const x = edgeRows[i] as Data;
      let va: Vertex | undefined;
      let vb: Vertex | undefined;
      if (isObject(x)) {
        const { id: eid, a, b, curve } = x;
        if (
          isId(eid) &&
          !edges.has(eid) &&
          isId(a) &&
          isId(b) &&
          a !== b &&
          a < PAIR_BASE &&
          b < PAIR_BASE &&
          (curve === undefined || curveIds.has(curve as string))
        ) {
          va = vertices.get(a);
          vb = vertices.get(b);
          if (va && vb && joined(va, vb)) va = vb = undefined;
        }
      }
      if (!va || !vb) {
        const edge = object(x, `${path}.edges[${i}]`);
        const eid = id(edge.id, `${path}.edges[${i}].id`);
        if (edges.has(eid)) fail(`${path}.edges[${i}].id`, `duplicate edge id ${eid}`);
        const a = id(edge.a, `${path}.edges[${i}].a`);
        const b = id(edge.b, `${path}.edges[${i}].b`);
        if (!vertices.has(a) || !vertices.has(b))
          fail(`${path}.edges[${i}]`, `refers to a vertex that does not exist (${a}, ${b})`);
        if (a === b) fail(`${path}.edges[${i}]`, 'starts and ends at the same vertex');
        if (a >= PAIR_BASE || b >= PAIR_BASE) fail(`${path}.edges[${i}]`, 'vertex id too large');
        if (joined(vertices.get(a)!, vertices.get(b)!))
          fail(`${path}.edges[${i}]`, `a second edge between vertices ${a} and ${b}`);
        if (edge.curve !== undefined && !curveIds.has(edge.curve as string))
          fail(`${path}.edges[${i}].curve`, `refers to a curve that does not exist (${String(edge.curve)})`);
        va = vertices.get(a)!;
        vb = vertices.get(b)!;
      }
      const edge = e.addEdge(va, vb, x.id as number);
      if (x.soft) edge.soft = true;
      if (x.hidden) edge.hidden = true;
      if (x.curve) edge.curveId = x.curve as string;
    }
    edgeRows.length = 0;

    const faces = e.faces;
    /** A loop's vertices when it passes every check, else null (the slow path then says why). */
    const loopVertices = (loop: unknown): Vertex[] | null => {
      if (!Array.isArray(loop) || loop.length < 3) return null;
      const out = new Array<Vertex>(loop.length);
      for (let k = 0; k < loop.length; k++) {
        const vid = loop[k] as unknown;
        const v = isId(vid) ? vertices.get(vid) : undefined;
        if (!v) return null;
        out[k] = v;
      }
      for (let k = 0; k < out.length; k++) {
        const edge = edgeOf(out[k]!, out[k + 1 === out.length ? 0 : k + 1]!);
        if (!edge) return null;
        LOOP_EDGES.push(edge);
      }
      return out;
    };
    const checkLoop = (loop: unknown, where: string): Vertex[] => {
      const list = array(loop, where);
      if (list.length < 3) fail(where, 'a face loop needs at least 3 vertices');
      const ids = list.map((v, k) => id(v, `${where}[${k}]`));
      for (const [k, vid] of ids.entries()) {
        if (!vertices.has(vid)) fail(`${where}[${k}]`, `refers to a vertex that does not exist (${vid})`);
        const next = ids[(k + 1) % ids.length]!;
        if (!vertices.has(next) || !joined(vertices.get(vid)!, vertices.get(next)!))
          fail(where, `vertices ${vid} and ${next} are next to each other but have no edge`);
      }
      return ids.map((vid) => vertices.get(vid)!);
    };
    const faceRows = array(c.faces, `${path}.faces`);
    for (let i = 0; i < faceRows.length; i++) {
      const f = faceRows[i] as Data;
      let outer: Vertex[] | null = null;
      let inner: Vertex[][] | null = null;
      let n = f?.normal as number[];
      if (isObject(f) && isId(f.id) && !faces.has(f.id) && Array.isArray(f.inner)) {
        LOOP_EDGES.length = 0;
        outer = loopVertices(f.outer);
        inner = [];
        for (const hole of f.inner) {
          const loop = outer && loopVertices(hole);
          if (!loop) {
            outer = null;
            break;
          }
          inner.push(loop);
        }
        if (
          !Array.isArray(n) ||
          n.length !== 3 ||
          !isNum(n[0]) ||
          !isNum(n[1]) ||
          !isNum(n[2]) ||
          Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) < 1e-9
        )
          outer = null;
      }
      // Passed on the fast path: the loops' edges are in LOOP_EDGES, in loop order.
      const fast = outer !== null && inner !== null;
      if (!outer || !inner) {
        const face = object(f, `${path}.faces[${i}]`);
        const fid = id(face.id, `${path}.faces[${i}].id`);
        if (faces.has(fid)) fail(`${path}.faces[${i}].id`, `duplicate face id ${fid}`);
        outer = checkLoop(face.outer, `${path}.faces[${i}].outer`);
        inner = array(face.inner, `${path}.faces[${i}].inner`).map((hole, k) =>
          checkLoop(hole, `${path}.faces[${i}].inner[${k}]`),
        );
        n = vec(face.normal, `${path}.faces[${i}].normal`);
        if (Math.hypot(...n) < 1e-9) fail(`${path}.faces[${i}].normal`, 'expected a direction, not zero');
      }
      // On the fast path the loops' edges are known, so they are linked without a second lookup.
      const face = fast
        ? e.addLoadedFace(outer, inner, NORMAL.set(n[0]!, n[1]!, n[2]!), f.id as number, LOOP_EDGES)
        : e.addFace(outer, inner, NORMAL.set(n[0]!, n[1]!, n[2]!), f.id as number);
      LOOP_EDGES.length = 0;
      if (f.front) face.frontMaterial = f.front as string;
      if (f.back) face.backMaterial = f.back as string;
    }
    faceRows.length = 0;

    for (const [i, g] of array(c.guides, `${path}.guides`, true).entries()) {
      const guide = object(g, `${path}.guides[${i}]`);
      const gid = id(guide.id, `${path}.guides[${i}].id`);
      if (guide.kind === 'line') {
        const origin = vec(guide.origin, `${path}.guides[${i}].origin`);
        const dir = vec(guide.dir, `${path}.guides[${i}].dir`);
        e.addGuideLine(new Vector3(...origin), new Vector3(...dir), gid);
      } else if (guide.kind === 'point') {
        const position = vec(guide.position, `${path}.guides[${i}].position`);
        const from = guide.from !== undefined ? vec(guide.from, `${path}.guides[${i}].from`) : undefined;
        e.addGuidePoint(new Vector3(...position), from && new Vector3(...from), gid);
      } else fail(`${path}.guides[${i}].kind`, 'expected line or point');
    }

    const checkAnchor = (anchor: unknown, where: string) => {
      const a = object(anchor, where);
      if (a.kind === 'point') vec(a.position, `${where}.position`);
      else if (a.kind === 'vertex') {
        if (!vertices.has(id(a.id, `${where}.id`)))
          fail(where, `refers to a vertex that does not exist (${String(a.id)})`);
      } else if (a.kind === 'edgeMid') {
        if (!edges.has(id(a.id, `${where}.id`))) fail(where, `refers to an edge that does not exist (${String(a.id)})`);
      } else fail(`${where}.kind`, 'expected vertex, edgeMid or point');
    };
    for (const [i, d] of array(c.dimensions, `${path}.dimensions`, true).entries()) {
      const dim = object(d, `${path}.dimensions[${i}]`);
      const did = id(dim.id, `${path}.dimensions[${i}].id`);
      checkAnchor(dim.a, `${path}.dimensions[${i}].a`);
      checkAnchor(dim.b, `${path}.dimensions[${i}].b`);
      vec(dim.offset, `${path}.dimensions[${i}].offset`);
      e.addDimension(
        dim.a as Dimension['a'],
        dim.b as Dimension['b'],
        dim.offset as Dimension['offset'],
        dim.text as Dimension['text'],
        did,
      );
    }
    let active = 0;
    for (const [i, x] of array(c.sections, `${path}.sections`, true).entries()) {
      const section = object(x, `${path}.sections[${i}]`);
      const sid = id(section.id, `${path}.sections[${i}].id`);
      vec(section.origin, `${path}.sections[${i}].origin`);
      const normal = vec(section.normal, `${path}.sections[${i}].normal`);
      if (Math.hypot(...normal) < 1e-9) fail(`${path}.sections[${i}].normal`, 'expected a direction, not zero');
      if (typeof section.active !== 'boolean') fail(`${path}.sections[${i}].active`, 'expected true or false');
      if (typeof section.name !== 'string') fail(`${path}.sections[${i}].name`, 'expected text');
      if (section.hidden !== undefined && typeof section.hidden !== 'boolean')
        fail(`${path}.sections[${i}].hidden`, 'expected true or false');
      if (section.active && ++active > 1)
        fail(`${path}.sections[${i}].active`, 'only one section plane per container can be active');
      e.addSection(
        section.origin as SectionPlane['origin'],
        section.normal as SectionPlane['normal'],
        section.name,
        section.active,
        sid,
        section.hidden as boolean | undefined,
      );
    }
    for (const [i, n] of array(c.notes, `${path}.notes`, true).entries()) {
      const note = object(n, `${path}.notes[${i}]`);
      const nid = id(note.id, `${path}.notes[${i}].id`);
      if (note.anchor !== undefined) checkAnchor(note.anchor, `${path}.notes[${i}].anchor`);
      vec(note.position, `${path}.notes[${i}].position`);
      if (typeof note.text !== 'string') fail(`${path}.notes[${i}].text`, 'expected text');
      e.addNote(note.anchor as TextNote['anchor'], note.position as TextNote['position'], note.text, nid);
    }

    // Groups and instances share one id space in their container.
    const nodeIds = new Set<number>();
    const node = (value: Data, where: string) => {
      const nid = id(value.id, `${where}.id`);
      if (nodeIds.has(nid)) fail(`${where}.id`, `duplicate group or instance id ${nid}`);
      nodeIds.add(nid);
      if (typeof value.name !== 'string') fail(`${where}.name`, 'expected text');
      vec(value.transform, `${where}.transform`, 16);
      return nid;
    };
    for (const [i, g] of array(c.groups, `${path}.groups`, true).entries()) {
      const where = `${path}.groups[${i}]`;
      const value = object(g, where);
      const gid = node(value, where);
      const group = e.addGroup(
        matrixFromArray(value.transform as number[]),
        value.name as string,
        new Entities(e.registry),
        gid,
      );
      group.tag = value.tag as number | undefined;
      group.material = value.material as string | undefined;
      group.hidden = (value.hidden as boolean | undefined) ?? false;
      group.locked = (value.locked as boolean | undefined) ?? false;
      loadContainer(group.entities, value.contents, `${where}.contents`, definitionIds, used);
    }
    for (const [i, n] of array(c.instances, `${path}.instances`, true).entries()) {
      const where = `${path}.instances[${i}]`;
      const value = object(n, where);
      const iid = node(value, where);
      const def = id(value.definition, `${where}.definition`);
      if (!definitionIds.has(def)) fail(`${where}.definition`, `refers to a component that does not exist (${def})`);
      used?.add(def);
      const instance = e.addInstance(def, matrixFromArray(value.transform as number[]), value.name as string, iid);
      instance.tag = value.tag as number | undefined;
      instance.material = value.material as string | undefined;
      instance.hidden = (value.hidden as boolean | undefined) ?? false;
      instance.locked = (value.locked as boolean | undefined) ?? false;
    }
  });
}
