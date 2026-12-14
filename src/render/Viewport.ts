import type { CapturedImage } from '../agent/ModelApi';
import { captureSize } from './captureSize';
import {
  type Box3,
  type Material,
  type Mesh,
  PCFSoftShadowMap,
  Plane,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { createAxes, themeAxes } from './Axes';
import { Background } from './Background';
import { CameraController } from './CameraController';
import { FrameQuality } from './frameQuality';
import { Grid } from './Grid';
import { StillFrameTarget } from './StillFrameTarget';
import { SunLight } from './SunLight';
import type { Sun } from './sun';
import { Overlay } from './Overlay';
import type { ViewportPalette } from './theme';

const GROUND = new Plane(new Vector3(0, 0, 1), 0);
/** Ground hits further away than this many view distances are ignored as orbit/pan anchors. */
const MAX_ANCHOR_DISTANCES = 5;

/** Owns the canvas, renderer, scene and camera. Renders on demand, never in a continuous loop. */
export class Viewport {
  readonly scene = new Scene();
  /** Sky and ground grid, drawn before the model so that faces always cover them. */
  private readonly backdrop = new Scene();
  readonly canvas: HTMLCanvasElement;
  readonly camera = new CameraController();
  readonly grid = new Grid();
  readonly overlay: Overlay;
  /** Called once per rendered frame, after the camera has moved. The view cube follows the camera here. */
  onRender: () => void = () => {};
  /** Called when the canvas changes size (CSS px), for lines whose width is in pixels. */
  onResize: (width: number, height: number) => void = () => {};
  /**
   * Called right after each frame is drawn, in the same task, while the canvas still holds it: what
   * copies part of the view (the loupe) reads it here.
   */
  onDrawn: () => void = () => {};

  private readonly themed: ((palette: Readonly<ViewportPalette>) => void)[] = [];

  private readonly renderer: WebGLRenderer;
  private readonly background = new Background();
  private readonly axes = createAxes();
  readonly lights = new SunLight();
  private readonly raycaster = new Raycaster();
  private readonly resizeObserver: ResizeObserver;
  private frame = 0;
  /** Still frames are antialiased through this; moving frames draw straight to the canvas. */
  private readonly still: StillFrameTarget;
  private readonly quality = new FrameQuality(() => this.requestRender());

  constructor(private readonly container: HTMLElement) {
    // No antialiasing on the canvas itself: still frames get it from `StillFrameTarget`.
    this.renderer = new WebGLRenderer({ antialias: false });
    this.renderer.autoClear = false; // the overlay is drawn in a second pass
    this.renderer.localClippingEnabled = true; // section planes clip per material
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.still = new StillFrameTarget(this.renderer);
    this.canvas = this.renderer.domElement;
    this.canvas.classList.add('viewport-canvas');
    // One labelled element for assistive technology. It takes no focus: the shortcuts work from
    // anywhere on the page.
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', '3D view');
    container.appendChild(this.canvas);
    this.overlay = new Overlay(container);

    this.backdrop.add(this.background.mesh, this.grid.mesh);
    this.scene.add(this.axes, this.lights.object);

    this.camera.onChange = () => {
      this.quality.cameraChanged();
      this.requestRender();
    };
    this.camera.pivotResolver = (x, y) => this.groundPoint(x, y);
    // App overrides this once the Picker exists, so a face under the cursor anchors
    // orbit/pan instead of the ground.

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    // A lost WebGL context (a driver reset, or Chromium moving WebGL to another GPU process at
    // start-up, as when it falls back to software) comes back empty. three restores its own state
    // first (its listener was added before this one); then the view is drawn again, or it would stay
    // empty until the next change.
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.still.contextRestored();
      this.requestRender();
    });
  }

  /** Calls `listener` with the palette of each theme set from now on. */
  onTheme(listener: (palette: Readonly<ViewportPalette>) => void): void {
    this.themed.push(listener);
  }

  /** Draws everything in a theme's colours, in one new frame. */
  setTheme(palette: Readonly<ViewportPalette>): void {
    this.background.setTheme(palette);
    this.grid.setTheme(palette);
    themeAxes(this.axes, palette);
    this.overlay.setTheme(palette);
    for (const listener of this.themed) listener(palette);
    this.requestRender();
  }

  requestRender(): void {
    if (this.frame === 0) this.frame = requestAnimationFrame(this.onFrame);
  }

  /** The device pixel ratio the canvas renders at (capped at 2). */
  get pixelRatio(): number {
    return this.renderer.getPixelRatio();
  }

  /** Changes the render resolution (the in-browser benchmark compares 1 with the device's ratio). */
  setPixelRatio(ratio: number): void {
    this.renderer.setPixelRatio(ratio);
    this.resize();
    this.requestRender();
  }

  /** The graphics adapter, as the browser names it (for the in-browser benchmark's report). */
  gpuName(): string {
    const gl = this.renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  }

  /**
   * Waits until the GPU has finished what was drawn so far, by reading back one pixel. For the
   * in-browser benchmark only: it stalls the pipeline, so nothing else calls it.
   */
  finishGpu(): void {
    const gl = this.renderer.getContext();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.quality.dispose();
    this.still.dispose();
    this.resizeObserver.disconnect();
    this.renderer.dispose();
    this.canvas.remove();
  }

  private resize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.camera.setViewport(w, h);
    this.onResize(w, h);
  }

  /**
   * Follows the sun and the model's bounds. Renders one frame only when something
   * changed, so with shadows on and nothing changing no frames are drawn.
   */
  setSun(sun: Readonly<Sun>, bounds: Box3 | null): void {
    const wasOn = this.lights.shadows;
    if (!this.lights.apply(sun, bounds)) return;
    if (wasOn !== this.lights.shadows) {
      this.renderer.shadowMap.enabled = this.lights.shadows;
      // Materials compile with or without shadow code: switching needs a recompile.
      this.scene.traverse((o) => {
        const material = (o as Mesh).material as Material | Material[] | undefined;
        for (const m of Array.isArray(material) ? material : material ? [material] : []) m.needsUpdate = true;
      });
    }
    this.requestRender();
  }

  /** Shows or hides the sky and the ground (style switches). */
  setBackground(sky: boolean, ground: boolean): void {
    this.background.setShown(sky, ground);
    this.requestRender();
  }

  /** The canvas size in CSS px. */
  get size(): { width: number; height: number } {
    return { width: this.container.clientWidth, height: this.container.clientHeight };
  }

  /**
   * Compiles the shader programs the current view needs and returns how long that took (ms). For
   * the in-browser benchmark only, so the first frame after opening splits into compiling and
   * drawing; the app lets the first frame compile them.
   */
  compileShaders(): number {
    const start = performance.now();
    const camera = this.camera.camera;
    // three checks each program's link status as it compiles, so the time includes the driver's work.
    this.renderer.compile(this.backdrop, camera);
    this.renderer.compile(this.scene, camera);
    this.renderer.compile(this.overlay.scene, camera);
    return performance.now() - start;
  }

  /**
   * The average GPU time of one frame in milliseconds: draws the current view `frames` times back
   * to back, without waiting for the display, then waits for the GPU. Unlike a frame rate it is
   * not rounded up to the display's refresh interval, so a saving of a few milliseconds shows. A
   * still frame (antialiased) or a moving frame (not). For the in-browser benchmark only: it stalls
   * the pipeline, so nothing else calls it.
   */
  measureFrameMs(frames: number, moving = false): number {
    this.onRender();
    this.draw(moving); // compiles anything new before the clock starts
    this.finishGpu();
    const start = performance.now();
    for (let i = 0; i < frames; i++) this.draw(moving);
    this.finishGpu();
    return (performance.now() - start) / frames;
  }

  /**
   * A picture of the view as the person sees it, for the assistant: one still frame is drawn and
   * copied, in the same task, onto a 2D canvas at most `maxSize` px on its long side. The pixels can
   * be read without `preserveDrawingBuffer` because nothing clears the drawing buffer between the
   * draw and the copy.
   */
  async capture(maxSize = 1024): Promise<CapturedImage> {
    this.onRender();
    this.draw(false);
    const source = this.renderer.domElement;
    const { width, height } = captureSize(source.width, source.height, maxSize);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser cannot copy the view');
    context.drawImage(source, 0, 0, width, height);
    const url = canvas.toDataURL('image/png');
    return { mediaType: 'image/png', base64: url.slice(url.indexOf(',') + 1), width, height };
  }

  private onFrame = (now: number): void => {
    this.frame = 0;
    const animating = this.camera.tick(now);
    const moving = this.quality.frame(animating);
    this.onRender();
    this.draw(moving);
    if (animating) this.requestRender();
  };

  /**
   * Draws one frame of the current view: backdrop, model, then the overlay on top. A moving frame
   * goes straight to the canvas without antialiasing; a still frame is antialiased.
   */
  private draw(moving = false): void {
    this.background.update(this.camera);
    this.grid.update(this.camera);
    // Where the multisampled framebuffer is unsupported (software WebGL), still frames go to the canvas too.
    const still = !moving && this.still.begin();
    this.renderer.clear();
    this.renderer.render(this.backdrop, this.camera.camera);
    this.renderer.render(this.scene, this.camera.camera);
    this.renderer.clearDepth();
    this.renderer.render(this.overlay.scene, this.camera.camera);
    if (still) this.still.end();
    this.onDrawn();
  }

  /**
   * Where the view ray through a screen position meets the ground plane. The default
   * orbit/pan anchor, and the fallback when no face is under the cursor.
   */
  groundPoint(x: number, y: number): Vector3 | null {
    const { width, height } = this.camera.viewportSize;
    const cam = this.camera.camera;
    cam.updateMatrixWorld();
    this.raycaster.setFromCamera(new Vector2((x / width) * 2 - 1, 1 - (y / height) * 2), cam);
    const hit = this.raycaster.ray.intersectPlane(GROUND, new Vector3());
    if (!hit) return null;
    const depth = hit.clone().sub(this.camera.position()).dot(this.camera.basis().forward);
    if (depth <= 0 || depth > this.camera.state.distance * MAX_ANCHOR_DISTANCES) return null;
    return hit;
  }
}
