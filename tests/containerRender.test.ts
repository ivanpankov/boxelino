import { type BufferAttribute, Color, Matrix4, type Material, Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Entities } from '../src/core/Entities';
import { addEdge } from '../src/core/ops/addEdge';
import { makeComponent, placeInstance } from '../src/core/ops/component';
import { P, World, colorsOf } from './helpers';
import { EDGE_COLOR_INDEX, EDGE_PALETTE } from '../src/render/edgePalette';
import { DEFAULT_STYLE } from '../src/render/Style';
import { SIDE_FLAGS, twoSidedUniforms } from '../src/render/twoSidedFaces';
import { DARK, LIGHT } from '../src/render/theme';
import { pushPull } from '../src/core/ops/pushPull';
import { transformPreview } from '../src/tools/transformUtils';

const T = (x: number, y = 0, z = 0) => new Matrix4().makeTranslation(x, y, z);

function rect(e: Entities, x0: number, y0: number, x1: number, y1: number): void {
  addEdge(e, P(x0, y0), P(x1, y0));
  addEdge(e, P(x1, y0), P(x1, y1));
  addEdge(e, P(x1, y1), P(x0, y1));
  addEdge(e, P(x0, y1), P(x0, y0));
}

/** The meshes drawn for nested containers, with where each one sits in the world. */
function nested(w: World): { mesh: Mesh; at: Vector3 }[] {
  const tree = w.renderer.object.children[1]!;
  w.renderer.object.updateMatrixWorld(true);
  const out: { mesh: Mesh; at: Vector3 }[] = [];
  tree.traverse((o) => {
    if (o instanceof Mesh && o.userData.kind === 'faces')
      out.push({ mesh: o, at: new Vector3().setFromMatrixPosition(o.matrixWorld) });
  });
  return out;
}

const materialOf = (m: Mesh) => m.material as Material;
/** A drawn (not pick) face mesh of the root container. */
const rootFront = (w: World) =>
  w.renderer.object.children[0]!.children.find((o) => o instanceof Mesh && o.userData.kind === 'faces') as Mesh;

