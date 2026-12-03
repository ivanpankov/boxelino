import { Box3, BufferAttribute, type BufferGeometry, type Material, type Mesh, type Object3D, Vector3 } from 'three';
import { buildSceneSteps } from '../../bench/scene';
import { Model } from '../core/Model';
import { write } from '../io/format';
import { CameraController } from '../render/CameraController';
import { DEFAULT_STYLE } from '../render/Style';
import { DEFAULT_SUN } from '../render/sun';
import type { BenchmarkHost } from './App';

/**
 * The in-browser benchmark, run with `?bench=100000` (one size per page load gives the cleanest
 * memory figures; `?bench=100000,500000` runs both). What the Node benchmark (`npm run bench`) cannot
 * measure: opening a file up to the first frame the GPU has finished (phase by phase), orbit, pan and
 * zoom frame rates, the GPU time per frame (everything, faces only, edges only), and memory in the
 * browser. It builds the same scene of boxes and cylinders, opens it through the app's own open path,
 * lets the idle-time work after opening finish, drives each gesture twice, and shows a table to copy.
 */

interface FrameStats {
  fps: number;
  medianMs: number;
  p95Ms: number;
  worstMs: number;
  /** Stalls: frames over twice the median (and over 25 ms), and how many came with a drop of the JS heap (a garbage collection). */
  longFrames: number;
  longWithGc: number;
}

interface Result {
  faces: number;
  buildS: number;
  openMs: number;
  firstFrameMs: number;
  /** Opening phase by phase (ms): the read's parse, check and build, the display, shader compilation and the first draw. */
  openPhases: { name: string; ms: number }[];
  prepareMs: number;
  gestures: { name: string; runs: FrameStats[] }[];
  /** Orbit again with one thing changed, when orbit misses its target: what limits the frame rate. */
  diagnostics: { name: string; stats: FrameStats }[];
  /**
   * GPU milliseconds per frame at the opening view, not rounded to the display's refresh, for a
   * still frame (antialiased) and a moving frame (not): everything, faces only, edges only.
   */
  gpuMs: Record<'still' | 'moving', { all: number; faces: number; edges: number }>;
  heapMb: number | null;
  /** From `measureUserAgentSpecificMemory`, which collects garbage first: the page's own memory. */
  pageMb: number | null;
  buffersMb: number;
}

const TARGETS: Record<string, { fps: number; openMs: number; memoryMb: number }> = {
  '100000': { fps: 60, openMs: 1000, memoryMb: 500 },
  '500000': { fps: 30, openMs: 4000, memoryMb: 1500 },
};

