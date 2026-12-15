import {
  Box3,
  type Color,
  GreaterDepth,
  type LineBasicMaterial,
  type ShaderMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  ShaderLib,
  Vector3,
  type BufferAttribute,
  type BufferGeometry,
  type Material,
  type WebGLRenderer,
} from 'three';
import { SunLight } from '../src/render/SunLight';
import { DEFAULT_SUN, sunDirection } from '../src/render/sun';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { addEdge } from '../src/core/ops/addEdge';
import { addPolyline } from '../src/core/ops/addPolyline';
import { pushPull } from '../src/core/ops/pushPull';
import { DEFAULT_STYLE } from '../src/render/Style';
import { Background } from '../src/render/Background';
import { Document } from '../src/app/Document';
import { Model } from '../src/core/Model';
import { type ViewState, read, write } from '../src/io/format';
import { MemoryPlatform } from '../src/io/platform/MemoryPlatform';
import { StillFrameTarget } from '../src/render/StillFrameTarget';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { P, World, colorsOf } from './helpers';
import { transformVertices } from '../src/core/ops/transform';
import { ContainerGeometry, buildMaterialSet, indexArrayFor } from '../src/render/ContainerGeometry';
import {
  SIDE_FLAGS,
  patchTwoSided,
  texturedSideMaterial,
  twoSidedFaceMaterial,
  twoSidedUniforms,
} from '../src/render/twoSidedFaces';
import { TextureLibrary } from '../src/render/TextureLibrary';
import { EDGE_COLOR_INDEX, EDGE_PALETTE, patchEdgeDrop, patchEdgePalette } from '../src/render/edgePalette';
import { DARK, LIGHT } from '../src/render/theme';
import { Overlay } from '../src/render/Overlay';
import { HaloLine } from '../src/render/thickLines';
import type { Entities } from '../src/core/Entities';
import { luminance } from './colorMath';
import { fakeDocument } from './fakeDom';

function triangles(w: World) {
  const mesh = w.renderer.faceMeshes[0];
  if (!mesh) return [];
  const pos = mesh.geometry.getAttribute('position') as BufferAttribute;
  const index = mesh.geometry.index!;
  const out: Vector3[][] = [];
  for (let i = 0; i < index.count; i += 3) {
    out.push([0, 1, 2].map((k) => new Vector3().fromBufferAttribute(pos, index.getX(i + k))));
  }
  return out;
}

const area = (t: Vector3[]) =>
  new Vector3().crossVectors(t[1]!.clone().sub(t[0]!), t[2]!.clone().sub(t[0]!)).length() / 2;
const normalOf = (t: Vector3[]) =>
  new Vector3().crossVectors(t[1]!.clone().sub(t[0]!), t[2]!.clone().sub(t[0]!)).normalize();

describe('ModelRenderer', () => {
  it('has nothing to draw or pick for an empty model', () => {
    const w = new World();
    expect(w.renderer.faceMeshes).toHaveLength(0);
    expect(w.renderer.bounds()).toBeNull();
  });

  it('triangulates a square into two triangles that cover it, facing the normal', () => {
    const w = new World();
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    const tris = triangles(w);
    expect(tris).toHaveLength(2);
    expect(tris.reduce((s, t) => s + area(t), 0)).toBeCloseTo(1e6, 0);
    for (const t of tris) expect(normalOf(t).dot(w.faces[0]!.normal)).toBeGreaterThan(0.999);
  });

  it('cuts holes out of a face', () => {
    const w = new World();
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.draw(P(300, 300), P(600, 300), P(450, 600), P(300, 300));
    // The host square minus the triangle (area 45000), plus the triangle face itself.
    const total = triangles(w).reduce((s, t) => s + area(t), 0);
    expect(total).toBeCloseTo(1e6, 0);
    expect(triangles(w).some((t) => t.some((v) => Math.abs(v.x - 450) < 1e-3 && Math.abs(v.y - 600) < 1e-3))).toBe(
      true,
    );
  });

  it('keeps triangles facing the normal on a wall and on a tilted face', () => {
    const w = new World('iso');
    w.draw(P(0, 0, 0), P(1000, 0, 0), P(1000, 0, 800), P(0, 0, 800), P(0, 0, 0));
    w.draw(P(0, 2000, 0), P(1000, 2000, 300), P(1000, 3000, 300), P(0, 3000, 0), P(0, 2000, 0));
    expect(w.faces).toHaveLength(2);
    const faceOf = (t: Vector3[]) => w.faces.find((f) => Math.abs(f.normal.dot(t[0]!) - f.d) < 1e-3)!;
    for (const t of triangles(w)) expect(normalOf(t).dot(faceOf(t).normal)).toBeGreaterThan(0.999);
  });

  it('maps every triangle back to its face', () => {
    const w = new World();
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.draw(P(0, 0), P(1000, 1000));
    expect(w.faces).toHaveLength(2);
    const ids = new Set<number>();
    for (let i = 0; i < triangles(w).length; i++) ids.add(w.renderer.faceIdOfTriangle(i)!);
    expect(ids).toEqual(new Set(w.faces.map((f) => f.id)));
  });

  it('skips hidden and soft edges unless asked to show them', () => {
    const w = new World();
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000));
    const lineCount = () =>
      (
        w.renderer.object.children[0]!.children.find((child) => child instanceof LineSegments) as LineSegments
      ).geometry.getAttribute('position').count;
    expect(lineCount()).toBe(4);
    w.history.run('Hide', (e) => {
      e.setEdgeFlags([...e.edges.values()][0]!, false, true);
    });
    expect(lineCount()).toBe(2);
    w.renderer.setShowHidden(true);
    expect(lineCount()).toBe(4);
  });

  it('keeps the selection tint of untouched chunks when an edit elsewhere rebuilds only its own chunk', () => {
    const w = new World();
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    const [a] = w.faces;
    w.selection.set([], [a!.id]);
    (w.model.root as unknown as { nextId: number }).nextId = 20_000; // the next square lands in another chunk
    w.draw(P(2000, 0), P(3000, 0), P(3000, 1000), P(2000, 1000), P(2000, 0));
    expect(w.faces.some((f) => f.id >= 20_000)).toBe(true);
    expect(colorsOf(w, 'front', a!.id)[0]).toBeLessThan(0.7); // still selected
    w.selection.clear();
    expect(colorsOf(w, 'front', a!.id)).toEqual([1, 1, 1, 1]);
  });

  it('tints only the selected face and restores it afterwards', () => {
    const w = new World();
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.draw(P(2000, 0), P(3000, 0), P(3000, 1000), P(2000, 1000), P(2000, 0));
    const colorOfFace = (id: number) => colorsOf(w, 'front', id);
    const [a, b] = w.faces;
    expect(colorOfFace(a!.id)).toEqual([1, 1, 1, 1]);
    w.selection.set([], [a!.id]);
    expect(colorOfFace(a!.id)[0]).toBeLessThan(0.7); // bluish
    expect(colorOfFace(b!.id)).toEqual([1, 1, 1, 1]);
    w.selection.clear();
    expect(colorOfFace(a!.id)).toEqual([1, 1, 1, 1]);
  });

  it('reports the bounds of the model', () => {
    const w = new World();
    w.draw(P(-500, 200, 0), P(1500, 200, 700));
    const b = w.renderer.bounds()!;
    expect(b.min.toArray()).toEqual([-500, 200, 0]);
    expect(b.max.toArray()).toEqual([1500, 200, 700]);
  });

  it('updates only the edge chunk touched by a change set', () => {
    const w = new World();
    const entities = w.model.root;
    const a = entities.addVertex(P(0, 0));
    const b = entities.addVertex(P(100, 0));
    const edge = entities.addEdge(a, b);
    for (let i = 0; i < 5000; i++) entities.addVertex(P(1000 + i, 1000));
    const c = entities.addVertex(P(7000, 0));
    const d = entities.addVertex(P(7100, 0));
    entities.addEdge(c, d);
    w.model.notify(entities.takeChanges());

    const chunks = () =>
      w.renderer.object.children[0]!.children.filter(
        (child) => child instanceof LineSegments && child.userData.kind === 'line',
      ) as LineSegments[];
    expect(chunks()).toHaveLength(2);
    const untouchedGeometry = chunks()[1]!.geometry;
    entities.setEdgeFlags(edge, false, true);
    w.model.notify(entities.takeChanges());
    expect(chunks()).toHaveLength(1);
    expect(chunks()[0]!.geometry).toBe(untouchedGeometry);
  });

  it('maps triangle ids across face chunks and rebuilds only the touched face chunk', () => {
    const w = new World();
    const entities = w.model.root;
    const addTriangle = (x: number) => {
      const a = entities.addVertex(P(x, 0));
      const b = entities.addVertex(P(x + 100, 0));
      const c = entities.addVertex(P(x, 100));
      entities.addEdge(a, b);
      entities.addEdge(b, c);
      entities.addEdge(c, a);
      return entities.addFace([a, b, c], [], new Vector3(0, 0, 1));
    };
    const first = addTriangle(0);
    for (let i = 0; i < 5000; i++) entities.addVertex(P(2000 + i, 2000));
    const second = addTriangle(10000);
    w.model.notify(entities.takeChanges());

    expect(w.renderer.faceIdOfTriangle(0, 0)).toBe(first.id);
    expect(w.renderer.faceIdOfTriangle(0, 2)).toBe(second.id);
    const untouchedGeometry = w.renderer.faceMeshes[2]!.geometry;
    transformVertices(entities, [first.outer[0]!], new Matrix4().makeTranslation(0, 0, 50));
    w.model.notify(entities.takeChanges());
    expect(w.renderer.faceMeshes[2]!.geometry).toBe(untouchedGeometry);
    expect(w.renderer.faceIdOfTriangle(0, 2)).toBe(second.id);
  });
});