describe('rendering containers', () => {
  it('draws a group transformed by its matrix, and zoom extents includes it', () => {
    const w = new World();
    const group = w.model.root.addGroup(T(2000, 0, 0));
    rect(group.entities, 0, 0, 1000, 1000);
    w.model.notify(w.model.root.takeChanges());
    const [item] = nested(w);
    expect(item!.at.x).toBeCloseTo(2000, 6);
    // Two triangles over the square's 4 corners.
    expect((item!.mesh.geometry.getAttribute('position') as BufferAttribute).count).toBe(4);
    expect(item!.mesh.geometry.index!.count).toBe(6);
    const b = w.renderer.bounds()!;
    expect(b.min.x).toBeCloseTo(2000, 6);
    expect(b.max.x).toBeCloseTo(3000, 6);
  });

  it('instances of one definition share a geometry, and editing it updates every instance', () => {
    const w = new World();
    w.history.run('Draw', (e) => rect(e, 0, 0, 1000, 1000));
    let first = 0;
    let definition = 0;
    w.history.run('Make Component', (e) => {
      const i = makeComponent(e, e.edges.values(), e.faces.values())!;
      first = i.id;
      definition = i.definition;
      placeInstance(e, i.definition, T(3000));
    });
    const [a, b] = nested(w);
    expect(nested(w)).toHaveLength(2);
    expect(a!.mesh.geometry).toBe(b!.mesh.geometry);
    expect(a!.at.x).not.toBe(b!.at.x);

    // Edit inside the first instance: add a second square to the definition.
    w.model.setContext([first]);
    w.history.run('Draw', (e) => rect(e, 2000, 0, 3000, 1000));
    expect(w.model.registry.definitions.get(definition)!.entities.faces.size).toBe(2);
    const after = nested(w);
    expect(after).toHaveLength(2);
    for (const item of after)
      expect([
        (item.mesh.geometry.getAttribute('position') as BufferAttribute).count,
        item.mesh.geometry.index!.count,
      ]).toEqual([8, 12]);
  });

  it('dims everything outside the container being edited', () => {
    const w = new World();
    rect(w.model.root, 0, 0, 500, 500);
    const group = w.model.root.addGroup(T(2000));
    rect(group.entities, 0, 0, 1000, 1000);
    const other = w.model.root.addGroup(T(5000));
    rect(other.entities, 0, 0, 1000, 1000);
    w.model.notify(w.model.root.takeChanges());
    expect(nested(w).every((n) => !materialOf(n.mesh).transparent)).toBe(true);
    expect(materialOf(rootFront(w)).transparent).toBe(false);

    w.model.setContext([group.id]);
    const items = nested(w);
    const inside = items.find((n) => Math.abs(n.at.x - 2000) < 1)!;
    const outside = items.find((n) => Math.abs(n.at.x - 5000) < 1)!;
    expect(materialOf(inside.mesh).transparent).toBe(false);
    expect(materialOf(outside.mesh).transparent).toBe(true);
    expect(materialOf(rootFront(w)).transparent).toBe(true); // the root's own geometry

    w.model.setContext([]);
    expect(materialOf(rootFront(w)).transparent).toBe(false);
  });

  it('skips hidden groups and groups with a hidden tag', () => {
    const w = new World();
    const a = w.model.root.addGroup(T(0));
    rect(a.entities, 0, 0, 100, 100);
    const b = w.model.root.addGroup(T(1000));
    rect(b.entities, 0, 0, 100, 100);
    const c = w.model.root.addGroup(T(2000));
    rect(c.entities, 0, 0, 100, 100);
    w.model.registry.tags.set(1, { id: 1, name: 'Hidden', visible: false });
    b.tag = 1;
    w.model.notify(w.model.root.takeChanges());
    expect(nested(w)).toHaveLength(3 - 1);
    w.history.run('Hide', (e) => e.updateGroup(c.id, { hidden: true }));
    expect(nested(w)).toHaveLength(1);
    w.history.undo();
    expect(nested(w)).toHaveLength(2);
  });

  it('shows the bounding box of a selected group', () => {
    const w = new World();
    const group = w.model.root.addGroup(T(0));
    rect(group.entities, 0, 0, 1000, 1000);
    w.model.notify(w.model.root.takeChanges());
    const boxes = () => {
      let n = 0;
      w.renderer.object.children[1]!.traverse((o) => {
        if (o.userData.selectionBox) n++;
      });
      return n;
    };
    expect(boxes()).toBe(0);
    w.selection.set([], [], [group.id]);
    expect(boxes()).toBe(1);
    w.selection.clear();
    expect(boxes()).toBe(0);
  });
});

/** The palette entry an edge is drawn with, read from the root container's edge buffers. */
function edgeState(w: World, id: number): string {
  const chunks = (
    w.renderer as unknown as {
      rootGeometry: { edgeChunks: Map<number, { geometry: Mesh['geometry']; edgeIds: Int32Array }> };
    }
  ).rootGeometry.edgeChunks;
  for (const chunk of chunks.values()) {
    const i = chunk.edgeIds.indexOf(id);
    if (i < 0) continue;
    const byte = (chunk.geometry.getAttribute('edgeColor') as BufferAttribute).array[i * 2];
    return Object.entries(EDGE_COLOR_INDEX).find(([, v]) => v === byte)![0];
  }
  throw new Error(`Edge ${id} is not drawn`);
}

/** A 1 m box standing on the ground, and a lone 2 m line beside it. */
function boxAndLine(w: World) {
  w.history.run('Box', (e) => {
    rect(e, 0, 0, 1000, 1000);
    const face = [...e.faces.values()][0]!;
    pushPull(e, face, face.normal.z > 0 ? 1000 : -1000);
  });
  const boxEdges = w.edges.map((e) => e.id);
  w.draw(P(3000, 0), P(5000, 0));
  const lone = w.edges.find((e) => !boxEdges.includes(e.id))!;
  return { boxEdges, lone: lone.id };
}