const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const heapBytes = (): number | null =>
  (performance as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;

function frameStats(intervals: number[], gcFrames: boolean[], elapsedMs: number): FrameStats {
  const sorted = [...intervals].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  const stall = Math.max(25, 2 * at(0.5));
  const long = intervals.map((ms, i) => [ms > stall, gcFrames[i]] as const).filter(([isLong]) => isLong);
  return {
    fps: (intervals.length / elapsedMs) * 1000,
    medianMs: at(0.5),
    p95Ms: at(0.95),
    worstMs: sorted[sorted.length - 1] ?? 0,
    longFrames: long.length,
    longWithGc: long.filter(([, gc]) => gc).length,
  };
}

/** Calls `step` once per frame for `seconds`, and measures the time between frames and heap drops. */
async function drive(host: BenchmarkHost, seconds: number, step: (frame: number) => void): Promise<FrameStats> {
  const intervals: number[] = [];
  const gcFrames: boolean[] = [];
  let frame = 0;
  step(frame++);
  const start = await nextFrame();
  let last = start;
  let heap = heapBytes();
  for (;;) {
    step(frame++);
    const now = await nextFrame();
    const after = heapBytes();
    intervals.push(now - last);
    gcFrames.push(heap !== null && after !== null && after < heap - 8 * 2 ** 20);
    heap = after;
    last = now;
    if (now - start >= seconds * 1000) break;
  }
  host.viewport.camera.endGesture();
  return frameStats(intervals, gcFrames, last - start);
}

/** The bytes of every vertex and index buffer drawn: about what the GPU holds for the model. */
function bufferBytes(root: Object3D): number {
  const seen = new Set<ArrayBufferLike>();
  let bytes = 0;
  const add = (attribute: unknown) => {
    const array = (attribute as BufferAttribute | null)?.array as ArrayLike<number> & {
      buffer?: ArrayBufferLike;
      byteLength?: number;
    };
    if (!array?.buffer || seen.has(array.buffer)) return;
    seen.add(array.buffer);
    bytes += array.byteLength ?? 0;
  };
  root.traverse((object) => {
    const geometry = (object as { geometry?: BufferGeometry }).geometry;
    if (!geometry) return;
    for (const attribute of Object.values(geometry.attributes))
      add(attribute instanceof BufferAttribute ? attribute : (attribute as { data?: { array: unknown } }).data);
    add(geometry.index);
  });
  return bytes;
}

/** The page's memory after a garbage collection, where the browser allows it (cross-origin isolated pages in Chrome). */
async function pageMemory(): Promise<number | null> {
  const measure = (performance as { measureUserAgentSpecificMemory?: () => Promise<{ bytes: number }> })
    .measureUserAgentSpecificMemory;
  if (!measure || !(globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated) return null;
  try {
    return (await measure.call(performance)).bytes / 2 ** 20;
  } catch {
    return null;
  }
}

/** The scene as file text, with a camera that frames it. Shows progress while it builds. */
async function sceneFile(
  faces: number,
  width: number,
  height: number,
  status: (text: string) => Promise<void>,
): Promise<string> {
  const model = new Model();
  let shown = performance.now();
  for (const done of buildSceneSteps(model.root, faces)) {
    if (performance.now() - shown < 250) continue;
    await status(`Building the ${faces.toLocaleString('en')}-face scene… ${Math.round((done / faces) * 100)}%`);
    shown = performance.now();
  }
  const box = new Box3();
  for (const v of model.root.vertices.values()) box.expandByPoint(v.position);
  const camera = new CameraController();
  camera.setViewport(width, height);
  camera.zoomExtents(box.expandByVector(new Vector3(1, 1, 1)), false);
  return write(model, {
    unit: 'm',
    precision: { mm: 0, cm: 1, m: 3 },
    camera: camera.savedView(),
    style: { ...DEFAULT_STYLE },
    sun: { ...DEFAULT_SUN },
  });
}

/** Frames per GPU time sample, and samples per case (the median is kept). */
const GPU_FRAMES = 10;
const GPU_SAMPLES = 5;

/** The median GPU time per frame over a few samples of the current view (`Viewport.measureFrameMs`). */
function gpuFrameMs(host: BenchmarkHost, moving: boolean): number {
  const samples = Array.from({ length: GPU_SAMPLES }, () => host.viewport.measureFrameMs(GPU_FRAMES, moving)).sort(
    (a, b) => a - b,
  );
  return samples[Math.floor(samples.length / 2)]!;
}

/** Hides or shows every face mesh, leaving the edges (to split the frame time between faces and edges). */
function showFaces(root: Object3D, on: boolean): void {
  root.traverse((object) => {
    const kind = object.userData.kind as string | undefined;
    if (kind === 'faces' || kind === 'frontT' || kind === 'backT') ((object as Mesh).material as Material).visible = on;
  });
}

async function measure(host: BenchmarkHost, faces: number, status: (text: string) => Promise<void>): Promise<Result> {
  const { width, height } = host.viewport.size;
  await status(`Building the ${faces.toLocaleString('en')}-face scene…`);
  const buildStart = performance.now();
  let text: string | null = await sceneFile(faces, width, height, status);
  const buildS = (performance.now() - buildStart) / 1000;

  await status(`Opening ${faces.toLocaleString('en')} faces…`);
  const openPhases: Result['openPhases'] = [];
  const openStart = performance.now();
  host.open(text, (name, ms) => openPhases.push({ name, ms }));
  text = null;
  const openMs = performance.now() - openStart;
  // Compiling here instead of in the first frame splits that frame; the total is the same work.
  const compileMs = host.viewport.compileShaders();
  await nextFrame(); // the viewport draws first in this frame
  host.viewport.finishGpu();
  const firstFrameMs = performance.now() - openStart;
  openPhases.push(
    { name: 'shader compilation', ms: compileMs },
    { name: 'first draw', ms: firstFrameMs - openMs - compileMs },
  );

  // The spatial index and picking BVHs are built in idle time after opening; then let the page settle.
  await status('Waiting for the idle-time work after opening…');
  while (host.preparing()) await wait(50);
  const prepareMs = performance.now() - openStart - firstFrameMs;
  await wait(2000);

  const camera = host.viewport.camera;
  const openingView = camera.savedView();
  const [cx, cy] = [width / 2, height / 2];
  const orbit = (i: number) => camera.orbit(3, i % 240 < 120 ? 0.5 : -0.5, cx, cy, i === 0);
  const pan = (i: number) => camera.pan(i % 120 < 60 ? 4 : -4, 0, cx, cy, i === 0);
  const zoom = (i: number) => camera.zoom(i % 120 < 60 ? 1.01 : 1 / 1.01, cx, cy);
  await drive(host, 0.5, orbit); // warm-up
  const gestures: Result['gestures'] = [];
  for (const [name, step, seconds] of [
    ['Orbit', orbit, 4],
    ['Pan', pan, 3],
    ['Zoom', zoom, 3],
  ] as const) {
    const runs: FrameStats[] = [];
    for (let run = 1; run <= 2; run++) {
      await status(`${name}, run ${run} of 2…`);
      runs.push(await drive(host, seconds, step));
    }
    gestures.push({ name, runs });
  }

  const target = TARGETS[String(Math.round(faces / 100_000) * 100_000)];
  const diagnostics: Result['diagnostics'] = [];
  const orbitFps = Math.max(...gestures[0]!.runs.map((r) => r.fps));
  if (target && orbitFps < target.fps * 0.95) {
    const ratio = host.viewport.pixelRatio;
    await status('Orbit at pixel ratio 1…');
    host.viewport.setPixelRatio(1);
    diagnostics.push({ name: `pixel ratio 1 (instead of ${ratio})`, stats: await drive(host, 3, orbit) });
    host.viewport.setPixelRatio(ratio);
    await status('Orbit without edges…');
    host.showEdges(false);
    diagnostics.push({ name: 'edges hidden', stats: await drive(host, 3, orbit) });
    host.showEdges(true);
    await status('Orbit without faces…');
    showFaces(host.viewport.scene, false);
    diagnostics.push({ name: 'faces hidden (edges only)', stats: await drive(host, 3, orbit) });
    showFaces(host.viewport.scene, true);
    host.viewport.requestRender();
  }

  // GPU time per frame, from the same view every run, so steps can be compared on one machine.
  await status('Measuring GPU time per frame…');
  camera.restoreView(openingView, false);
  const split = (moving: boolean) => {
    const all = gpuFrameMs(host, moving);
    host.showEdges(false);
    const faces = gpuFrameMs(host, moving);
    host.showEdges(true);
    showFaces(host.viewport.scene, false);
    const edges = gpuFrameMs(host, moving);
    showFaces(host.viewport.scene, true);
    return { all, faces, edges };
  };
  const gpuMs = { still: split(false), moving: split(true) };
  host.viewport.requestRender();

  await status('Measuring memory…');
  await wait(3000);
  const heap = heapBytes();
  return {
    faces: host.model.root.faces.size,
    buildS,
    openMs,
    firstFrameMs,
    openPhases,
    prepareMs,
    gestures,
    diagnostics,
    gpuMs,
    heapMb: heap === null ? null : heap / 2 ** 20,
    pageMb: await pageMemory(),
    buffersMb: bufferBytes(host.viewport.scene) / 2 ** 20,
  };
}

function report(results: Result[], gpu: string, size: { width: number; height: number }): string {
  const fps = (s: FrameStats) =>
    `${s.fps.toFixed(0)} fps (median ${s.medianMs.toFixed(1)} ms, p95 ${s.p95Ms.toFixed(1)} ms, worst ${s.worstMs.toFixed(0)} ms` +
    (s.longFrames ? `; ${s.longFrames} stalls over twice the median, ${s.longWithGc} with a heap drop` : '') +
    ')';
  const lines = [
    `Boxelino in-browser benchmark, ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
    `Browser: ${navigator.userAgent}`,
    `GPU: ${gpu}; viewport ${Math.round(size.width)}×${Math.round(size.height)} CSS px at device pixel ratio ${devicePixelRatio}`,
    '',
  ];
  for (const r of results) {
    const target = TARGETS[String(Math.round(r.faces / 100_000) * 100_000)];
    lines.push(
      `${r.faces.toLocaleString('en')} faces (scene built in ${r.buildS.toFixed(1)} s)`,
      `  Open (read, build, display):  ${r.openMs.toFixed(0)} ms`,
      `  Open to first finished frame: ${r.firstFrameMs.toFixed(0)} ms${target ? `   target < ${target.openMs} ms` : ''}`,
      `    phases: ${r.openPhases.map((p) => `${p.name} ${p.ms.toFixed(0)} ms`).join(', ')} (the first draw includes waiting for the next display refresh)`,
      `  Idle-time work after that:    ${r.prepareMs.toFixed(0)} ms (spatial index and picking BVHs)`,
    );
    for (const g of r.gestures) {
      g.runs.forEach((run, i) =>
        lines.push(
          `  ${`${g.name} ${i + 1}:`.padEnd(9)}${fps(run)}${target && g.name === 'Orbit' && i === 0 ? `   target ${target.fps} fps` : ''}`,
        ),
      );
    }
    for (const d of r.diagnostics) lines.push(`  Orbit, ${d.name}: ${fps(d.stats)}`);
    lines.push(
      '  GPU time per frame at the opening view (not rounded to the display):',
      ...(['still', 'moving'] as const).map(
        (kind) =>
          `    ${kind === 'still' ? 'still frame (antialiased): ' : 'moving frame (no antialiasing):'} everything ${r.gpuMs[kind].all.toFixed(1)} ms, faces only ${r.gpuMs[kind].faces.toFixed(1)} ms, edges only ${r.gpuMs[kind].edges.toFixed(1)} ms`,
      ),
    );
    lines.push(
      `  Page memory after a garbage collection: ${r.pageMb === null ? 'not available (needs Chrome and the dev or preview server)' : `${r.pageMb.toFixed(0)} MB`}`,
      `  JS heap (may include garbage): ${r.heapMb === null ? 'not reported' : `${r.heapMb.toFixed(0)} MB`}; vertex and index buffers drawn: ${r.buffersMb.toFixed(0)} MB${target ? `   memory target < ${target.memoryMb} MB` : ''}`,
      '',
    );
  }
  lines.push(
    "Now note, from Chrome's Task Manager (Shift+Esc), the Memory footprint of this tab and of the GPU Process.",
  );
  return lines.join('\n');
}

export async function runBenchmark(host: BenchmarkHost, sizes: string): Promise<void> {
  const panel = document.createElement('section');
  panel.className = 'benchmark-panel';
  panel.style.cssText =
    'position:fixed;top:12px;right:12px;z-index:1000;max-width:min(760px,calc(100vw - 24px));padding:12px 14px;background:#fff;color:#111;border:1px solid #999;border-radius:6px;box-shadow:0 4px 18px rgba(0,0,0,.25);font:12px/1.45 ui-monospace,monospace;white-space:pre-wrap';
  document.body.append(panel);
  const status = async (text: string) => {
    panel.textContent = `Benchmark running: keep this tab in front and do not touch the view.\n${text}`;
    await nextFrame();
    await nextFrame();
  };

  const counts = (sizes || '100000')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  const results: Result[] = [];
  try {
    for (const faces of counts) results.push(await measure(host, faces, status));
  } catch (error) {
    panel.textContent = `The benchmark failed: ${error instanceof Error ? error.message : String(error)}`;
    throw error;
  }

  const text = report(results, host.viewport.gpuName(), host.viewport.size);
  console.log(text);
  panel.textContent = '';
  const heading = document.createElement('strong');
  heading.textContent = 'Benchmark done. Copy the text below.';
  const out = document.createElement('textarea');
  out.readOnly = true;
  out.value = text;
  out.rows = Math.min(36, text.split('\n').length + 1);
  out.style.cssText = 'display:block;width:min(730px,calc(100vw - 52px));margin-top:8px;font:inherit;white-space:pre';
  panel.append(heading, out);
  out.select();
}