describe('display styles', () => {
  const rootDrawn = (w: World) =>
    w.renderer.object.children[0]!.children.filter((o) => o.userData.kind) as unknown as {
      userData: { kind: string };
      material: {
        visible: boolean;
        transparent: boolean;
        opacity: number;
        depthWrite: boolean;
        type: string;
        clippingPlanes: unknown[] | null;
      };
      geometry: import('three').BufferGeometry;
    }[];
  const ofKind = (w: World, kind: string) => rootDrawn(w).filter((o) => o.userData.kind === kind);

  function paintedBox(): World {
    const w = new World('iso');
    w.history.run('Box', (e) => {
      for (const [a, b] of [
        [P(0, 0), P(1000, 0)],
        [P(1000, 0), P(1000, 1000)],
        [P(1000, 1000), P(0, 1000)],
        [P(0, 1000), P(0, 0)],
      ] as const)
        addEdge(e, a, b);
      const base = [...e.faces.values()][0]!;
      pushPull(e, base, base.normal.z > 0 ? 1000 : -1000);
    });
    const red = [...w.model.registry.materials.values()].find((m) => m.name === 'Red')!.id;
    w.history.run('Paint', (e) => {
      for (const f of e.faces.values()) e.setFaceMaterials(f, red, undefined);
    });
    return w;
  }

  it('switches styles without touching the model or the undo history', () => {
    const w = paintedBox();
    const revision = w.model.root.revision;
    const undo = w.history.undoLabel;
    const frontPlain = () =>
      ofKind(w, 'faces').every(
        (o) => ((o.geometry.getAttribute('sides') as BufferAttribute).getX(0) & SIDE_FLAGS.frontPlain) !== 0,
      );
    expect(ofKind(w, 'faces').length).toBeGreaterThan(0);
    expect(frontPlain()).toBe(false); // painted fronts

    w.renderer.setStyle({ ...DEFAULT_STYLE, monochrome: true, edges: false });
    expect(frontPlain()).toBe(true); // painted faces draw like unpainted ones
    expect(ofKind(w, 'line').every((o) => !o.material.visible)).toBe(true);
    expect(w.model.root.revision).toBe(revision);
    expect(w.history.undoLabel).toBe(undo);
    expect(w.history.canRedo).toBe(false);

    w.renderer.setStyle(DEFAULT_STYLE);
    expect(frontPlain()).toBe(false);
    expect(ofKind(w, 'line').every((o) => o.material.visible)).toBe(true);
  });

  it('shades faces joined by soft edges smoothly, so a 24-segment cylinder has no steps', () => {
    const w = new World('iso');
    w.history.run('Cylinder', (e) => {
      const ring = Array.from({ length: 24 }, (_, i) =>
        P(500 * Math.cos((i / 24) * Math.PI * 2), 500 * Math.sin((i / 24) * Math.PI * 2)),
      );
      addPolyline(e, ring, {
        closed: true,
        curve: { kind: 'circle', center: P(0, 0), normal: P(0, 0, 1), radius: 500 },
      });
      const base = [...e.faces.values()][0]!;
      pushPull(e, base, base.normal.z > 0 ? 1000 : -1000);
    });
    const sides = w.faces.filter((f) => Math.abs(f.normal.z) < 1e-6);
    expect(sides).toHaveLength(24);
    // Every drawn vertex at a given point on the side has the same normal, whichever face it belongs to.
    const normalsAt = new Map<string, Vector3[]>();
    for (const mesh of w.renderer.faceMeshes.filter((_, i) => i % 2 === 0)) {
      const pos = mesh.geometry.getAttribute('position') as BufferAttribute;
      const nor = mesh.geometry.getAttribute('normal') as BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const n = new Vector3(nor.getX(i), nor.getY(i), nor.getZ(i));
        if (Math.abs(n.z) > 0.5) continue; // the caps stay flat
        const key = [pos.getX(i), pos.getY(i), pos.getZ(i)].map((v) => Math.round(v)).join(',');
        normalsAt.set(key, [...(normalsAt.get(key) ?? []), n]);
      }
    }
    expect(normalsAt.size).toBe(48);
    for (const [key, normals] of normalsAt) {
      for (const n of normals) expect(n.distanceTo(normals[0]!)).toBeLessThan(1e-6);
      // The smoothed normal points straight out from the axis.
      const [x, y] = key.split(',').map(Number) as [number, number];
      expect(normals[0]!.dot(new Vector3(x, y, 0).normalize())).toBeGreaterThan(0.9999);
    }
    // Hardening one side edge brings back a step there.
    const edge = w.edges.find((e) => e.soft)!;
    w.history.run('Harden', (e) => e.setEdgeFlags(e.edges.get(edge.id)!, false, false));
    const p = edge.start.position;
    const after = new Set<string>();
    for (const mesh of w.renderer.faceMeshes.filter((_, i) => i % 2 === 0)) {
      const pos = mesh.geometry.getAttribute('position') as BufferAttribute;
      const nor = mesh.geometry.getAttribute('normal') as BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        if (Math.abs(nor.getZ(i)) > 0.5) continue;
        if (new Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)).distanceTo(p) < 1e-3)
          after.add([nor.getX(i), nor.getY(i)].map((v) => v.toFixed(4)).join(','));
      }
    }
    expect(after.size).toBe(2);
  });

  it('draws profile edges (one face or a sharp crease) as thick lines', () => {
    const w = new World('iso');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.draw(P(0, 0), P(1000, 1000)); // splits the square: the diagonal has two coplanar faces
    expect(w.renderer.profileEdgeIdsOf(w.model.root)).toHaveLength(0);
    w.renderer.setStyle({ ...DEFAULT_STYLE, profiles: true });
    const diagonal = w.edges.find((e) => e.faces.size === 2)!;
    const ids = w.renderer.profileEdgeIdsOf(w.model.root);
    expect(ids).toHaveLength(4);
    expect(ids).not.toContain(diagonal.id);
    expect(ofKind(w, 'profile').length).toBeGreaterThan(0);
    expect(ofKind(w, 'profile')[0]).toBeInstanceOf(LineSegments2);

    const box = paintedBox();
    box.renderer.setStyle({ ...DEFAULT_STYLE, profiles: true });
    expect(box.renderer.profileEdgeIdsOf(box.model.root)).toHaveLength(12); // every crease of a box is 90°
  });

  it('draws back edges dashed, only where they are behind something', () => {
    const w = paintedBox();
    expect(ofKind(w, 'backEdge').every((o) => !o.material.visible)).toBe(true);
    w.renderer.setStyle({ ...DEFAULT_STYLE, backEdges: true });
    const back = ofKind(w, 'backEdge');
    expect(back.length).toBeGreaterThan(0);
    for (const o of back) {
      expect(o.material.visible).toBe(true);
      expect(o.material.type).toBe('LineDashedMaterial');
      expect((o.material as unknown as { depthFunc: number }).depthFunc).toBe(GreaterDepth);
      expect(o.geometry.getAttribute('lineDistance')).toBeDefined();
    }
  });

  it('hidden line draws faces unshaded in the background colour', () => {
    const w = paintedBox();
    w.renderer.setStyle({ ...DEFAULT_STYLE, hiddenLine: true, sky: false, ground: false });
    const faces = ofKind(w, 'faces');
    expect(faces.length).toBeGreaterThan(0);
    for (const o of faces) {
      expect(o.material.type).toBe('MeshBasicMaterial');
      const uniforms = twoSidedUniforms(o.material as unknown as Material)!;
      expect([uniforms.frontColor.value.getHex(), uniforms.backColor.value.getHex()]).toEqual([0xffffff, 0xffffff]);
      // Materials are ignored: every side takes the (white) set colour.
      expect((o.geometry.getAttribute('sides') as BufferAttribute).getX(0)).toBe(
        SIDE_FLAGS.frontPlain | SIDE_FLAGS.backPlain,
      );
    }
  });

  it('X-ray makes faces translucent, also translucent materials with a section plane active', () => {
    const w = new World('iso');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.history.run('Glass', (e) => {
      const glass = e.addMaterial('Glass', '#88ccff', 0.5);
      e.setFaceMaterials([...e.faces.values()][0]!, glass.id, undefined);
    });
    w.history.run('Section Plane', (e) => void e.addSection([0, 0, 500], [0, 0, 1]));
    w.renderer.setStyle({ ...DEFAULT_STYLE, xray: true });
    const glass = ofKind(w, 'frontT');
    expect(glass).toHaveLength(1);
    expect(glass[0]!.material).toMatchObject({ transparent: true, depthWrite: false });
    expect(glass[0]!.material.opacity).toBeCloseTo(0.45, 6);
    expect(glass[0]!.material.clippingPlanes).toHaveLength(1);
    const faces = ofKind(w, 'faces'); // the square's opaque (unpainted) back
    expect(faces).toHaveLength(1);
    expect(faces[0]!.material).toMatchObject({ transparent: true, depthWrite: false, forceSinglePass: true });
    expect(faces[0]!.material.opacity).toBeCloseTo(0.45, 6);
    // Edges are still drawn and write depth, so they show through the translucent faces.
    expect(ofKind(w, 'line').every((o) => o.material.visible && o.material.clippingPlanes?.length === 1)).toBe(true);
  });
});