describe('edges with no face', () => {
  it('draws a lone line as loose and the edges of a box as normal', () => {
    const w = new World('iso');
    const { boxEdges, lone } = boxAndLine(w);
    expect(boxEdges).toHaveLength(12);
    expect(boxEdges.map((id) => edgeState(w, id))).toEqual(boxEdges.map(() => 'normal'));
    expect(edgeState(w, lone)).toBe('loose');
  });

  it('draws it light on the dark theme, and box edges dark on both (A lone line on the dark theme)', () => {
    const w = new World('iso');
    const { boxEdges, lone } = boxAndLine(w);
    const colorOf = (id: number) => EDGE_PALETTE[edgeState(w, id) as keyof typeof EDGE_PALETTE].getHex();
    expect([colorOf(boxEdges[0]!), colorOf(lone)]).toEqual([0x1a1a1a, 0x1a1a1a]);
    try {
      w.renderer.setTheme(DARK);
      expect([colorOf(boxEdges[0]!), colorOf(lone)]).toEqual([0x1a1a1a, 0xe6e9ef]);
    } finally {
      w.renderer.setTheme(LIGHT);
    }
  });

  it('follows an edge that gains or loses a face without being changed itself', () => {
    const w = new World();
    w.draw(P(0, 0), P(1000, 0));
    const first = w.edges[0]!.id;
    w.draw(P(1000, 0), P(1000, 1000), P(0, 1000));
    expect(edgeState(w, first)).toBe('loose');
    w.draw(P(0, 1000), P(0, 0)); // closes the loop: every side now bounds the face
    expect(w.faces).toHaveLength(1);
    expect(w.edges.map((e) => edgeState(w, e.id))).toEqual(['normal', 'normal', 'normal', 'normal']);
    w.history.undo();
    expect(edgeState(w, first)).toBe('loose');
    w.history.redo();
    w.history.run('Erase face', (e) => e.removeFace([...e.faces.values()][0]!));
    expect(w.edges.map((e) => edgeState(w, e.id))).toEqual(['loose', 'loose', 'loose', 'loose']);
  });

  it('keeps a moved edge of a face dark in a live preview', () => {
    const w = new World('iso');
    const { boxEdges } = boxAndLine(w);
    const edge = w.model.root.edges.get(boxEdges[0]!)!;
    const source = {
      vertexIds: [edge.start.id, edge.end.id],
      edgeIds: [edge.id],
      faceIds: [],
      groupIds: [],
      instanceIds: [],
    };
    const preview = transformPreview(w.model.root, source, false)!;
    w.renderer.preview.show(preview.spec);
    preview.update(w.renderer.preview, T(0, 0, 100));
    const parts = (
      w.renderer as unknown as {
        live: { parts: { geometry: { edgeChunks: Map<number, { geometry: Mesh['geometry'] }> } }[] };
      }
    ).live.parts;
    const bytes = parts.flatMap((part) =>
      [...part.geometry.edgeChunks.values()].flatMap((c) => [
        ...(c.geometry.getAttribute('edgeColor') as BufferAttribute).array,
      ]),
    );
    expect(bytes.length).toBeGreaterThan(0);
    expect(bytes).not.toContain(EDGE_COLOR_INDEX.loose);
  });
});

