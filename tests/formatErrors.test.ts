import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { addPolyline } from '../src/core/ops/addPolyline';
import { makeComponent, placeInstance } from '../src/core/ops/component';
import { pushPull } from '../src/core/ops/pushPull';
import { snapshotModel } from '../src/core/serialize';
import { type ViewState, read, write } from '../src/io/format';
import { DEFAULT_STYLE } from '../src/render/Style';
import { DEFAULT_SUN } from '../src/render/sun';

/**
 * Pins what reading a broken file reports ("Several problems": the same problem named each time).
 * Files are broken in one to three places by a seeded generator, and the outcome of each, the error
 * message or "opens", is compared with `fixtures/format-errors.json`, recorded from the reader as it
 * was before checking was merged into building. Run with `UPDATE_FORMAT_ERRORS=1` to
 * record the fixture again.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/format-errors.json', import.meta.url));
const VIEW: ViewState = {
  unit: 'm',
  precision: { mm: 0, cm: 1, m: 3 },
  camera: { target: [0, 0, 0], yaw: 0.5, elevation: 0.4, distance: 9000, mode: 'perspective' },
  style: { ...DEFAULT_STYLE },
  sun: { ...DEFAULT_SUN },
};
const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);
const T = (x: number, y = 0) => new Matrix4().makeTranslation(x, y, 0);

function rect(e: Entities, x0: number, y0 = 0, size = 1000): void {
  addEdge(e, P(x0, y0), P(x0 + size, y0));
  addEdge(e, P(x0 + size, y0), P(x0 + size, y0 + size));
  addEdge(e, P(x0 + size, y0 + size), P(x0, y0 + size));
  addEdge(e, P(x0, y0 + size), P(x0, y0));
}

/** A copy of `tests/format.test.ts`'s model that uses every kind of thing the format carries. */
function richModel(): Model {
  const model = new Model();
  const root = model.root;
  rect(root, 0);
  pushPull(root, [...root.faces.values()][0]!, 700);
  rect(root, 3000, 0, 2000);
  rect(root, 3500, 500, 500);
  root.setEdgeFlags([...root.edges.values()][0]!, false, true);
  root.setEdgeFlags([...root.edges.values()][2]!, true, false);
  const ring = Array.from({ length: 12 }, (_, i) =>
    P(8000 + 500 * Math.cos((i / 12) * Math.PI * 2), 500 * Math.sin((i / 12) * Math.PI * 2)),
  );
  addPolyline(root, ring, {
    closed: true,
    curve: { kind: 'circle', center: P(8000, 0), normal: P(0, 0, 1), radius: 500 },
  });
  root.addGuideLine(P(0, 500), P(1, 0));
  root.addGuidePoint(P(10, 10), P(0, 0));
  const [a, b] = [...root.vertices.values()];
  root.addDimension({ kind: 'vertex', id: a!.id }, { kind: 'vertex', id: b!.id }, [0, 300, 0], 'about 1 m');
  root.addNote({ kind: 'edgeMid', id: [...root.edges.values()][0]!.id }, [100, 100, 0], 'a note');
  const red = [...model.registry.materials.values()].find((m) => m.name === 'Red')!;
  root.setFaceMaterials([...root.faces.values()][0]!, red.id, red.id);
  root.addMaterial('Custom', '#123456', 0.5);
  root.addTag('Furniture');
  const group = root.addGroup(T(0, 5000), 'House');
  rect(group.entities, 0);
  const inner = group.entities.addGroup(T(100), 'Room');
  inner.locked = true;
  inner.tag = 1;
  rect(inner.entities, 0, 0, 300);
  root.addSection([500, 500, 350], [0, 0, 1], 'Plan', true);
  group.entities.addSection([0, 0, 100], [1, 0, 0], 'Cut', true);
  group.material = red.id;
  rect(root, 0, 9000);
  const instance = makeComponent(
    root,
    [...root.edges.values()].filter((e) => e.start.position.y >= 9000),
    [...root.faces.values()].filter((f) => f.outer[0]!.position.y >= 9000),
    'Chair',
  )!;
  placeInstance(root, instance.definition, T(2000))!.hidden = true;
  return model;
}

/** A plain model: boxes only, larger containers. */
function boxes(): Model {
  const model = new Model();
  for (let i = 0; i < 4; i++) {
    rect(model.root, i * 2000);
    pushPull(model.root, [...model.root.faces.values()].at(-1)!, 500 + i * 100);
  }
  return model;
}

type Data = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Every container in a parsed file, with the path a message uses for it. */
function containers(data: Data): Data[] {
  const out: Data[] = [];
  const walk = (c: Data) => {
    out.push(c);
    for (const g of c.groups ?? []) walk(g.contents);
  };
  walk(data.root);
  for (const d of data.definitions ?? []) walk(d.contents);
  return out;
}