describe('sun and shadows', () => {
  it('is off by default: the fixed light shines, nothing casts', () => {
    const lights = new SunLight();
    expect(lights.shadows).toBe(false);
    expect(lights.fixed.visible).toBe(true);
    expect(lights.sun.visible).toBe(false);
    expect(lights.ground.visible).toBe(false);
  });

  it('fits the shadow camera to the model bounds and shines from the sun', () => {
    const lights = new SunLight();
    const bounds = new Box3(P(0, 0, 0), P(4000, 2000, 3000));
    const sun = { ...DEFAULT_SUN, shadows: true, mode: 'direct' as const, azimuth: 180, elevation: 45 };
    expect(lights.apply(sun, bounds)).toBe(true);
    expect(lights.sun.visible).toBe(true);
    expect(lights.fixed.visible).toBe(false);
    expect(lights.ground.visible).toBe(true);
    // The light sits towards the sun (south and up) from the model's centre and looks at it.
    const centre = bounds.getCenter(new Vector3());
    const towardSun = lights.sun.position.clone().sub(centre).normalize();
    expect(towardSun.dot(sunDirection(sun))).toBeCloseTo(1, 9);
    expect(lights.sun.target.position.distanceTo(centre)).toBeLessThan(1e-6);
    // Every corner of the bounds is inside the shadow camera's box.
    const cam = lights.sun.shadow.camera;
    cam.updateMatrixWorld();
    lights.sun.updateMatrixWorld();
    cam.position.copy(lights.sun.position);
    cam.lookAt(centre);
    cam.updateMatrixWorld();
    for (const x of [0, 4000])
      for (const y of [0, 2000])
        for (const z of [0, 3000]) {
          const p = P(x, y, z).applyMatrix4(cam.matrixWorldInverse);
          expect(p.x).toBeGreaterThanOrEqual(cam.left);
          expect(p.x).toBeLessThanOrEqual(cam.right);
          expect(p.y).toBeGreaterThanOrEqual(cam.bottom);
          expect(p.y).toBeLessThanOrEqual(cam.top);
          expect(-p.z).toBeGreaterThanOrEqual(cam.near);
          expect(-p.z).toBeLessThanOrEqual(cam.far);
        }
    // The shadow catcher lies on the ground under the model.
    expect(lights.ground.position.z).toBeLessThanOrEqual(0);
  });

  it('keeps rendering on demand: an unchanged sun asks for no frame, a change asks for one', () => {
    const lights = new SunLight();
    const bounds = new Box3(P(0, 0, 0), P(1000, 1000, 1000));
    const sun = { ...DEFAULT_SUN, shadows: true };
    expect(lights.apply(sun, bounds)).toBe(true);
    expect(lights.apply({ ...sun }, bounds.clone())).toBe(false); // idle: nothing to draw
    expect(lights.apply({ ...sun, minutes: sun.minutes + 30 }, bounds)).toBe(true);
    expect(lights.apply({ ...sun, minutes: sun.minutes + 30 }, new Box3(P(0, 0, 0), P(2000, 1000, 1000)))).toBe(true); // the model grew
    // With shadows off, a model change does not matter to the lights.
    const off = new SunLight();
    expect(off.apply(DEFAULT_SUN, bounds)).toBe(false);
  });

  it('a sun below the horizon casts nothing', () => {
    const lights = new SunLight();
    lights.apply({ ...DEFAULT_SUN, shadows: true, mode: 'direct', azimuth: 0, elevation: -10 }, null);
    expect(lights.sun.visible).toBe(false);
    expect(lights.ground.visible).toBe(false);
  });

  it('drawn faces cast and receive shadows (used once the shadow map is on)', () => {
    const w = new World();
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    const faces = w.renderer.object.children[0]!.children.filter((o) => o instanceof Mesh) as Mesh[];
    expect(faces.length).toBeGreaterThan(0);
    for (const m of faces) expect([m.castShadow, m.receiveShadow]).toEqual([true, true]);
  });
});

describe('selection and hover repaint', () => {
  type Chunks = {
    faceChunks: Map<number, { colors: { front: BufferAttribute; back: BufferAttribute } }>;
    edgeChunks: Map<number, { geometry: { getAttribute(name: string): BufferAttribute } }>;
  };
  const chunksOf = (geometry: unknown) => geometry as Chunks;
  const colours = (geometry: unknown) => {
    const { faceChunks, edgeChunks } = chunksOf(geometry);
    return {
      faces: [...faceChunks]
        .sort(([a], [b]) => a - b)
        .map(([id, c]) => [id, [...c.colors.front.array], [...c.colors.back.array]]),
      edges: [...edgeChunks]
        .sort(([a], [b]) => a - b)
        .map(([id, c]) => [id, [...c.geometry.getAttribute('edgeColor').array]]),
    };
  };
  const root = (w: World) => (w.renderer as unknown as { rootGeometry: ContainerGeometry }).rootGeometry;
  /** The colours a full rebuild and paint gives for the current selection and hover. */
  const fresh = (w: World) => {
    const geometry = new ContainerGeometry(w.model.root, buildMaterialSet(false), (e) => e.visible);
    geometry.paint(w.selection, w.hover);
    return colours(geometry);
  };

  it('repainting only what changed gives the colours of a full repaint, through hover, selection, erase and target styles, edits and undo', () => {
    const rng = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const random = rng(7);
    const w = new World();
    for (let i = 0; i < 12; i++)
      w.draw(P(i * 2000, 0), P(i * 2000 + 1000, 0), P(i * 2000 + 1000, 1000), P(i * 2000, 1000), P(i * 2000, 0));
    const red = [...w.model.registry.materials.values()][0]!.id;
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(w.faces[3]!.id)!, red, red));
    (w.model.root as unknown as { nextId: number }).nextId = 20_000; // later shapes land in another chunk
    const pick = <T>(xs: T[], n: number) => xs.filter(() => random() < n / Math.max(1, xs.length));
    for (let step = 0; step < 80; step++) {
      const faces = w.faces.map((f) => f.id);
      const edges = [...w.model.root.edges.keys()];
      const r = random();
      if (r < 0.3) w.hover.set(pick(edges, 1), pick(faces, 1));
      else if (r < 0.45) {
        w.hover.style = (['select', 'erase', 'target'] as const)[step % 3]!;
        w.hover.set(pick(edges, 2), pick(faces, 1));
      } else if (r < 0.65) w.selection.set(pick(edges, 3), pick(faces, 3));
      else if (r < 0.75)
        w.selection.set(edges, faces); // select all: a full repaint
      else if (r < 0.85) {
        const x = 40_000 + step * 2000;
        w.draw(P(x, 0), P(x + 1000, 0), P(x + 1000, 1000), P(x, 1000), P(x, 0));
      } else if (r < 0.95) {
        w.history.undo();
        w.selection.prune(w.model.root);
        w.hover.prune(w.model.root);
      } else w.selection.clear();
      expect(colours(root(w))).toEqual(fresh(w));
    }
  });

  it('a hover change marks only the faces it changed for upload', () => {
    const w = new World();
    for (let i = 0; i < 20; i++)
      w.draw(P(i * 2000, 0), P(i * 2000 + 1000, 0), P(i * 2000 + 1000, 1000), P(i * 2000, 1000), P(i * 2000, 0));
    const [a, b] = [w.faces[2]!, w.faces[15]!];
    w.hover.set([], [a.id]);
    const front = [...chunksOf(root(w)).faceChunks.values()][0]!.colors.front;
    front.clearUpdateRanges(); // as a frame upload does
    w.hover.set([], [b.id]);
    // Face a goes back to white and face b turns blue: two ranges of 4 corners, 4 values each.
    expect(front.updateRanges.map((r) => r.count)).toEqual([16, 16]);
  });
});