describe('face colours follow the theme', () => {
  const uniformsOf = (w: World) => {
    const u = twoSidedUniforms(materialOf(rootFront(w)))!;
    return [u.frontColor.value.getHex(), u.backColor.value.getHex()];
  };

  it('switches a default box to the dark front colour, keeps a painted one and rebuilds no positions', () => {
    const w = new World('iso');
    boxAndLine(w);
    w.history.run('Second box', (e) => rect(e, 2000, 2000, 3000, 3000));
    const painted = w.faces.at(-1)!;
    const red = [...w.model.registry.materials.values()].find((m) => m.name === 'Red')!;
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(painted.id)!, red.id, undefined));
    const paintedColor = colorsOf(w, 'front', painted.id);
    const mesh = rootFront(w);
    const positions = mesh.geometry.getAttribute('position') as BufferAttribute;
    const { geometry } = mesh;
    const version = positions.version;
    expect(uniformsOf(w)).toEqual([0xf3f1ec, 0xa9b6c8]);
    try {
      w.renderer.setTheme(DARK);
      expect(rootFront(w)).toBe(mesh);
      expect([mesh.geometry, mesh.geometry.getAttribute('position')]).toEqual([geometry, positions]);
      expect(positions.version).toBe(version);
      expect(uniformsOf(w)).toEqual([DARK.faceFront, DARK.faceBack]);
      // The painted face keeps its material's colour, which its vertex colours hold.
      expect(colorsOf(w, 'front', painted.id)).toEqual(paintedColor);
    } finally {
      w.renderer.setTheme(LIGHT);
    }
    expect(uniformsOf(w)).toEqual([0xf3f1ec, 0xa9b6c8]);
  });

  it('keeps the colour a painted group passes to its faces, in both themes', () => {
    const w = new World();
    const group = w.model.root.addGroup(T(0));
    rect(group.entities, 0, 0, 100, 100);
    const red = [...w.model.registry.materials.values()].find((m) => m.name === 'Red')!;
    group.material = red.id;
    w.model.notify(w.model.root.takeChanges());
    const front = () => twoSidedUniforms(materialOf(nested(w)[0]!.mesh))!.frontColor.value.getHex();
    expect(front()).toBe(new Color(red.color).getHex());
    try {
      w.renderer.setTheme(DARK);
      expect(front()).toBe(new Color(red.color).getHex());
    } finally {
      w.renderer.setTheme(LIGHT);
    }
  });

  it('draws Hidden Line white with dark edges, or dark with light edges, the style unchanged', () => {
    const w = new World('iso');
    const { boxEdges, lone } = boxAndLine(w);
    const style = { ...DEFAULT_STYLE, hiddenLine: true, sky: false, ground: false };
    w.renderer.setStyle(style);
    const drawn = () => ({
      faces: uniformsOf(w),
      edge: EDGE_PALETTE[edgeState(w, boxEdges[0]!) as 'normal'].getHex(),
      loose: EDGE_PALETTE[edgeState(w, lone) as 'loose'].getHex(),
    });
    expect(drawn()).toEqual({ faces: [0xffffff, 0xffffff], edge: 0x1a1a1a, loose: 0x1a1a1a });
    const before = { ...w.renderer.style };
    try {
      w.renderer.setTheme(DARK);
      expect(drawn()).toEqual({ faces: [0x20242b, 0x20242b], edge: 0xd8dce3, loose: 0xd8dce3 });
      expect(w.renderer.style).toEqual(before);
      // A style change on the dark theme takes the dark theme's colours too.
      w.renderer.setStyle(DEFAULT_STYLE);
      expect(drawn()).toEqual({ faces: [DARK.faceFront, DARK.faceBack], edge: DARK.edge, loose: DARK.loose });
    } finally {
      w.renderer.setTheme(LIGHT);
    }
  });

  it('colours a selected face whole in dark Hidden Line, where a tint of the dark face would not show', () => {
    const w = new World('iso');
    boxAndLine(w);
    const face = w.faces[0]!;
    const flags = () => {
      const attribute = rootFront(w).geometry.getAttribute('sides') as BufferAttribute;
      return [...attribute.array].filter((v) => v & SIDE_FLAGS.solid).length;
    };
    w.renderer.setStyle({ ...DEFAULT_STYLE, hiddenLine: true });
    w.selection.set([], [face.id]);
    expect(flags()).toBe(0); // light: the tint of a white face shows
    try {
      w.renderer.setTheme(DARK);
      expect(flags()).toBeGreaterThan(0);
      const want = new Color(DARK.hiddenLineTints!.selected).toArray();
      colorsOf(w, 'front', face.id)
        .slice(0, 3)
        .forEach((c, i) => expect(c).toBeCloseTo(want[i]!, 2));
      w.selection.clear();
      expect(flags()).toBe(0);
      w.selection.set([], [face.id]);
      w.renderer.setStyle(DEFAULT_STYLE);
      expect(flags()).toBe(0); // shaded styles tint the face colour
    } finally {
      w.renderer.setTheme(LIGHT);
    }
  });
});
