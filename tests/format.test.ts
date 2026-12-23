import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import { Document } from '../src/app/Document';
import { History } from '../src/commands/History';
import type { ImageTexture } from '../src/core/Material';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { addPolyline } from '../src/core/ops/addPolyline';
import { makeComponent, placeInstance } from '../src/core/ops/component';
import { pushPull } from '../src/core/ops/pushPull';
import { snapshotModel } from '../src/core/serialize';
import {
  FORMAT,
  FormatError,
  MIGRATIONS,
  type Migration,
  VERSION,
  type ViewState,
  read,
  write,
} from '../src/io/format';
import { MemoryPlatform } from '../src/io/platform/MemoryPlatform';
import { DEFAULT_STYLE, STYLE_PRESETS } from '../src/render/Style';
import { DEFAULT_SUN } from '../src/render/sun';

const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);
const T = (x: number, y = 0, z = 0) => new Matrix4().makeTranslation(x, y, z);

const VIEW: ViewState = {
  unit: 'cm',
  precision: { mm: 0, cm: 2, m: 4 },
  camera: { target: [100, -200, 300], yaw: 0.5, elevation: 0.7, distance: 12345, mode: 'parallel' },
  style: { ...STYLE_PRESETS.find((p) => p.name === 'Hidden Line')!.style },
  sun: { ...DEFAULT_SUN, shadows: true, date: '2026-03-01', minutes: 600, latitude: 40.4, longitude: -3.7, north: 15 },
};

function rect(e: Entities, x0: number, y0 = 0, size = 1000): void {
  addEdge(e, P(x0, y0), P(x0 + size, y0));
  addEdge(e, P(x0 + size, y0), P(x0 + size, y0 + size));
  addEdge(e, P(x0 + size, y0 + size), P(x0, y0 + size));
  addEdge(e, P(x0, y0 + size), P(x0, y0));
}