describe('indexed face corners', () => {
  const circle = (cx: number, r: number, n: number) =>
    Array.from({ length: n + 1 }, (_, i) =>
      P(cx + r * Math.cos((i / n) * Math.PI * 2), r * Math.sin((i / n) * Math.PI * 2)),
    );

  it('draws one vertex per face corner: a quad 4 vertices and 6 indices, a 24-sided cap 24 and 66, with a uint16 index', () => {
    const w = new World();
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.draw(...circle(3000, 500, 24));
    const mesh = w.renderer.faceMeshes[0]!;
    expect((mesh.geometry.getAttribute('position') as BufferAttribute).count).toBe(4 + 24);
    expect(mesh.geometry.index!.count).toBe(6 + 66);
    expect(mesh.geometry.index!.array).toBeInstanceOf(Uint16Array);
    // The drawn mesh holds every face, so it shares the pick geometry's index and buffers.
    const faces = w.renderer.object.children[0]!.children.find((o) => o.userData.kind === 'faces') as Mesh;
    expect(faces.geometry.index).toBe(mesh.geometry.index);
    expect(faces.geometry.getAttribute('position')).toBe(mesh.geometry.getAttribute('position'));
  });

  it('switches to a uint32 index from 65,536 vertices in a chunk', () => {
    // Chunks are id ranges shared with vertices and edges, so reaching this in a test needs a face
    // with tens of thousands of corners, which the kernel builds too slowly; the choice is tested alone.
    expect(indexArrayFor(65_535)).toBe(Uint16Array);
    expect(indexArrayFor(65_536)).toBe(Uint32Array);
  });

  it('maps every triangle, drawn or picked, to the face its corners lie on, through holes, walls and translucent layers', () => {
    const w = new World();
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    const base = w.faces[0]!;
    w.history.run('Push', (e) => pushPull(e, e.faces.get(base.id)!, base.normal.z > 0 ? 1000 : -1000));
    w.draw(P(3000, 0), P(5000, 0), P(5000, 2000), P(3000, 2000), P(3000, 0));
    w.draw(P(3500, 500), P(4500, 500), P(4500, 1500), P(3500, 1500), P(3500, 500)); // a hole and the face inside it
    w.draw(P(6000, 0), P(8000, 0), P(8000, 1000), P(7000, 1000), P(7000, 2000), P(6000, 2000), P(6000, 0)); // concave
    const glass = [...w.model.registry.materials.values()].find((m) => m.name === 'Glass')!.id;
    const [front, back] = [w.faces[1]!, w.faces[2]!];
    w.history.run('Paint', (e) => {
      e.setFaceMaterials(e.faces.get(front.id)!, glass, undefined);
      e.setFaceMaterials(e.faces.get(back.id)!, undefined, glass);
    });
    const pick = w.renderer.faceMeshes[0]!;
    const pos = pick.geometry.getAttribute('position') as BufferAttribute;
    const index = pick.geometry.index!;
    const triangleOf = new Map<string, number>(); // corner indices -> face id
    for (let t = 0; t < index.count / 3; t++) {
      const face = w.model.root.faces.get(w.renderer.faceIdOfTriangle(t)!)!;
      const loops = [...face.outer, ...face.inner.flat()].map((v) => v.position);
      const corners = [0, 1, 2].map((k) => index.getX(t * 3 + k));
      for (const c of corners) {
        const p = new Vector3().fromBufferAttribute(pos, c);
        expect(Math.min(...loops.map((q) => q.distanceTo(p)))).toBeLessThan(1e-3);
      }
      triangleOf.set(corners.join(','), face.id);
    }
    expect(new Set(triangleOf.values()).size).toBe(w.faces.length);
    // Each layer draws whole triangles of the chunk, of the faces it should.
    const layer = (kind: string) => {
      const mesh = w.renderer.object.children[0]!.children.find((o) => o.userData.kind === kind) as Mesh;
      const ids = new Set<number>();
      for (let i = 0; i < mesh.geometry.index!.count; i += 3) {
        const id = triangleOf.get([0, 1, 2].map((k) => mesh.geometry.index!.getX(i + k)).join(','));
        expect(id).toBeDefined();
        ids.add(id!);
      }
      return ids;
    };
    expect(layer('frontT')).toEqual(new Set([front.id]));
    expect(layer('backT')).toEqual(new Set([back.id]));
    expect(layer('faces')).toEqual(new Set(w.faces.map((f) => f.id))); // every face has an opaque side
  });
});

describe('compact vertex formats', () => {
  type Chunk = { geometry: BufferGeometry; render: Mesh[]; colors: { front: BufferAttribute; back: BufferAttribute } };
  const faceChunks = (w: World) => [
    ...(w.renderer as unknown as { rootGeometry: { faceChunks: Map<number, Chunk> } }).rootGeometry.faceChunks.values(),
  ];
  const format = (a: BufferAttribute) => [a.array.constructor.name, a.itemSize, a.normalized];

  it('face colours are uint8 RGBA and normals int16 ×4, both normalized; drawn and pick geometry share them', () => {
    const w = new World();
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.draw(P(2000, 0), P(3000, 0), P(3000, 1000), P(2000, 1000), P(2000, 0));
    const glass = [...w.model.registry.materials.values()].find((m) => m.name === 'Glass')!.id;
    w.history.run('Paint', (e) => e.setFaceMaterials(e.faces.get(w.faces[1]!.id)!, glass, undefined));
    const chunks = faceChunks(w);
    expect(chunks.flatMap((c) => c.render.map((m) => m.userData.kind)).sort()).toEqual(['faces', 'frontT']);
    for (const chunk of chunks) {
      expect(format(chunk.colors.front)).toEqual(['Uint8Array', 4, true]);
      expect(format(chunk.colors.back)).toEqual(['Uint8Array', 4, true]);
      const normal = chunk.geometry.getAttribute('normal') as BufferAttribute;
      expect(format(normal)).toEqual(['Int16Array', 4, true]);
      // A flat face's normal reads back as the face normal, to the 16-bit step.
      for (let i = 0; i < normal.count; i++)
        expect(new Vector3(normal.getX(i), normal.getY(i), normal.getZ(i)).distanceTo(w.faces[0]!.normal)).toBeLessThan(
          1e-4,
        );
      for (const mesh of chunk.render) {
        expect(mesh.geometry.getAttribute('normal')).toBe(normal);
        for (const name of mesh.userData.kind === 'faces' ? ['colorFront', 'colorBack'] : ['color']) {
          expect(format(mesh.geometry.getAttribute(name) as BufferAttribute)).toEqual(['Uint8Array', 4, true]);
        }
      }
    }
  });

  it('edges carry a one-byte palette index per vertex, and each state shows its exact colour', () => {
    const w = new World();
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    const [normal, hidden, selected, hovered] = [...w.model.root.edges.values()];
    w.history.run('Hide', (e) => e.setEdgeFlags(hidden!, false, true));
    // Every edge drawn, hidden ones too (as View → Hidden geometry does).
    const geometry = new ContainerGeometry(w.model.root, buildMaterialSet(false), () => true);
    const chunk = [
      ...(
        geometry as unknown as { edgeChunks: Map<number, { geometry: BufferGeometry; edgeIds: Int32Array }> }
      ).edgeChunks.values(),
    ][0]!;
    const attribute = chunk.geometry.getAttribute('edgeColor') as BufferAttribute;
    expect(format(attribute)).toEqual(['Uint8Array', 1, true]);
    expect(chunk.geometry.getAttribute('color')).toBeUndefined();
    const stateOf = (id: number) => {
      const i = [...chunk.edgeIds].indexOf(id);
      const [a, b] = [attribute.array[i * 2]!, attribute.array[i * 2 + 1]!];
      expect(a).toBe(b); // both ends of a segment
      return (Object.keys(EDGE_COLOR_INDEX) as (keyof typeof EDGE_COLOR_INDEX)[]).find(
        (k) => EDGE_COLOR_INDEX[k] === a,
      );
    };
    w.selection.set([selected!.id], []);
    w.hover.set([hovered!.id], []);
    geometry.paint(w.selection, w.hover);
    expect([normal, hidden, selected, hovered].map((e) => stateOf(e!.id))).toEqual([
      'normal',
      'hidden',
      'selected',
      'hover',
    ]);
    w.hover.style = 'erase';
    geometry.paint(w.selection, w.hover);
    expect(stateOf(hovered!.id)).toBe('erase');
    // The palette is the theme's edge colours, exactly.
    expect(Object.fromEntries(Object.entries(EDGE_PALETTE).map(([k, c]) => [k, c.getHex()]))).toEqual({
      normal: LIGHT.edge,
      hidden: 0x6b7280,
      selected: 0x1a4fc9,
      hover: 0x3570e0, // edges hover blue, as faces do, not amber
      erase: LIGHT.danger,
      none: 0x000000, // never drawn: the shader drops such a line
      loose: LIGHT.loose,
    });
  });
});

