import { Box3, Vector3 } from 'three';
import { EntitySet } from '../src/app/EntitySet';
import { History } from '../src/commands/History';
import { Model } from '../src/core/Model';
import { addPolyline } from '../src/core/ops/addPolyline';
import { CameraController } from '../src/render/CameraController';
import { InferenceEngine } from '../src/render/InferenceEngine';
import { ModelRenderer } from '../src/render/ModelRenderer';
import { Picker } from '../src/render/Picker';
import { read, write } from '../src/io/format';
import { DEFAULT_STYLE } from '../src/render/Style';
import { DEFAULT_SUN } from '../src/render/sun';
import { buildScene, farOrigin } from './scene';

export interface Row {
  faces: number;
  buildMs: number;
  commitMs: number;
  undoMs: number;
  redoMs: number;
  pickMs: number;
  /** Reading the saved file and building its display. */
  openMs: number;
  /** `openMs` phase by phase (ms): the read's phases (`read` in `src/io/format.ts`), then `display`. */
  openPhases: { name: string; ms: number }[];
  /** After opening: building the spatial index and the picking BVHs, which the app does in idle time. */
  prepareMs: number;
  /** JS heap with the scene, its display and picking built, in MB. */
  heapMb: number;
  /** Typed-array buffers outside the JS heap (vertex buffers and BVHs), in MB. The GPU holds a copy of most of them. */
  buffersMb: number;
  /** Repainting after the hover highlight moves from one face to another. */
  hoverMs: number;
  /** Writing the whole model as file text, as a save or an autosave does. */
  saveMs: number;
  /** A commit while a section plane is active, so the cut lines are recomputed too. */
  sectionCommitMs: number;
}

/** Median of a few timed repeats, after one untimed warm-up call (read-only operations). */
function time(fn: () => void, repeats = 5): number {
  fn();
  const samples: number[] = [];
  for (let i = 0; i < repeats; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

/** Builds a scene of about `targetFaces` faces and times commits, undos and a
 * few hover picks on it. Each target runs in its own process (`bench/index.mjs`
 * spawns one per size) so a 500k-face run starts from a clean heap rather than piling
 * onto whatever earlier, smaller runs left allocated. */
export function benchAt(targetFaces: number): Row {
  const { row, text } = editsAt(targetFaces);
  // The scene above is no longer referenced: collect it, so opening the saved copy is measured
  // on its own, as when a file is opened at start-up.
  (globalThis as { gc?: () => void }).gc?.();
  // As the app opens a file: a live model with its renderer already exists; the file is read
  // (checked and built apart), moved in, and the display rebuilt.
  const live = new Model();
  const renderer = new ModelRenderer(live, new EntitySet(), new EntitySet(), () => {});
  const openPhases: Row['openPhases'] = [];
  const openStart = performance.now();
  const opened = read(text, undefined, (name, ms) => openPhases.push({ name, ms })).model;
  const displayStart = performance.now();
  live.adopt(opened);
  live.notify(live.root.takeChanges());
  openPhases.push({ name: 'display', ms: performance.now() - displayStart });
  const openMs = performance.now() - openStart;
  const prepareStart = performance.now();
  live.indexSome(Infinity);
  renderer.prepareSome(Infinity);
  const prepareMs = performance.now() - prepareStart;
  return { ...row, openMs, openPhases, prepareMs };
}

/** Everything but opening: build, edits, picking and the heap, plus the scene saved as file text. */
function editsAt(targetFaces: number): { row: Omit<Row, 'openMs' | 'openPhases' | 'prepareMs'>; text: string } {
  const model = new Model();
  const buildStart = performance.now();
  buildScene(model.root, targetFaces);
  const faces = model.root.faces.size;
  const buildMs = performance.now() - buildStart;

  const history = new History(model);
  const camera = new CameraController();
  camera.setViewport(1200, 800);
  camera.zoomExtents(new Box3(new Vector3(-1000, -1000, -1000), new Vector3(20000, 20000, 2000)), false);
  const hover = new EntitySet();
  const renderer = new ModelRenderer(model, new EntitySet(), hover, () => {});
  const picker = new Picker(model, renderer, camera);
  const inference = new InferenceEngine(camera, picker, model);

  const far = farOrigin(targetFaces);
  const commitOnce = (n: number) =>
    history.run('bench commit', (e) => {
      const o = far.clone().add(new Vector3(0, n * 3000, 0));
      addPolyline(
        e,
        [
          o,
          o.clone().add(new Vector3(1000, 0, 0)),
          o.clone().add(new Vector3(1000, 1000, 0)),
          o.clone().add(new Vector3(0, 1000, 0)),
        ],
        { closed: true },
      );
    });

  // One warm-up commit and undo, then the median of 5 timed pairs. Undo is per-entity diffs, so
  // repeating is cheap and keeps no whole-model copies alive.
  commitOnce(0);
  history.undo();
  const commits: number[] = [];
  const undos: number[] = [];
  const redos: number[] = [];
  for (let i = 1; i <= 5; i++) {
    let start = performance.now();
    commitOnce(i);
    commits.push(performance.now() - start);
    start = performance.now();
    history.undo();
    undos.push(performance.now() - start);
    start = performance.now();
    history.redo();
    redos.push(performance.now() - start);
    history.undo();
  }
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
  const commitMs = median(commits);
  const undoMs = median(undos);
  const redoMs = median(redos);

  const pickMs = time(() => {
    const pick = picker.pick(600, 400, 6, { vertices: true, edges: true, faces: true });
    inference.infer(pick, 600, 400, { start: null }, { radius: 6, lockHeld: false, time: performance.now() });
  }, 10);

  // The hover highlight moving between two faces far apart in the model, as the pointer does.
  const faceIds = [...model.root.faces.keys()];
  const hoverTargets = [faceIds[0]!, faceIds[Math.floor(faceIds.length / 2)]!];
  let hoverIndex = 0;
  const hoverMs = time(() => hover.set([], [hoverTargets[hoverIndex++ % 2]!]), 10);
  hover.clear();

  // Memory with everything built (after a collection when Node exposes one).
  (globalThis as { gc?: () => void }).gc?.();
  const usage = process.memoryUsage();
  const heapMb = usage.heapUsed / 2 ** 20;
  const buffersMb = usage.arrayBuffers / 2 ** 20;

  // A horizontal section through every shape: each commit now also redraws the cut lines.
  history.run('bench section', (e) => void e.addSection([0, 0, 500], [0, 0, 1], 'Bench', true));
  const sectionCommits: number[] = [];
  for (let i = 6; i <= 10; i++) {
    const start = performance.now();
    commitOnce(i);
    sectionCommits.push(performance.now() - start);
    history.undo();
  }
  const sectionCommitMs = median(sectionCommits);
  history.undo();

  // The scene as a saved file, for the open measurement; timed, as a save is.
  const view = {
    unit: 'm' as const,
    precision: { mm: 0, cm: 1, m: 3 },
    camera: {
      target: [0, 0, 0] as [number, number, number],
      yaw: 0,
      elevation: 0.5,
      distance: 10_000,
      mode: 'perspective' as const,
    },
    style: { ...DEFAULT_STYLE },
    sun: { ...DEFAULT_SUN },
  };
  let text = '';
  const saveMs = time(() => void (text = write(model, view)), 3);
  return {
    row: { faces, buildMs, commitMs, undoMs, redoMs, pickMs, heapMb, buffersMb, hoverMs, saveMs, sectionCommitMs },
    text,
  };
}