/** Ways to break a file. Each picks a container and a row with `pick`, and may do nothing if there is nothing to break. */
const BREAKS: { name: string; apply: (data: Data, pick: (n: number) => number) => void }[] = [
  { name: 'edge to a missing vertex', apply: (d, pick) => withRows(d, pick, 'edges', (e) => (e.a = 99999)) },
  {
    name: 'duplicate vertex id',
    apply: (d, pick) => withRows(d, pick, 'vertices', (v, rows) => (v[0] = rows[0][0]), 2),
  },
  { name: 'duplicate edge id', apply: (d, pick) => withRows(d, pick, 'edges', (e, rows) => (e.id = rows[0].id), 2) },
  { name: 'duplicate face id', apply: (d, pick) => withRows(d, pick, 'faces', (f, rows) => (f.id = rows[0].id), 2) },
  {
    name: 'loop of two vertices',
    apply: (d, pick) => withRows(d, pick, 'faces', (f) => (f.outer = f.outer.slice(0, 2))),
  },
  {
    name: 'loop not joined by edges',
    apply: (d, pick) =>
      withRows(d, pick, 'faces', (f) => f.outer.length > 3 && ([f.outer[0], f.outer[1]] = [f.outer[1], f.outer[0]])),
  },
  {
    name: 'loop through a missing vertex',
    apply: (d, pick) => withRows(d, pick, 'faces', (f) => (f.outer[1] = 88888)),
  },
  { name: 'coordinate not a number', apply: (d, pick) => withRows(d, pick, 'vertices', (v) => (v[2] = 'x')) },
  { name: 'coordinate not finite', apply: (d, pick) => withRows(d, pick, 'vertices', (v) => (v[1] = null)) },
  { name: 'edge from a vertex to itself', apply: (d, pick) => withRows(d, pick, 'edges', (e) => (e.b = e.a)) },
  {
    name: 'second edge between two vertices',
    apply: (d, pick) => withRows(d, pick, 'edges', (e, rows) => rows.push({ ...e, id: e.id + 100000 })),
  },
  { name: 'edge on a missing curve', apply: (d, pick) => withRows(d, pick, 'edges', (e) => (e.curve = 'nope')) },
  { name: 'id not whole', apply: (d, pick) => withRows(d, pick, 'faces', (f) => (f.id = 1.5)) },
  { name: 'face normal missing', apply: (d, pick) => withRows(d, pick, 'faces', (f) => delete f.normal) },
  { name: 'edges not a list', apply: (d, pick) => (containers(d)[pick(containers(d).length)]!.edges = {}) },
  { name: 'group transform too short', apply: (d) => d.root.groups?.[0] && (d.root.groups[0].transform = [1, 0, 0]) },
  {
    name: 'instance of a missing definition',
    apply: (d) => d.root.instances?.[0] && (d.root.instances[0].definition = 77777),
  },
  {
    name: 'component inside itself',
    apply: (d) =>
      d.definitions?.[0] &&
      (d.definitions[0].contents.instances = [
        { id: 66666, definition: d.definitions[0].id, name: 'loop', transform: new Matrix4().toArray() },
      ]),
  },
  { name: 'bad unit', apply: (d) => (d.units.unit = 'furlong') },
  { name: 'camera not a number', apply: (d) => (d.camera.distance = 'far') },
];

function withRows(
  data: Data,
  pick: (n: number) => number,
  kind: string,
  change: (row: any, rows: any[]) => unknown,
  minRows = 1,
): void {
  // eslint-disable-line @typescript-eslint/no-explicit-any
  const candidates = containers(data).filter((c) => Array.isArray(c[kind]) && c[kind].length >= minRows);
  if (!candidates.length) return;
  const rows = candidates[pick(candidates.length)]![kind] as unknown[];
  change(rows[minRows > 1 ? 1 + pick(rows.length - 1) : pick(rows.length)], rows);
}

/** The outcome of reading text: the error message, or "opens". */
function outcome(text: string): string {
  try {
    read(text);
    return 'opens';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** The broken files, deterministically: the same names and texts on every run. */
function brokenFiles(): { name: string; text: string }[] {
  const bases = [
    { name: 'rich', text: write(richModel(), VIEW) },
    { name: 'boxes', text: write(boxes(), VIEW) },
  ];
  let seed = 20261118;
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const pick = (n: number) => Math.floor(random() * n);
  const out: { name: string; text: string }[] = [];
  for (const base of bases) {
    // Each break on its own, then 40 files with two or three breaks.
    for (const b of BREAKS) {
      const data = JSON.parse(base.text) as Data;
      b.apply(data, pick);
      out.push({ name: `${base.name}: ${b.name}`, text: JSON.stringify(data) });
    }
    for (let i = 0; i < 40; i++) {
      const data = JSON.parse(base.text) as Data;
      const names: string[] = [];
      for (let k = 0, n = 2 + pick(2); k < n; k++) {
        const b = BREAKS[pick(BREAKS.length)]!;
        names.push(b.name);
        b.apply(data, pick);
      }
      out.push({ name: `${base.name} #${i}: ${names.join(' + ')}`, text: JSON.stringify(data) });
    }
  }
  return out;
}

describe('reading broken files', () => {
  const files = brokenFiles();
  const outcomes = Object.fromEntries(files.map((f) => [f.name, outcome(f.text)]));

  it('names the same problem as the recorded reader for every broken file', () => {
    if (process.env.UPDATE_FORMAT_ERRORS || !existsSync(FIXTURE))
      writeFileSync(FIXTURE, `${JSON.stringify(outcomes, null, 2)}\n`);
    const recorded = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Record<string, string>;
    expect(outcomes).toEqual(recorded);
  });

  it('the files are really broken: most do not open, and each message names a place', () => {
    const failed = Object.values(outcomes).filter((o) => o !== 'opens');
    expect(failed.length).toBeGreaterThan(files.length * 0.8);
    for (const message of failed) expect(message.length).toBeGreaterThan(10);
  });

  it('names the same problem each time the same file is read', () => {
    for (const f of files.slice(0, 30)) expect(outcome(f.text)).toBe(outcomes[f.name]);
  });

  it('the unbroken files open and round-trip', () => {
    for (const model of [richModel(), boxes()]) {
      const text = write(model, VIEW);
      const copy = read(text).model;
      expect(JSON.stringify(snapshotModel(copy))).toBe(JSON.stringify(snapshotModel(model)));
    }
  });
});