describe('suppressed faces and edges (live edit previews)', () => {
  interface Chunks {
    faceChunks: Map<
      number,
      {
        faceIds: Int32Array;
        faceStart: Int32Array;
        sides: BufferAttribute;
        colors: { front: BufferAttribute; back: BufferAttribute };
      }
    >;
    edgeChunks: Map<number, { geometry: BufferGeometry; edgeIds: Int32Array }>;
  }

  /** Every byte a face is drawn with: its corners' flags and both sides' colours. */
  function faceBytes(geometry: ContainerGeometry, id: number): number[] {
    const chunk = [...(geometry as unknown as Chunks).faceChunks.values()].find((c) => c.faceIds.includes(id))!;
    const f = chunk.faceIds.indexOf(id);
    const [start, end] = [chunk.faceStart[f]!, chunk.faceStart[f + 1]!];
    return [
      ...(chunk.sides.array as Uint8Array).slice(start, end),
      ...(chunk.colors.front.array as Uint8Array).slice(start * 4, end * 4),
      ...(chunk.colors.back.array as Uint8Array).slice(start * 4, end * 4),
    ];
  }
  const flagsOf = (geometry: ContainerGeometry, id: number) => faceBytes(geometry, id)[0]!;

  function edgeByte(geometry: ContainerGeometry, id: number): number {
    const chunk = [...(geometry as unknown as Chunks).edgeChunks.values()].find((c) => c.edgeIds.includes(id))!;
    const i = chunk.edgeIds.indexOf(id);
    const colors = (chunk.geometry.getAttribute('edgeColor') as BufferAttribute).array as Uint8Array;
    expect(colors[i * 2]).toBe(colors[i * 2 + 1]);
    return colors[i * 2]!;
  }

  /** A painted box (one translucent face) with a selection, as a container geometry with profiles on. */
  function setup() {
    const w = new World('iso');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.history.run('Push', (e) => void pushPull(e, [...e.faces.values()][0]!, 1000));
    w.history.run('Paint', (e) => {
      const glass = e.addMaterial('Glass', '#88ccff', 0.4);
      const red = e.addMaterial('Red', '#ff0000');
      const [a, b] = [...e.faces.values()];
      e.setFaceMaterials(a!, glass.id, undefined);
      e.setFaceMaterials(b!, red.id, red.id);
    });
    const geometry = new ContainerGeometry(w.model.root, buildMaterialSet(false), () => true, {
      plain: false,
      profiles: true,
    });
    const [glass, red, plain, ...rest] = w.faces;
    const edges = w.edges;
    return { w, geometry, glass: glass!, red: red!, plain: plain!, rest, edges };
  }

  it('rewrites only the bytes of the suppressed faces and edges, and unsuppress restores them exactly', () => {
    const { w, geometry, glass, red, plain, rest, edges } = setup();
    const facesBefore = w.faces.map((f) => faceBytes(geometry, f.id));
    const edgesBefore = edges.map((e) => edgeByte(geometry, e.id));

    geometry.suppress([glass.id, red.id], [edges[0]!.id]);
    expect(flagsOf(geometry, glass.id) & SIDE_FLAGS.hidden).toBe(SIDE_FLAGS.hidden);
    expect(flagsOf(geometry, red.id) & SIDE_FLAGS.hidden).toBe(SIDE_FLAGS.hidden);
    // The translucent meshes have no flags: a suppressed face is drawn with no opacity there.
    const glassBytes = faceBytes(geometry, glass.id);
    const corners = glassBytes.length / 9;
    for (let c = 0; c < corners * 2; c++) expect(glassBytes[corners + c * 4 + 3]).toBe(0);
    expect(edgeByte(geometry, edges[0]!.id)).toBe(EDGE_COLOR_INDEX.none);
    // Nothing else changed.
    for (const f of [plain, ...rest]) expect(faceBytes(geometry, f.id)).toEqual(facesBefore[w.faces.indexOf(f)]);
    for (let i = 1; i < edges.length; i++) expect(edgeByte(geometry, edges[i]!.id)).toBe(edgesBefore[i]);

    geometry.unsuppress();
    expect(w.faces.map((f) => faceBytes(geometry, f.id))).toEqual(facesBefore);
    expect(edges.map((e) => edgeByte(geometry, e.id))).toEqual(edgesBefore);
  });

  it('a new suppression replaces the last one', () => {
    const { geometry, glass, plain, edges } = setup();
    geometry.suppress([glass.id], [edges[0]!.id]);
    geometry.suppress([plain.id], [edges[1]!.id]);
    expect(flagsOf(geometry, glass.id) & SIDE_FLAGS.hidden).toBe(0);
    expect(flagsOf(geometry, plain.id) & SIDE_FLAGS.hidden).toBe(SIDE_FLAGS.hidden);
    expect(edgeByte(geometry, edges[0]!.id)).not.toBe(EDGE_COLOR_INDEX.none);
    expect(edgeByte(geometry, edges[1]!.id)).toBe(EDGE_COLOR_INDEX.none);
  });

  it('stays hidden through a selection repaint and a chunk rebuild', () => {
    const { w, geometry, plain, edges } = setup();
    geometry.suppress([plain.id], [edges[0]!.id]);
    w.selection.set([edges[0]!.id], [plain.id]);
    geometry.paint(w.selection, w.hover);
    expect(flagsOf(geometry, plain.id) & SIDE_FLAGS.hidden).toBe(SIDE_FLAGS.hidden);
    expect(edgeByte(geometry, edges[0]!.id)).toBe(EDGE_COLOR_INDEX.none);
    geometry.rebuild();
    expect(flagsOf(geometry, plain.id) & SIDE_FLAGS.hidden).toBe(SIDE_FLAGS.hidden);
    expect(edgeByte(geometry, edges[0]!.id)).toBe(EDGE_COLOR_INDEX.none);
    // Once drawn again, the face shows its selection.
    geometry.unsuppress();
    expect(edgeByte(geometry, edges[0]!.id)).toBe(EDGE_COLOR_INDEX.selected);
  });

  it('leaves suppressed edges out of the thick profile lines', () => {
    const { geometry, edges } = setup();
    expect(geometry.drawnProfileEdgeIds).toHaveLength(12);
    geometry.suppress([], [edges[0]!.id, edges[1]!.id]);
    expect(geometry.drawnProfileEdgeIds.sort()).toEqual(
      edges
        .slice(2)
        .map((e) => e.id)
        .sort(),
    );
    geometry.suppress([], [edges[2]!.id, edges[3]!.id]); // the same count, other edges
    expect(geometry.drawnProfileEdgeIds).toContain(edges[0]!.id);
    expect(geometry.drawnProfileEdgeIds).not.toContain(edges[2]!.id);
    geometry.unsuppress();
    expect(geometry.drawnProfileEdgeIds).toHaveLength(12);
    expect(geometry.profileEdgeIds).toHaveLength(12);
  });

  it('a suppressed face, its edges and their corners are not picked', () => {
    const w = new World();
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    const face = w.faces[0]!;
    const root = (w.renderer as unknown as { rootGeometry: ContainerGeometry }).rootGeometry;
    const all = { vertices: true, edges: true, faces: true };
    const pickAt = (p: Vector3) => {
      const at = w.px(p);
      return w.picker.pick(at.x, at.y, 6, all).kind;
    };
    expect([pickAt(P(500, 500)), pickAt(P(500, 0)), pickAt(P(0, 0))]).toEqual(['face', 'edge', 'vertex']);
    root.suppress(
      [face.id],
      w.edges.map((e) => e.id),
    );
    expect([pickAt(P(500, 500)), pickAt(P(500, 0)), pickAt(P(0, 0))]).toEqual(['none', 'none', 'none']);
  });

  it('a suppressed face hides nothing behind it', () => {
    const w = new World('iso');
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    w.history.run('Box', (e) => void pushPull(e, [...e.faces.values()][0]!, 1000));
    // The bottom's far corner is behind the box; with the faces in front of it suppressed, it is picked.
    const far = [...w.model.root.vertices.values()].find((v) => v.position.equals(P(0, 1000, 0)))!;
    const at = w.px(far.position);
    const pickFar = () => w.picker.pick(at.x, at.y, 6, { vertices: true, edges: false, faces: false }).vertex;
    expect(pickFar()).toBeUndefined();
    const root = (w.renderer as unknown as { rootGeometry: ContainerGeometry }).rootGeometry;
    root.suppress(
      w.faces.filter((f) => f.normal.z > 0.5 || f.normal.x > 0.5 || f.normal.y < -0.5).map((f) => f.id),
      [],
    );
    expect(pickFar()).toBe(far);
  });
});

describe('picking structures', () => {
  it('are built on first pick or in idle time, not with the display', () => {
    const w = new World();
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    const chunk = () =>
      [
        ...(
          w.renderer as unknown as {
            rootGeometry: { faceChunks: Map<number, { bvh: boolean; geometry: { boundsTree?: unknown } }> };
          }
        ).rootGeometry.faceChunks.values(),
      ][0]!;
    expect(chunk().bvh).toBe(false);
    expect(w.renderer.prepareSome(performance.now() + 1000)).toBe(true);
    expect(chunk().bvh).toBe(true);
    expect(chunk().geometry.boundsTree).toBeDefined();
    // An edit rebuilds the chunk without one; the next pick builds it.
    w.draw(P(2000, 0), P(3000, 0), P(3000, 1000), P(2000, 1000), P(2000, 0));
    expect(chunk().bvh).toBe(false);
    expect(w.renderer.faceMeshes.length).toBeGreaterThan(0);
    expect(chunk().bvh).toBe(true);
  });

  it('are not built at all for a geometry that is never picked (live preview parts)', () => {
    const w = new World();
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    const geometry = new ContainerGeometry(w.model.root, buildMaterialSet(false), () => true, undefined, {
      pickable: false,
    });
    const chunks = (geometry as unknown as { faceChunks: Map<number, { pick: unknown; bvh: boolean }> }).faceChunks;
    const drawn: Mesh[] = [];
    geometry.object.traverse((o) => {
      if ((o as Mesh).isMesh) drawn.push(o as Mesh);
    });
    expect(drawn.length).toBeGreaterThan(0);
    expect(geometry.faceMeshes).toEqual([]);
    expect(geometry.prepareSome(performance.now() + 1000)).toBe(true);
    expect([...chunks.values()].map((c) => [c.pick, c.bvh])).toEqual([[null, false]]);
  });
});