/** A model that uses every kind of thing the format carries. */
function richModel(): Model {
  const model = new Model();
  const root = model.root;
  rect(root, 0);
  const box = [...root.faces.values()][0]!;
  pushPull(root, box, 700);
  // A hole, a hidden edge, a soft edge.
  rect(root, 3000, 0, 2000);
  rect(root, 3500, 500, 500);
  const [first] = [...root.edges.values()];
  root.setEdgeFlags(first!, false, true);
  root.setEdgeFlags([...root.edges.values()][2]!, true, false);
  // A circle (a curve).
  const ring = Array.from({ length: 12 }, (_, i) =>
    P(8000 + 500 * Math.cos((i / 12) * Math.PI * 2), 500 * Math.sin((i / 12) * Math.PI * 2)),
  );
  addPolyline(root, ring, {
    closed: true,
    curve: { kind: 'circle', center: P(8000, 0), normal: P(0, 0, 1), radius: 500 },
  });
  // Guides, a dimension, a text note.
  root.addGuideLine(P(0, 500), P(1, 0));
  root.addGuidePoint(P(10, 10), P(0, 0));
  const [a, b] = [...root.vertices.values()];
  root.addDimension({ kind: 'vertex', id: a!.id }, { kind: 'vertex', id: b!.id }, [0, 300, 0], 'about 1 m');
  root.addNote({ kind: 'edgeMid', id: [...root.edges.values()][0]!.id }, [100, 100, 0], 'a note');
  // Materials and tags.
  const red = [...model.registry.materials.values()].find((m) => m.name === 'Red')!;
  root.setFaceMaterials([...root.faces.values()][0]!, red.id, red.id);
  root.addMaterial('Custom', '#123456', 0.5);
  root.addTag('Furniture');
  // A nested group, a component with two instances.
  const group = root.addGroup(T(0, 5000), 'House');
  rect(group.entities, 0);
  const inner = group.entities.addGroup(T(100), 'Room');
  inner.locked = true;
  inner.tag = 1;
  rect(inner.entities, 0, 0, 300);
  // Section planes: one active in the root, one inactive; one active inside the group.
  root.addSection([500, 500, 350], [0, 0, 1], 'Plan', true);
  root.addSection([0, 500, 0], [0, -1, 0], 'Front', false, undefined, true);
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

describe('file format: round trip', () => {
  it('reads back a box whose corner notch was pushed through the bottom', () => {
    const model = new Model();
    const e = model.root;
    rect(e, 0);
    pushPull(e, [...e.faces.values()][0]!, 1000);
    addEdge(e, P(700, 0, 1000), P(700, 400, 1000));
    addEdge(e, P(700, 400, 1000), P(1000, 400, 1000));
    const faceAt = (z: number, small: boolean) =>
      [...e.faces.values()].find(
        (f) => f.normal.z > 0.99 && f.outer.every((v) => v.position.z === z && (!small || v.position.y <= 400)),
      )!;
    pushPull(e, faceAt(1000, true), -500);
    pushPull(e, faceAt(500, false), -500);
    const result = read(write(model, VIEW));
    expect(JSON.stringify(snapshotModel(result.model))).toBe(JSON.stringify(snapshotModel(model)));
  });

  it('reads back a plank pushed past its far face, with the block in its group', () => {
    const model = new Model();
    const e = model.root;
    rect(e, 0);
    pushPull(e, [...e.faces.values()][0]!, 18);
    addEdge(e, P(300, 300, 18), P(700, 300, 18));
    addEdge(e, P(700, 300, 18), P(700, 700, 18));
    addEdge(e, P(700, 700, 18), P(300, 700, 18));
    addEdge(e, P(300, 700, 18), P(300, 300, 18));
    const square = [...e.faces.values()].find(
      (f) => f.normal.z > 0.99 && f.outer.every((v) => v.position.z === 18 && v.position.x >= 300),
    )!;
    pushPull(e, square, -30);
    expect(e.groups.size).toBe(1);
    const result = read(write(model, VIEW));
    expect(JSON.stringify(snapshotModel(result.model))).toBe(JSON.stringify(snapshotModel(model)));
  });

  it.each([
    ['corner', 700, 1000],
    ['edge', 300, 700],
  ])('reads back a box with a rectangle on its %s pushed through in one go', (_name, x0, x1) => {
    const model = new Model();
    const e = model.root;
    rect(e, 0);
    pushPull(e, [...e.faces.values()][0]!, 1000);
    for (const [a, b] of [
      [P(x0, 0, 1000), P(x0, 400, 1000)],
      [P(x0, 400, 1000), P(x1, 400, 1000)],
      [P(x1, 400, 1000), P(x1, 0, 1000)],
    ] as const)
      addEdge(e, a, b);
    const cut = [...e.faces.values()].find(
      (f) => f.normal.z > 0.99 && f.outer.every((v) => v.position.z === 1000 && v.position.y <= 400),
    )!;
    pushPull(e, cut, -1000);
    const result = read(write(model, VIEW));
    expect(JSON.stringify(snapshotModel(result.model))).toBe(JSON.stringify(snapshotModel(model)));
  });

  it('writes and reads back an identical model and view', () => {
    const model = richModel();
    const text = write(model, VIEW);
    const result = read(text);
    expect(JSON.stringify(snapshotModel(result.model))).toBe(JSON.stringify(snapshotModel(model)));
    expect(result.view).toEqual(VIEW);
    expect(write(result.model, result.view)).toBe(text); // and again: stable
  });

  it('reports how long each phase of reading took, once each and in order, when asked', () => {
    const text = write(richModel(), VIEW);
    const phases: [string, number][] = [];
    const result = read(text, MIGRATIONS, (name, ms) => phases.push([name, ms]));
    // Checking and building are one pass.
    expect(phases.map(([name]) => name)).toEqual(['parse', 'check and build']);
    for (const [, ms] of phases) expect(ms).toBeGreaterThanOrEqual(0);
    // Without a recorder the result is the same.
    expect(write(read(text).model, VIEW)).toBe(write(result.model, VIEW));
  });

  it('opens faces on exactly the edges of their loops, as adding them does (faces linked without a second lookup)', () => {
    const model = richModel();
    const copy = read(write(model, VIEW)).model;
    const containers = (m: Model): Entities[] => {
      const out: Entities[] = [];
      const walk = (e: Entities) => {
        out.push(e);
        for (const g of e.groups.values()) walk(g.entities);
      };
      walk(m.root);
      for (const d of [...m.registry.definitions.values()].sort((a, b) => a.id - b.id)) walk(d.entities);
      return out;
    };
    const facesOnEdges = (e: Entities) =>
      [...e.edges.values()].map((edge) => [edge.id, [...edge.faces].map((f) => f.id).sort((a, b) => a - b)]);
    const [a, b] = [containers(model), containers(copy)];
    expect(b.length).toBe(a.length);
    a.forEach((e, i) => expect(facesOnEdges(b[i]!)).toEqual(facesOnEdges(e)));
    // Outside loading a file, faces go through addFace, which looks their edges up.
    const face = [...copy.root.faces.values()][0]!;
    expect(() => copy.root.addLoadedFace(face.outer, [], face.normal, 999_999, [])).toThrow(/only for loading/);
  });

  it('moves an opened file into the model in use without copying it (Model.adopt), and it stays editable', () => {
    const text = write(richModel(), VIEW);
    const live = new Model();
    rect(live.root, 50_000); // what was open before
    const root = live.root;
    live.adopt(read(text).model);
    expect(live.root).toBe(root);
    expect(write(live, VIEW)).toBe(text);
    const containers: Entities[] = [];
    const walk = (e: Entities): void => {
      containers.push(e);
      for (const g of e.groups.values()) walk(g.entities);
    };
    walk(live.root);
    for (const d of live.registry.definitions.values()) walk(d.entities);
    expect(containers.length).toBeGreaterThan(2);
    for (const e of containers) expect(e.registry).toBe(live.registry);

    // An edit inside a group, and in the root, then undo: back to the file exactly.
    const history = new History(live);
    const group = [...live.root.groups.values()][0]!;
    live.enter(group.id);
    history.run('Line', (e) => void addEdge(e, P(7000, 7000), P(8000, 7000)));
    live.leave();
    history.run('Line', (e) => void addEdge(e, P(9000, 9000), P(9500, 9000)));
    expect(write(live, VIEW)).not.toBe(text);
    history.undo();
    history.undo();
    expect(write(live, VIEW)).toBe(text);
  });

  it('keeps ids, flags, curves, groups, instances, materials, tags and the camera', () => {
    const model = richModel();
    const { model: copy, view } = read(write(model, VIEW));
    expect([...copy.root.vertices.keys()]).toEqual([...model.root.vertices.keys()]);
    expect([...copy.root.edges.values()].map((e) => [e.id, e.soft, e.hidden, e.curveId])).toEqual(
      [...model.root.edges.values()].map((e) => [e.id, e.soft, e.hidden, e.curveId]),
    );
    expect(copy.root.curves.size).toBe(1);
    expect([...copy.root.faces.values()].filter((f) => f.inner.length).length).toBe(1);
    expect(copy.root.guides.size).toBe(2);
    expect([...copy.root.dimensions.values()][0]!.text).toBe('about 1 m');
    expect([...copy.root.notes.values()][0]!.text).toBe('a note');
    const house = [...copy.root.groups.values()][0]!;
    expect(house.name).toBe('House');
    const room = [...house.entities.groups.values()][0]!;
    expect(room).toMatchObject({ locked: true, tag: 1 });
    expect(copy.registry.definitions.size).toBe(1);
    expect([...copy.root.instances.values()].map((i) => i.hidden).sort()).toEqual([false, true]);
    expect(copy.registry.tags.get(1)!.name).toBe('Furniture');
    expect([...copy.registry.materials.values()].some((m) => m.name === 'Custom' && m.opacity === 0.5)).toBe(true);
    expect([...copy.root.sections.values()].map((s) => [s.name, s.active, s.origin, s.normal])).toEqual([
      ['Plan', true, [500, 500, 350], [0, 0, 1]],
      ['Front', false, [0, 500, 0], [0, -1, 0]],
    ]);
    expect(house.entities.activeSection?.name).toBe('Cut');
    expect([...copy.root.sections.values()].map((s) => s.hidden)).toEqual([undefined, true]);
    expect(view.camera.mode).toBe('parallel');
    // The undo history is not saved, and the copy is a separate model.
    expect(copy).not.toBe(model);
  });

  it('round-trips random drawings (fuzz)', () => {
    const rng = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    for (let seed = 1; seed <= 150; seed++) {
      const random = rng(seed);
      const model = new Model();
      const n = 3 + Math.floor(random() * 9);
      for (let i = 0; i < n; i++) {
        const p = () => P(Math.floor(random() * 6) * 500, Math.floor(random() * 6) * 500);
        const a = p();
        const b = p();
        if (a.distanceTo(b) > 1) addEdge(model.root, a, b);
      }
      if (seed % 5 === 0) model.root.addGroup(T(seed), `G${seed}`);
      // Some drawings carry a material with a library texture or an image.
      if (seed % 3 !== 0) {
        const material = model.root.addMaterial(`Textured ${seed}`, '#ffffff', 1);
        model.root.updateMaterial(material.id, {
          texture:
            seed % 3 === 1
              ? {
                  pattern: 'oak-boards',
                  width: 100 + seed,
                  height: 200 + seed,
                  ...(seed % 2 ? { turned: true as const } : {}),
                }
              : { image: 'data:image/png;base64,AAAA', width: 50 + seed, height: 80 },
        });
      }
      const text = write(model, VIEW);
      expect(write(read(text).model, VIEW)).toBe(text);
    }
  });
});

describe('file format: hidden section planes', () => {
  const saved = () => JSON.parse(write(richModel(), VIEW)) as Record<string, any>;

  it('writes `hidden` only for a hidden plane, in the same file version', () => {
    const data = saved();
    expect(data.version).toBe(VERSION);
    expect(data.root.sections.map((s: Record<string, unknown>) => ('hidden' in s ? s.hidden : 'absent'))).toEqual([
      'absent',
      true,
    ]);
  });

  it('opens a plane with no `hidden`, as earlier files have none, shown', () => {
    const data = saved();
    for (const section of data.root.sections) delete section.hidden;
    const { model } = read(JSON.stringify(data));
    expect([...model.root.sections.values()].map((s) => 'hidden' in s)).toEqual([false, false]);
  });

  it('refuses a `hidden` that is not true or false, naming its place', () => {
    const data = saved();
    data.root.sections[1].hidden = 'yes';
    expect(() => read(JSON.stringify(data))).toThrow(/root\.sections\[1\]\.hidden.*true or false/);
  });
});

describe('file format: bad files', () => {
  const good = () => JSON.parse(write(richModel(), VIEW)) as Record<string, any>;
  const message = (data: unknown) => {
    try {
      read(typeof data === 'string' ? data : JSON.stringify(data));
    } catch (error) {
      expect(error).toBeInstanceOf(FormatError);
      return (error as Error).message;
    }
    throw new Error('expected the file to be rejected');
  };

  it('rejects text that is not JSON or not a Boxelino file', () => {
    expect(message('{not json')).toMatch(/not valid JSON/);
    expect(message({ format: 'other', version: 1 })).toMatch(/not a Boxelino file/);
    expect(message([1, 2])).toMatch(/expected an object/);
  });

  it('rejects a newer version and a missing version', () => {
    expect(message({ ...good(), version: VERSION + 1 })).toMatch(/newer version/);
    expect(message({ ...good(), version: undefined })).toMatch(/version/);
  });

  it('says where the problem is', () => {
    const edge = good();
    edge.root.edges[0].b = 99999;
    expect(message(edge)).toMatch(/root\.edges\[0\].*vertex that does not exist/);

    const loop = good();
    loop.root.faces[0].outer = [loop.root.faces[0].outer[0], loop.root.faces[0].outer[1]];
    expect(message(loop)).toMatch(/root\.faces\[0\]\.outer.*at least 3/);

    const missingEdge = good();
    missingEdge.root.edges = missingEdge.root.edges.slice(1);
    expect(message(missingEdge)).toMatch(/no edge|does not exist/);

    const second = good();
    const first = second.root.edges[0];
    second.root.edges.push({ id: 999_999, a: first.b, b: first.a });
    expect(message(second)).toBe(
      `root.edges[${second.root.edges.length - 1}]: a second edge between vertices ${first.b} and ${first.a}`,
    );

    const coordinate = good();
    coordinate.root.vertices[0][1] = null;
    expect(message(coordinate)).toMatch(/root\.vertices\[0\]\[1\].*number/);

    const dup = good();
    dup.root.vertices[1][0] = dup.root.vertices[0][0];
    expect(message(dup)).toMatch(/duplicate vertex id/);

    const instance = good();
    instance.root.instances[0].definition = 777;
    expect(message(instance)).toMatch(/component that does not exist/);

    const anchor = good();
    anchor.root.dimensions[0].a = { kind: 'vertex', id: 88888 };
    expect(message(anchor)).toMatch(/dimensions\[0\]\.a.*vertex that does not exist/);

    const colour = good();
    colour.materials[0].color = 'red';
    expect(message(colour)).toMatch(/materials\[0\]\.color/);

    const units = good();
    units.units.unit = 'ft';
    expect(message(units)).toMatch(/units\.unit/);
  });

  it('rejects a component that contains itself', () => {
    const data = good();
    const def = data.definitions[0];
    def.contents.instances = [{ id: 50, definition: def.id, name: 'loop', transform: new Matrix4().toArray() }];
    expect(message(data)).toMatch(/contains itself/);
  });

  it('never half-loads: a failing read throws and the model in use is untouched', () => {
    const model = richModel();
    const before = JSON.stringify(snapshotModel(model));
    const bad = good();
    bad.root.edges[0].a = 424242;
    expect(() => read(JSON.stringify(bad))).toThrow(FormatError);
    expect(JSON.stringify(snapshotModel(model))).toBe(before);
  });
});

describe('file format: textures', () => {
  const PATTERN = { pattern: 'oak-boards', width: 600, height: 900, turned: true as const };
  const IMAGE = { image: 'data:image/png;base64,AAAA', width: 300, height: 400 };
  const withTextures = () => {
    const model = new Model();
    const floor = model.root.addMaterial('Floor', '#ffffff');
    model.root.updateMaterial(floor.id, { texture: { ...PATTERN } });
    const photo = model.root.addMaterial('Photo', '#808080');
    model.root.updateMaterial(photo.id, { texture: { ...IMAGE } });
    return { model, floor: floor.id, photo: photo.id };
  };
  const messageOf = (data: unknown): string => {
    try {
      read(JSON.stringify(data));
    } catch (error) {
      return (error as Error).message;
    }
    return 'opens';
  };

  it('round-trips a library texture and an image texture, and writes the same text again', () => {
    const { model, floor, photo } = withTextures();
    const text = write(model, VIEW);
    const copy = read(text).model;
    expect(copy.registry.materials.get(floor)!.texture).toEqual(PATTERN);
    expect(copy.registry.materials.get(photo)!.texture).toEqual(IMAGE);
    expect(write(copy, VIEW)).toBe(text);
  });

  it('round-trips an imported image with its size, turn and average colour, as the same text', () => {
    const model = new Model();
    const photo = model.root.addMaterial('Panel', '#ffffff');
    const texture = {
      image: 'data:image/jpeg;base64,AAAA',
      width: 2400,
      height: 1200,
      turned: true as const,
      average: '#8a4b2c',
    };
    model.root.updateMaterial(photo.id, { texture: { ...texture } });
    const text = write(model, VIEW);
    const copy = read(text).model;
    expect(copy.registry.materials.get(photo.id)!.texture).toEqual(texture);
    expect(write(copy, VIEW)).toBe(text);
  });

  it('opens an image with only the image and a size, unturned, and writes it back without the new fields', () => {
    const { model, photo } = withTextures();
    const text = write(model, VIEW);
    const copy = read(text).model;
    const texture = copy.registry.materials.get(photo)!.texture as ImageTexture;
    expect(texture.turned).toBeUndefined();
    expect(texture.average).toBeUndefined();
    const written = JSON.parse(write(copy, VIEW)) as { materials: { id: string; texture?: object }[] };
    expect(Object.keys(written.materials.find((m) => m.id === photo)!.texture!).sort()).toEqual([
      'height',
      'image',
      'width',
    ]);
  });

  it('refuses an image whose average is not #rrggbb or whose turn is not true', () => {
    const data = JSON.parse(write(withTextures().model, VIEW)) as Record<string, any>;
    const index = data.materials.findIndex((m: any) => m.texture && 'image' in m.texture);
    const break_ = (change: (texture: any) => void) => {
      const copy = structuredClone(data);
      change(copy.materials[index].texture);
      return messageOf(copy);
    };
    const at = new RegExp(`materials\\[${index}\\]\\.texture`);
    expect(break_((t) => (t.average = 'brown'))).toMatch(at);
    expect(break_((t) => (t.average = 'brown'))).toMatch(/#rrggbb/);
    expect(break_((t) => (t.average = 7))).toMatch(/#rrggbb/);
    expect(break_((t) => (t.average = '#abc'))).toMatch(/#rrggbb/);
    expect(break_((t) => (t.turned = false))).toMatch(/texture\.turned.*true/);
    expect(break_((t) => (t.average = '#A0b1C2'))).toBe('opens');
  });

  it('says which material has a bad texture', () => {
    const data = JSON.parse(write(withTextures().model, VIEW)) as Record<string, any>;
    const index = data.materials.findIndex((m: any) => m.texture && 'pattern' in m.texture);
    const break_ = (change: (texture: any) => void) => {
      const copy = structuredClone(data);
      change(copy.materials[index].texture);
      return messageOf(copy);
    };
    expect(break_((t) => (t.width = 0))).toMatch(new RegExp(`materials\\[${index}\\]\\.texture.*positive size`));
    expect(break_((t) => (t.height = -5))).toMatch(/positive size/);
    expect(break_((t) => (t.pattern = ''))).toMatch(/texture\.pattern.*texture id/);
    expect(break_((t) => (t.pattern = 7))).toMatch(/texture\.pattern/);
    expect(break_((t) => (t.turned = 'yes'))).toMatch(/texture\.turned/);
    const noImage = structuredClone(data);
    const image = noImage.materials.findIndex((m: any) => m.texture && 'image' in m.texture);
    delete noImage.materials[image].texture.image;
    expect(messageOf(noImage)).toMatch(/texture\.image.*image/);
    const neither = structuredClone(data);
    neither.materials[index].texture = { width: 10, height: 10 };
    expect(messageOf(neither)).toMatch(/texture\.image/);
  });

  it('opens a pattern this version does not know and writes it back unchanged', () => {
    const { model } = withTextures();
    const data = JSON.parse(write(model, VIEW)) as Record<string, any>;
    for (const m of data.materials) if (m.texture && 'pattern' in m.texture) m.texture.pattern = 'herringbone-oak';
    const text = JSON.stringify(data);
    const opened = read(text).model;
    expect([...opened.registry.materials.values()].some((m) => (m.texture as any)?.pattern === 'herringbone-oak')).toBe(
      true,
    );
    expect(write(opened, VIEW)).toBe(text);
  });

  it('round-trips a material group, writes the same text again, and writes none for a material without one', () => {
    const { model, floor, photo } = withTextures();
    model.root.updateMaterial(photo, { group: 'Masonry' });
    const text = write(model, VIEW);
    const copy = read(text).model;
    expect(copy.registry.materials.get(photo)!.group).toBe('Masonry');
    expect(copy.registry.materials.get(floor)!.group).toBeUndefined();
    expect(write(copy, VIEW)).toBe(text);
    const written = JSON.parse(text) as { materials: { id: string; group?: string }[] };
    expect(written.materials.find((m) => m.id === floor)).not.toHaveProperty('group');
    expect(written.materials.find((m) => m.id === photo)!.group).toBe('Masonry');
  });

  it('opens a file without groups and writes it back without them', () => {
    const { model } = withTextures();
    const text = write(model, VIEW);
    expect(text).not.toContain('"group"');
    expect(write(read(text).model, VIEW)).toBe(text);
  });

  it('refuses a group that is not text and names the material', () => {
    const data = JSON.parse(write(withTextures().model, VIEW)) as Record<string, any>;
    data.materials[0].group = 7;
    expect(messageOf(data)).toMatch(/materials\[0\]\.group.*text/);
    data.materials[0].group = 'Roofing';
    expect(messageOf(data)).toBe('opens');
  });

  it('opens a version-2 file and saves it as version 3, and refuses version 4', () => {
    const v2 = JSON.parse(write(withTextures().model, VIEW)) as Record<string, any>;
    for (const m of v2.materials) delete m.texture;
    v2.version = 2;
    const { model } = read(JSON.stringify(v2));
    expect(model.registry.materials.size).toBe(v2.materials.length);
    expect(JSON.parse(write(model, VIEW)).version).toBe(3);
    expect(VERSION).toBe(3);
    expect(messageOf({ ...v2, version: 4 })).toMatch(/newer version/);
  });
});

describe('file format: migrations', () => {
  it('upgrades an old version step by step', () => {
    const old = JSON.parse(write(richModel(), VIEW)) as Record<string, any>;
    // A fake version 0 had `name` where version 1 has `units` (and no `format` change).
    old.version = 0;
    const legacyUnits = old.units;
    delete old.units;
    old.unit = legacyUnits.unit;
    const migrations: Record<number, Migration> = {
      ...MIGRATIONS,
      0: (data) => {
        const { unit, ...rest } = data as Record<string, any>;
        return { ...rest, units: { unit, precision: legacyUnits.precision } };
      },
    };
    const result = read(JSON.stringify(old), migrations);
    expect(result.view.unit).toBe('cm');
    expect(result.model.root.faces.size).toBeGreaterThan(0);
  });

  it('refuses an old version that has no migration', () => {
    const old = { ...JSON.parse(write(new Model(), VIEW)), version: 0 };
    expect(() => read(JSON.stringify(old), {})).toThrow(/cannot be upgraded/);
    expect(() => read(write(new Model(), VIEW))).not.toThrow();
    expect(FORMAT).toBe('boxelino');
  });

  it('opens a version-1 file with no section planes and the default style', () => {
    const model = new Model();
    rect(model.root, 0);
    const v1 = JSON.parse(write(model, VIEW)) as Record<string, any>;
    v1.version = 1;
    delete v1.root.sections;
    delete v1.style;
    delete v1.sun;
    const { model: opened, view } = read(JSON.stringify(v1));
    expect(opened.root.sections.size).toBe(0);
    expect(opened.root.faces.size).toBe(1);
    expect(view.style).toEqual(DEFAULT_STYLE);
    expect(view.sun).toEqual(DEFAULT_SUN);
    expect(view.sun!.shadows).toBe(false);
  });

  it('keeps the sun through a save and rejects a bad one', () => {
    const { view } = read(write(new Model(), VIEW));
    expect(view.sun).toEqual(VIEW.sun);
    const data = JSON.parse(write(new Model(), VIEW)) as Record<string, any>;
    data.sun.elevation = 120;
    expect(() => read(JSON.stringify(data))).toThrow(/sun\.elevation/);
  });

  it('keeps the chosen style preset through a save, and rejects a style switch that is not true or false', () => {
    for (const preset of STYLE_PRESETS) {
      const { view } = read(write(new Model(), { ...VIEW, style: { ...preset.style } }));
      expect(view.style).toEqual(preset.style);
    }
    const data = JSON.parse(write(new Model(), VIEW)) as Record<string, any>;
    data.style.xray = 'yes';
    expect(() => read(JSON.stringify(data))).toThrow(/style\.xray/);
  });

  it('rejects two active section planes in one container', () => {
    const data = JSON.parse(write(richModel(), VIEW)) as Record<string, any>;
    data.root.sections[1].active = true;
    expect(() => read(JSON.stringify(data))).toThrow(/only one section plane/);
  });
});

describe('file format: the name and the marker', () => {
  it('writes the marker boxelino, and refuses a file with another one', () => {
    const text = write(richModel(), VIEW);
    expect(JSON.parse(text).format).toBe('boxelino');
    const other = text.replace('"format":"boxelino"', '"format":"other-app"');
    expect(other).not.toBe(text);
    expect(() => read(other)).toThrow(/not a Boxelino file/);
  });

  it('writes the same text whatever the file is called', async () => {
    const model = richModel();
    const platform = new MemoryPlatform();
    const doc = new Document(platform, new History(model), {
      serialize: () => write(model, VIEW),
      load: () => {},
      reset: () => {},
      askSave: async () => null,
      showError: () => {},
      changed: () => {},
    });
    for (const name of ['a.boxe', 'b.boxe']) {
      platform.willSave(name);
      expect(await doc.saveAs()).toBe(true);
    }
    const [first, second] = [...platform.files.values()];
    expect([first!.name, second!.name]).toEqual(['a.boxe', 'b.boxe']);
    expect(second!.bytes).toEqual(first!.bytes);
  });
});