describe('double-sided face shader', () => {
  const material = () =>
    twoSidedFaceMaterial({
      basic: false,
      front: 0xf3f1ec,
      back: 0xa9b6c8,
      opacity: 1,
      plainOpacity: 1,
      transparent: false,
      clippingPlanes: [],
      polygonOffset: { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 },
    });

  it("patches three.js's Lambert and Basic shaders: both sides' colours in, the side chosen per pixel", () => {
    for (const lib of [ShaderLib.lambert, ShaderLib.basic]) {
      const shader = {
        vertexShader: lib.vertexShader,
        fragmentShader: lib.fragmentShader,
        uniforms: {} as Record<string, { value: unknown }>,
      };
      const m = material();
      m.onBeforeCompile(shader as never, undefined as never);
      for (const chunk of ['color_pars_vertex', 'color_vertex'])
        expect(shader.vertexShader).not.toContain(`#include <${chunk}>`);
      for (const chunk of ['color_pars_fragment', 'color_fragment'])
        expect(shader.fragmentShader).not.toContain(`#include <${chunk}>`);
      expect(shader.vertexShader).toContain('attribute vec4 colorFront;');
      expect(shader.vertexShader).toContain('attribute float sides;');
      expect(shader.fragmentShader).toContain('gl_FrontFacing');
      expect(shader.fragmentShader).toContain('discard');
      // A hidden face (live edit previews) is discarded on both sides, before either side is chosen.
      const hidden = shader.fragmentShader.indexOf('mod( floor( flags / 16.0 ), 2.0 ) > 0.5 ) discard');
      expect(hidden).toBeGreaterThan(0);
      expect(hidden).toBeLessThan(shader.fragmentShader.indexOf('gl_FrontFacing'));
      expect(SIDE_FLAGS.hidden).toBe(16);
      // The rest of three's shader (lighting, clipping) is left in place.
      expect(shader.fragmentShader).toContain('#include <clipping_planes_fragment>');
      expect(Object.keys(shader.uniforms).sort()).toEqual(['backColor', 'frontColor', 'plainOpacity']);
      expect(shader.uniforms.frontColor).toBe(twoSidedUniforms(m)!.frontColor);
    }
  });

  /** FNV-1a of a shader's source, to pin it. */
  const fnv = (source: string): string => {
    let h = 0x811c9dc5;
    for (let i = 0; i < source.length; i++) h = Math.imul(h ^ source.charCodeAt(i), 0x01000193) >>> 0;
    return h.toString(16).padStart(8, '0');
  };
  const patched = (basic: boolean, textured: boolean) => {
    const lib = basic ? ShaderLib.basic : ShaderLib.lambert;
    const shader = {
      vertexShader: lib.vertexShader,
      fragmentShader: lib.fragmentShader,
      uniforms: {} as Record<string, { value: unknown }>,
    };
    const m = twoSidedFaceMaterial({
      basic,
      front: 0xf3f1ec,
      back: 0xa9b6c8,
      opacity: 1,
      plainOpacity: 1,
      transparent: false,
      clippingPlanes: [],
      polygonOffset: { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 },
      ...(textured && { textured: { uniforms: new TextureLibrary(1).uniforms, plainSlot: 3 } }),
    });
    m.onBeforeCompile(shader as never, undefined as never);
    return { shader, material: m };
  };

  it('leaves the plain face shader exactly as it was before textures, and gives it no sampler', () => {
    // Hashes of the patched Lambert and Basic sources before textures were added.
    expect(fnv(patched(false, false).shader.vertexShader)).toBe('a6f3d5cb');
    expect(fnv(patched(false, false).shader.fragmentShader)).toBe('b03f154d');
    expect(fnv(patched(true, false).shader.vertexShader)).toBe('cb45dda9');
    expect(fnv(patched(true, false).shader.fragmentShader)).toBe('9ee3c35e');
    const plain = patched(false, false);
    expect(plain.shader.fragmentShader).not.toContain('sampler2DArray textureArray');
    expect(plain.shader.vertexShader).not.toContain('slots');
    expect(Object.keys(plain.shader.uniforms)).not.toContain('textureArray');
    expect(plain.material.customProgramCacheKey()).toBe('boxelino-two-sided-faces');
  });

  it('patches the textured variant too: the library, the slots, a separate program', () => {
    for (const basic of [false, true]) {
      const { shader, material } = patched(basic, true);
      expect(shader.vertexShader).toContain('attribute vec4 slots;');
      expect(shader.vertexShader).toContain('attribute vec3 texCoord;');
      expect(shader.vertexShader).toContain('vTexCoord = texCoord;');
      expect(shader.fragmentShader).toContain('uniform sampler2DArray textureArray;');
      expect(shader.fragmentShader).toContain('texelFetch( slotTable');
      expect(shader.fragmentShader).toContain('uniform float plainSlot;');
      // A side with no material of its own takes the group's slot, one with its own takes its vertex slot.
      expect(shader.fragmentShader).toContain('plain > 0.5 ? plainSlot : ( gl_FrontFacing ? vSlots.x : vSlots.y )');
      // A solid (Push/Pull target, tinted) side keeps its colour.
      expect(shader.fragmentShader).toContain('slot > 0.5 && solid < 0.5');
      expect(Object.keys(shader.uniforms).sort()).toEqual([
        'backColor',
        'frontColor',
        'plainOpacity',
        'plainSlot',
        'slotTable',
        'textureArray',
      ]);
      expect((twoSidedUniforms(material)!.plainSlot as { value: number }).value).toBe(3);
      expect(material.customProgramCacheKey()).toBe('boxelino-two-sided-faces-textured');
    }
  });

  it('patches the translucent sides with their own slot component and program keys', () => {
    for (const back of [false, true]) {
      const shader = {
        vertexShader: ShaderLib.lambert.vertexShader,
        fragmentShader: ShaderLib.lambert.fragmentShader,
        uniforms: {} as Record<string, { value: unknown }>,
      };
      const m = texturedSideMaterial(
        new MeshLambertMaterial({ vertexColors: true }),
        new TextureLibrary(1).uniforms,
        back,
      );
      m.onBeforeCompile(shader as never, undefined as never);
      expect(shader.fragmentShader).toContain(`vSlots.${back ? 'y' : 'x'}`);
      expect(shader.fragmentShader).toContain('#include <color_fragment>');
      expect(m.customProgramCacheKey()).toBe(`boxelino-textured-${back ? 'back' : 'front'}-side`);
    }
  });

  it('fails loudly when three.js no longer has a chunk it replaces', () => {
    const shader = {
      vertexShader: ShaderLib.lambert.vertexShader.replace('#include <color_vertex>', ''),
      fragmentShader: ShaderLib.lambert.fragmentShader,
      uniforms: {},
    };
    expect(() => patchTwoSided(shader, twoSidedUniforms(material())!)).toThrow(/color_vertex/);
  });

  it('is one double-sided pass with its own program key', () => {
    const m = material();
    expect(m.side).toBe(2); // DoubleSide
    expect(m.forceSinglePass).toBe(true);
    expect(m.customProgramCacheKey()).toBe('boxelino-two-sided-faces');
  });
});

describe('edge palette shader', () => {
  it("patches three.js's Basic shader so edge lines take their colour from the palette", () => {
    const shader = { vertexShader: ShaderLib.basic.vertexShader, uniforms: {} as Record<string, { value: unknown }> };
    patchEdgePalette(shader);
    expect(shader.vertexShader).toContain('attribute float edgeColor;');
    expect(shader.vertexShader).toContain('edgePalette[ int( edgeColor * 255.0 + 0.5 ) ]');
    expect(shader.vertexShader).not.toContain('#include <color_vertex>');
    expect(shader.vertexShader).toContain('#include <color_pars_vertex>'); // kept: it declares vColor
    expect((shader.uniforms.edgePalette!.value as unknown[]).length).toBe(Object.keys(EDGE_PALETTE).length);
    expect(() => patchEdgePalette({ vertexShader: 'void main() {}', uniforms: {} })).toThrow(/color_pars_vertex/);
    // `none` lines go beyond the far plane once projected, so they are clipped away.
    const drop = `if ( int( edgeColor * 255.0 + 0.5 ) == ${EDGE_COLOR_INDEX.none} ) gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 );`;
    expect(shader.vertexShader).toContain(drop);
    expect(shader.vertexShader.indexOf(drop)).toBeGreaterThan(shader.vertexShader.indexOf('#include <project_vertex>'));
    const noFog = ShaderLib.basic.vertexShader.replace('#include <fog_vertex>', '');
    expect(() => patchEdgePalette({ vertexShader: noFog, uniforms: {} })).toThrow(/fog_vertex/);
    const line = buildMaterialSet(false).line;
    expect([line.type, (line as { vertexColors?: boolean }).vertexColors, line.customProgramCacheKey()]).toEqual([
      'LineBasicMaterial',
      true,
      'boxelino-edge-palette',
    ]);
  });
});

describe('dashed back edge shader', () => {
  it('drops `none` lines and keeps its own colour', () => {
    const shader = { vertexShader: ShaderLib.dashed.vertexShader };
    patchEdgeDrop(shader);
    expect(shader.vertexShader).toContain('attribute float edgeColor;');
    expect(shader.vertexShader).toContain(`== ${EDGE_COLOR_INDEX.none} ) gl_Position`);
    expect(shader.vertexShader).not.toContain('edgePalette');
    expect(() =>
      patchEdgeDrop({ vertexShader: ShaderLib.dashed.vertexShader.replace('#include <common>', '') }),
    ).toThrow(/common/);
    const back = buildMaterialSet(false).backEdge;
    expect([back.type, back.customProgramCacheKey()]).toEqual(['LineDashedMaterial', 'boxelino-back-edges']);
  });
});

describe('still-frame framebuffer and three.js', () => {
  // `StillFrameTarget` hands three its own multisampled framebuffer the way WebXR does. These are
  // the three.js behaviours it relies on, read from the build the app bundles; a three.js upgrade
  // that changes one of them fails here instead of silently drawing still frames wrong.
  const three = readFileSync(
    fileURLToPath(new URL('../node_modules/three/build/three.module.js', import.meta.url)),
    'utf8',
  );

  it('three still has the hook for externally managed framebuffers', () => {
    expect(three).toContain('this.setRenderTargetFramebuffer = function');
    expect(three).toMatch(/__useDefaultFramebuffer !== undefined/);
  });

  it("three still gives a WebXR-marked target the canvas's output colour space and tone mapping", () => {
    expect(three).toContain('isXRRenderTarget === true ? currentRenderTarget.texture.colorSpace'); // shader programs
    expect(three).toContain('isXRRenderTarget === true ? _currentRenderTarget.texture.colorSpace'); // program selection
    expect(three).toContain('_currentRenderTarget === null || _currentRenderTarget.isXRRenderTarget === true'); // tone mapping
  });
});

describe('still frames where the multisampled framebuffer is unsupported', () => {
  /** Just enough WebGL 2 and renderer for `StillFrameTarget`, with the framebuffer status chosen by the test. */
  function fakeRenderer(status: number) {
    const calls: string[] = [];
    const gl = {
      FRAMEBUFFER: 1,
      RENDERBUFFER: 2,
      READ_FRAMEBUFFER: 3,
      DRAW_FRAMEBUFFER: 4,
      COLOR_ATTACHMENT0: 5,
      DEPTH_ATTACHMENT: 6,
      RGBA8: 7,
      DEPTH_COMPONENT24: 8,
      COLOR_BUFFER_BIT: 9,
      NEAREST: 10,
      MAX_SAMPLES: 11,
      FRAMEBUFFER_COMPLETE: 0x8cd5,
      drawingBufferWidth: 800,
      drawingBufferHeight: 600,
      getParameter: () => 4,
      createRenderbuffer: () => ({}),
      createFramebuffer: () => ({}),
      bindRenderbuffer: () => {},
      bindFramebuffer: () => {},
      renderbufferStorageMultisample: () => void calls.push('storage'),
      framebufferRenderbuffer: () => {},
      checkFramebufferStatus: () => status,
      deleteRenderbuffer: () => void calls.push('delete renderbuffer'),
      deleteFramebuffer: () => void calls.push('delete framebuffer'),
      blitFramebuffer: () => void calls.push('blit'),
    };
    const renderer = {
      outputColorSpace: 'srgb',
      getContext: () => gl,
      setRenderTarget: (t: unknown) => void calls.push(t ? 'target: still' : 'target: canvas'),
      resetState: () => {},
      setRenderTargetFramebuffer: () => void calls.push('hook'),
    };
    return { still: new StillFrameTarget(renderer as unknown as WebGLRenderer), calls };
  }

  it('draws still frames into the multisampled framebuffer where it is complete', () => {
    const { still, calls } = fakeRenderer(0x8cd5);
    expect(still.begin()).toBe(true);
    still.end();
    expect(calls).toEqual(['storage', 'storage', 'hook', 'target: still', 'target: canvas', 'blit']);
  });

  it('falls back to the canvas for good where it is unsupported, warning once, instead of drawing nothing', () => {
    const { still, calls } = fakeRenderer(0x8cdd); // FRAMEBUFFER_UNSUPPORTED, as SwiftShader reports
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(still.begin()).toBe(false);
    expect(still.begin()).toBe(false); // not rebuilt every frame
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatch(/without extra antialiasing.*0x8cdd/);
    expect(calls).toEqual(['storage', 'storage', 'delete renderbuffer', 'delete renderbuffer', 'delete framebuffer']);
    warn.mockRestore();
  });

  it('rebuilds the framebuffer in a restored context, and tries the multisampled one again', () => {
    const complete = fakeRenderer(0x8cd5);
    expect(complete.still.begin()).toBe(true);
    complete.still.end();
    complete.calls.length = 0;
    complete.still.contextRestored();
    expect(complete.still.begin()).toBe(true);
    expect(complete.calls.slice(0, 3)).toEqual(['storage', 'storage', 'hook']); // new buffers, old ones not deleted

    const unsupported = fakeRenderer(0x8cdd);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(unsupported.still.begin()).toBe(false);
    unsupported.calls.length = 0;
    unsupported.still.contextRestored();
    unsupported.still.begin(); // tried again in the new context
    expect(unsupported.calls[0]).toBe('storage');
    warn.mockRestore();
  });
});

describe('a theme switch', () => {
  /** The colour the edge shader gives a palette byte: the uniform of the compiled line material. */
  function paletteUniform(): { getHex(): number }[] {
    const shader = { vertexShader: ShaderLib.basic.vertexShader, uniforms: {} as Record<string, { value: unknown }> };
    patchEdgePalette(shader);
    return shader.uniforms.edgePalette!.value as { getHex(): number }[];
  }

  function edgeObjects(w: World): LineSegments[] {
    const out: LineSegments[] = [];
    w.renderer.object.traverse((o) => {
      if (o instanceof LineSegments && o.userData.kind === 'line') out.push(o);
    });
    return out;
  }

  it('recolours the edges through the palette uniform, rebuilding no edge geometry', () => {
    const w = new World();
    w.draw(P(0, 0), P(1000, 0), P(1000, 1000), P(0, 1000), P(0, 0));
    const hovered = w.edges[0]!;
    w.hover.set([hovered.id], []);
    const lines = edgeObjects(w);
    const geometries = lines.map((l) => l.geometry);
    const positions = geometries.map((g) => g.getAttribute('position'));
    const uniform = paletteUniform(); // held by a material compiled before the switch
    const byteOf = (id: number) => {
      const chunk = [
        ...(
          w.renderer as unknown as { rootGeometry: { edgeChunks: Map<number, EdgeChunkView> } }
        ).rootGeometry.edgeChunks.values(),
      ][0]!;
      return (chunk.geometry.getAttribute('edgeColor') as BufferAttribute).array[[...chunk.edgeIds].indexOf(id) * 2]!;
    };
    try {
      for (const palette of [LIGHT, DARK, LIGHT]) {
        w.renderer.setTheme(palette);
        expect(uniform[byteOf(hovered.id)]!.getHex()).toBe(palette.hover);
        expect(uniform[EDGE_COLOR_INDEX.normal]!.getHex()).toBe(palette.edge);
        expect(uniform[EDGE_COLOR_INDEX.selected]!.getHex()).toBe(palette.selection);
        expect(uniform[EDGE_COLOR_INDEX.erase]!.getHex()).toBe(palette.danger);
        expect(uniform[EDGE_COLOR_INDEX.hidden]!.getHex()).toBe(palette.hidden);
        expect(uniform[EDGE_COLOR_INDEX.loose]!.getHex()).toBe(palette.loose);
        const now = edgeObjects(w);
        expect(now).toHaveLength(lines.length);
        now.forEach((line, i) => {
          expect(line.geometry).toBe(geometries[i]);
          expect(line.geometry.getAttribute('position')).toBe(positions[i]);
        });
      }
    } finally {
      w.renderer.setTheme(LIGHT);
    }
  });

  interface EdgeChunkView {
    geometry: BufferGeometry;
    edgeIds: Int32Array;
  }
});

describe('the background in a theme', () => {
  const tones = (background: Background) => {
    const u = (background.mesh.material as ShaderMaterial).uniforms;
    return [u.uZenith, u.uHorizonSky, u.uHorizonGround, u.uNadir].map((c) => (c!.value as Color).getHex());
  };
  const gradient = (p: typeof LIGHT) => [p.skyZenith, p.skyHorizon, p.groundHorizon, p.groundNadir];

  it('draws the sky and ground of the theme', () => {
    const background = new Background();
    expect(tones(background)).toEqual(gradient(LIGHT));
    background.setTheme(DARK);
    expect(tones(background)).toEqual(gradient(DARK));
  });

  it('keeps the switches across a theme change, with a dark plain background on the dark theme', () => {
    const background = new Background();
    background.setShown(false, false);
    expect(tones(background)).toEqual([0xffffff, 0xffffff, 0xffffff, 0xffffff]);
    background.setTheme(DARK);
    expect(tones(background)).toEqual([0x1d2128, 0x1d2128, 0x1d2128, 0x1d2128]);
    background.setShown(true, false);
    expect(tones(background)).toEqual([DARK.skyZenith, DARK.skyHorizon, DARK.background, DARK.background]);
    background.setTheme(LIGHT);
    expect(tones(background)).toEqual([LIGHT.skyZenith, LIGHT.skyHorizon, 0xffffff, 0xffffff]);
  });

  it("leaves an opened file's style and unsaved state alone (A file opened in the dark theme)", async () => {
    const saved = { ...DEFAULT_STYLE, sky: false, ground: false };
    const view: ViewState = {
      unit: 'm',
      precision: { mm: 0, cm: 1, m: 3 },
      camera: { target: [0, 0, 0], yaw: 0, elevation: 0.3, distance: 5000, mode: 'perspective' },
      style: saved,
    };
    const platform = new MemoryPlatform();
    platform.willOpen(platform.addFile('house.boxe', write(new Model(), view)));
    const w = new World();
    const background = new Background();
    const doc = new Document(platform, w.history, {
      serialize: () => '',
      load: (text) => {
        const { model, view: opened } = read(text);
        w.model.adopt(model);
        const style = opened.style ?? DEFAULT_STYLE;
        w.renderer.setStyle(style);
        background.setShown(style.sky, style.ground);
      },
      reset: () => {},
      askSave: async () => null,
      showError: (message) => {
        throw new Error(message);
      },
      changed: () => {},
    });
    try {
      w.renderer.setTheme(DARK);
      background.setTheme(DARK);
      expect(await doc.open()).toBe(true);
      expect(w.renderer.style).toEqual(saved);
      expect(tones(background)).toEqual(Array(4).fill(DARK.background));
      w.renderer.setTheme(LIGHT);
      w.renderer.setTheme(DARK);
      expect([w.renderer.style, doc.dirty, w.history.canUndo]).toEqual([saved, false, false]);
    } finally {
      w.renderer.setTheme(LIGHT);
    }
  });
});

describe('lines drawn in space', () => {
  beforeAll(() => void vi.stubGlobal('document', fakeDocument()));
  afterAll(() => void vi.unstubAllGlobals());

  const overlayLine = (overlay: Overlay, name: 'band' | 'preview' | 'segmentPreview' | 'protractor') =>
    (overlay as unknown as Record<string, HaloLine>)[name]!;
  const look = (line: HaloLine) => ({
    core: line.materials.core.color.getHex(),
    halo: line.materials.halo.color.getHex(),
  });

  it('draws a previewed line as a core over a wider halo of the opposite lightness, in both themes', () => {
    const overlay = new Overlay({ append: () => {} } as unknown as HTMLElement);
    overlay.setRubberBand(P(0, 0), P(1000, 0));
    overlay.setPreview([P(0, 0), P(1000, 0), P(1000, 1000)], true, 'axisX');
    overlay.setSegments([[P(0, 0), P(0, 1000)]], 'selectionSpace');
    for (const palette of [LIGHT, DARK, LIGHT]) {
      overlay.setTheme(palette);
      for (const [name, role] of [
        ['band', 'ink'],
        ['preview', 'axisX'],
        ['segmentPreview', 'selectionSpace'],
      ] as const) {
        const line = overlayLine(overlay, name);
        expect(line.visible, name).toBe(true);
        expect(look(line), name).toEqual({ core: palette[role], halo: palette.halo });
        const [core, halo] = [luminance(palette[role]), luminance(palette.halo)];
        expect(palette === LIGHT ? halo > core : halo < core, name).toBe(true);
        expect(line.materials.halo.linewidth).toBeGreaterThan(line.materials.core.linewidth);
        expect(line.halo.renderOrder).toBeLessThan(line.core.renderOrder);
        expect(line.halo.geometry).toBe(line.core.geometry);
        expect([line.materials.core.depthTest, line.materials.halo.depthTest]).toEqual([false, false]);
      }
    }
    // Three segments close the previewed triangle, and its dashes have distances to follow.
    const preview = overlayLine(overlay, 'preview');
    expect(preview.core.geometry.getAttribute('instanceStart').count).toBe(3);
    expect(preview.core.geometry.getAttribute('instanceDistanceStart')).toBeDefined();
    overlay.clear();
    expect(['band', 'preview', 'segmentPreview'].map((n) => overlayLine(overlay, n as 'band').visible)).toEqual([
      false,
      false,
      false,
    ]);
  });

  it('draws the protractor in an axis colour when its plane is square to that axis, else in ink', () => {
    const overlay = new Overlay({ append: () => {} } as unknown as HTMLElement);
    overlay.setProtractor(P(0, 0), new Vector3(0, 0, 1));
    expect(look(overlayLine(overlay, 'protractor')).core).toBe(LIGHT.axisZ);
    overlay.setTheme(DARK);
    expect(look(overlayLine(overlay, 'protractor')).core).toBe(DARK.axisZ);
    overlay.setProtractor(P(0, 0), new Vector3(1, 1, 0).normalize());
    expect(look(overlayLine(overlay, 'protractor')).core).toBe(DARK.ink);
  });

  /** The lines the renderer draws beside the model: selection boxes, then guides and dimensions. */
  function haloLines(w: World): HaloLine[] {
    const out: HaloLine[] = [];
    w.renderer.object.traverse((o) => {
      if (o instanceof HaloLine) out.push(o);
    });
    return out;
  }

  it('draws selection boxes in the selection blue of space, guides as guides and dimensions in ink', () => {
    const w = new World();
    const group = w.model.root.addGroup(new Matrix4());
    addEdge(group.entities, P(0, 0), P(1000, 1000));
    w.model.notify(w.model.root.takeChanges());
    w.history.run('Guide', (e) => void e.addGuideLine(P(0, 2000), new Vector3(1, 0, 0)));
    w.history.run('Dimension', (e) => void addDimensionBetween(e));
    w.selection.set([], [], [group.id]);
    try {
      for (const palette of [LIGHT, DARK]) {
        w.renderer.setTheme(palette);
        const lines = haloLines(w);
        const box = lines.filter((l) => l.userData.selectionBox);
        expect(box).toHaveLength(1);
        expect(look(box[0]!)).toEqual({ core: palette.selectionSpace, halo: palette.halo });
        expect(
          lines
            .filter((l) => !l.userData.selectionBox)
            .map((l) => look(l).core)
            .sort(),
        ).toEqual([palette.guide, palette.ink].sort());
        for (const line of lines) expect(line.materials.halo.color.getHex()).toBe(palette.halo);
      }
    } finally {
      w.renderer.setTheme(LIGHT);
    }
  });

  function addDimensionBetween(e: Entities): void {
    addEdge(e, P(3000, 0), P(4000, 0));
    const [a, b] = [...e.vertices.values()];
    e.addDimension({ kind: 'vertex', id: a!.id }, { kind: 'vertex', id: b!.id }, [0, 500, 0]);
  }

  it("colours section plane borders by what they are, and the cut lines as the theme's edges", () => {
    const w = new World('iso');
    w.history.run('Box', (e) => {
      addEdge(e, P(0, 0), P(1000, 0));
      addEdge(e, P(1000, 0), P(1000, 1000));
      addEdge(e, P(1000, 1000), P(0, 1000));
      addEdge(e, P(0, 1000), P(0, 0));
      pushPull(e, [...e.faces.values()][0]!, 1000);
    });
    let id = 0;
    w.history.run('Section Plane', (e) => {
      id = e.addSection([0, 0, 500], [0, 0, 1]).id;
    });
    const border = () => {
      let color = -1;
      w.renderer.object.traverse((o) => {
        if (o.userData.sectionLook)
          color = ((o.children.at(-1) as LineSegments).material as LineBasicMaterial).color.getHex();
      });
      return color;
    };
    const cut = () => (w.renderer as unknown as { cutMaterial: { color: Color } }).cutMaterial.color.getHex();
    try {
      for (const palette of [LIGHT, DARK]) {
        w.renderer.setTheme(palette);
        w.selection.clear();
        expect([border(), cut()]).toEqual([palette.sectionPlane, palette.edge]);
        w.selection.set([], [], [], [], [id]);
        expect(border()).toBe(palette.selectionSpace);
      }
      w.renderer.setStyle({ ...DEFAULT_STYLE, hiddenLine: true });
      expect(cut()).toBe(DARK.hiddenLineEdge);
    } finally {
      w.renderer.setTheme(LIGHT);
    }
  });
});
