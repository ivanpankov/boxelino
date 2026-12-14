import { Box3, MathUtils, OrthographicCamera, PerspectiveCamera, Vector3, type Camera } from 'three';

/**
 * Z-up orbit camera driven by intents from InputManager.
 *
 * State is a target point plus yaw (azimuth of the camera around Z), elevation
 * (angle of the camera above the horizon) and distance. Both a perspective and a
 * parallel camera are kept in sync, so switching projection never moves the view.
 * Units are millimetres.
 */

export type ProjectionMode = 'perspective' | 'parallel';
export type ViewPreset = 'iso' | 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right';

export interface CameraState {
  target: Vector3;
  yaw: number;
  elevation: number;
  distance: number;
}

/** Returns a world point under a screen position (CSS px), or null if there is none. */
export type PivotResolver = (x: number, y: number) => Vector3 | null;

export const DEFAULT_FOV = 35;
/** The closest zoom (mm). Not under the 1 mm inside which edges are not picked. */
export const MIN_DISTANCE = 2;
export const MAX_DISTANCE = 2_000_000;
export const MAX_ELEVATION = MathUtils.degToRad(89.99);
/** Radians of orbit per pixel of drag. */
export const ORBIT_SPEED = 0.006;
const ANIMATION_MS = 250;

const Z = new Vector3(0, 0, 1);

export const VIEW_PRESETS: Record<ViewPreset, { yaw: number; elevation: number }> = {
  iso: { yaw: MathUtils.degToRad(-45), elevation: MathUtils.degToRad(35.264) },
  top: { yaw: MathUtils.degToRad(-90), elevation: MAX_ELEVATION },
  bottom: { yaw: MathUtils.degToRad(-90), elevation: -MAX_ELEVATION },
  front: { yaw: MathUtils.degToRad(-90), elevation: 0 },
  back: { yaw: MathUtils.degToRad(90), elevation: 0 },
  right: { yaw: 0, elevation: 0 },
  left: { yaw: MathUtils.degToRad(180), elevation: 0 },
};

/**
 * Yaw and elevation for looking at the target from `dir` (a vector from the target
 * towards the camera). Straight above or below there is no yaw: keep +Y up on screen.
 */
export function viewAnglesFor(dir: Vector3): { yaw: number; elevation: number } {
  const len = dir.length();
  const elevation = MathUtils.clamp(Math.asin(len === 0 ? 0 : dir.z / len), -MAX_ELEVATION, MAX_ELEVATION);
  const level = Math.hypot(dir.x, dir.y);
  return { yaw: level < 1e-9 ? VIEW_PRESETS.top.yaw : Math.atan2(dir.y, dir.x), elevation };
}

/** Fallback region for Zoom Extents when the model is empty: 10 m × 10 m × 3 m. */
const DEFAULT_EXTENTS = new Box3(new Vector3(-5000, -5000, 0), new Vector3(5000, 5000, 3000));

function wrapAngle(a: number): number {
  return a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

interface Animation {
  from: CameraState;
  to: CameraState;
  start: number | null;
  duration: number;
}

export class CameraController {
  readonly perspective = new PerspectiveCamera(DEFAULT_FOV, 1, 1, 1e7);
  readonly orthographic = new OrthographicCamera(-1, 1, 1, -1, -1e5, 1e6);
  readonly state: CameraState = {
    target: new Vector3(0, 0, 500),
    yaw: MathUtils.degToRad(-50),
    elevation: MathUtils.degToRad(25),
    distance: 6000,
  };

  mode: ProjectionMode = 'perspective';
  fovDeg = DEFAULT_FOV;
  pivotResolver: PivotResolver = () => null;
  /** The point on the model under a screen position, which sets the size of a zoom step. */
  zoomResolver: PivotResolver = () => null;
  onChange: () => void = () => {};

  private width = 1;
  private height = 1;
  private anchor: Vector3 | null = null;
  private animation: Animation | null = null;
  private reducedMotion = false;

  constructor() {
    this.perspective.up.copy(Z);
    this.orthographic.up.copy(Z);
    this.update();
  }

  get camera(): Camera {
    return this.mode === 'perspective' ? this.perspective : this.orthographic;
  }

  get animating(): boolean {
    return this.animation !== null;
  }

  get aspect(): number {
    return this.width / this.height;
  }

  /** World units per screen pixel at the view target. */
  worldPerPixel(): number {
    return (2 * this.state.distance * Math.tan(MathUtils.degToRad(this.fovDeg) / 2)) / this.height;
  }

  get viewportSize(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  // ---------------------------------------------------------------- setup

  setViewport(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.changed();
  }

  setProjection(mode: ProjectionMode): void {
    this.mode = mode;
    this.changed();
  }

  setFov(deg: number): void {
    this.fovDeg = MathUtils.clamp(deg, 1, 120);
    this.changed();
  }

  // -------------------------------------------------------------- gestures

  /** Orbits around the point under the gesture's start, or around the view target if there is none. */
  orbit(dx: number, dy: number, startX: number, startY: number, begin: boolean): void {
    if (begin) this.beginGesture(startX, startY);
    const s = this.state;
    const pivot = this.anchor ?? s.target;

    const yawDelta = -dx * ORBIT_SPEED;
    const newElevation = MathUtils.clamp(s.elevation + dy * ORBIT_SPEED, -MAX_ELEVATION, MAX_ELEVATION);
    const elevationDelta = newElevation - s.elevation;

    // Rotate the whole rig (camera and target) rigidly about the pivot, so the pivot
    // keeps its position on screen.
    const rel = s.target.clone().sub(pivot);
    rel.applyAxisAngle(Z, yawDelta);
    s.yaw += yawDelta;
    const right = new Vector3(-Math.sin(s.yaw), Math.cos(s.yaw), 0);
    rel.applyAxisAngle(right, -elevationDelta);
    s.elevation = newElevation;
    s.target.copy(pivot).add(rel);
    this.changed();
  }

  /** Pans so the point grabbed at the gesture start stays under the cursor. */
  pan(dx: number, dy: number, startX: number, startY: number, begin: boolean): void {
    if (begin) this.beginGesture(startX, startY);
    const s = this.state;
    const { right, up, forward } = this.basis();

    let depth = s.distance;
    if (this.mode === 'perspective' && this.anchor) {
      const d = this.anchor.clone().sub(this.position()).dot(forward);
      if (d > 1e-6) depth = d;
    }
    const perPixel = (2 * depth * Math.tan(MathUtils.degToRad(this.fovDeg) / 2)) / this.height;
    s.target.addScaledVector(right, -dx * perPixel).addScaledVector(up, dy * perPixel);
    this.changed();
  }

  /**
   * Zooms towards a screen point. `factor > 1` zooms in. In perspective a step is a share of the
   * distance to the model under that point, so it does not die away short of a surface behind the
   * view target, or carry the camera through one in front of it.
   */
  zoom(factor: number, x: number, y: number): void {
    this.cancelAnimation();
    const s = this.state;
    const depth = this.mode === 'perspective' ? this.zoomDepth(x, y) : null;
    const from = depth ?? s.distance;
    // A surface may already be nearer than the closest zoom: zooming in must not then back away.
    const next =
      factor >= 1 ? Math.max(from / factor, Math.min(from, MIN_DISTANCE)) : Math.min(from / factor, MAX_DISTANCE);
    const moved = from - next;
    if (moved === 0) return;
    if (depth !== null) {
      // Bring the view target to that depth. The camera stays, so the picture does not change.
      s.target.copy(this.position()).addScaledVector(this.basis().forward, depth);
      s.distance = depth;
    }

    const ndcX = (x / this.width) * 2 - 1;
    const ndcY = 1 - (y / this.height) * 2;
    const { right, up } = this.basis();
    const k = Math.tan(MathUtils.degToRad(this.fovDeg) / 2) * moved;
    s.target.addScaledVector(right, ndcX * this.aspect * k).addScaledVector(up, ndcY * k);
    s.distance = next;
    this.changed();
  }

  endGesture(): void {
    this.anchor = null;
  }

  /** How far ahead of the camera the model under a screen position is, or null when there is none. */
  private zoomDepth(x: number, y: number): number | null {
    const point = this.zoomResolver(x, y);
    if (!point) return null;
    const depth = point.clone().sub(this.position()).dot(this.basis().forward);
    return depth > 0 && depth <= MAX_DISTANCE ? depth : null;
  }

  private beginGesture(x: number, y: number): void {
    this.cancelAnimation();
    this.anchor = this.pivotResolver(x, y);
  }

  // ------------------------------------------------------------ view moves

  /** Puts the camera exactly where a saved view had it, at once or (for a scene) in a short animation. */
  restoreView(
    view: { target: [number, number, number]; yaw: number; elevation: number; distance: number; mode: ProjectionMode },
    animate = false,
  ): void {
    this.setProjection(view.mode);
    this.goTo(
      {
        target: new Vector3(...view.target),
        yaw: view.yaw,
        elevation: MathUtils.clamp(view.elevation, -MAX_ELEVATION, MAX_ELEVATION),
        distance: MathUtils.clamp(view.distance, MIN_DISTANCE, MAX_DISTANCE),
      },
      animate,
    );
  }

  /** The current view as plain data, for files and scenes. */
  savedView(): {
    target: [number, number, number];
    yaw: number;
    elevation: number;
    distance: number;
    mode: ProjectionMode;
  } {
    const s = this.animation?.to ?? this.state;
    return {
      target: s.target.toArray() as [number, number, number],
      yaw: s.yaw,
      elevation: s.elevation,
      distance: s.distance,
      mode: this.mode,
    };
  }

  setView(preset: ViewPreset, animate = true): void {
    const { yaw, elevation } = VIEW_PRESETS[preset];
    this.goTo({ target: this.state.target, yaw, elevation, distance: this.state.distance }, animate);
  }

  /** Looks at the target from the given direction (a vector from the target towards the camera). */
  setViewDirection(dir: Vector3, animate = true): void {
    const { yaw, elevation } = viewAnglesFor(dir);
    this.goTo({ target: this.state.target, yaw, elevation, distance: this.state.distance }, animate);
  }

  /** Turns the view by the given angles (radians): positive yaw swings the camera counter-clockwise seen from above. */
  orbitBy(yawDelta: number, elevationDelta: number, animate = true): void {
    const s = this.state;
    this.goTo(
      {
        target: s.target,
        yaw: s.yaw + yawDelta,
        elevation: MathUtils.clamp(s.elevation + elevationDelta, -MAX_ELEVATION, MAX_ELEVATION),
        distance: s.distance,
      },
      animate,
    );
  }

  /** Orbits around the view target (not the point under the cursor), as when dragging the view cube. */
  orbitAroundTarget(dx: number, dy: number): void {
    this.cancelAnimation();
    this.anchor = null;
    this.orbit(dx, dy, 0, 0, false);
  }

  /** Fits the box (or a default region when there is none) in view, keeping the view direction. */
  zoomExtents(box: Box3 | null, animate = true): void {
    const b = box && !box.isEmpty() ? box : DEFAULT_EXTENTS;
    const center = b.getCenter(new Vector3());
    const radius = Math.max(b.getSize(new Vector3()).length() / 2, 1);
    const vHalf = MathUtils.degToRad(this.fovDeg) / 2;
    const hHalf = Math.atan(Math.tan(vHalf) * this.aspect);
    const distance = MathUtils.clamp((radius / Math.sin(Math.min(vHalf, hHalf))) * 1.05, MIN_DISTANCE, MAX_DISTANCE);
    this.goTo({ target: center, yaw: this.state.yaw, elevation: this.state.elevation, distance }, animate);
  }

  /**
   * With reduced motion every view change that would animate arrives at once.
   * The app passes the operating system's setting on; a running animation ends where it was going.
   */
  setReducedMotion(on: boolean): void {
    this.reducedMotion = on;
    if (!on || !this.animation) return;
    const { to } = this.animation;
    this.animation = null;
    this.apply(to);
  }

  private goTo(to: CameraState, animate: boolean): void {
    this.anchor = null;
    const from = this.snapshot();
    const target: CameraState = {
      target: to.target.clone(),
      yaw: from.yaw + wrapAngle(to.yaw - from.yaw), // shortest way round
      elevation: to.elevation,
      distance: to.distance,
    };
    if (!animate || this.reducedMotion) {
      this.animation = null;
      this.apply(target);
      return;
    }
    this.animation = { from, to: target, start: null, duration: ANIMATION_MS };
    this.onChange();
  }

  /** Advances a running animation. Returns true while it still needs more frames. */
  tick(now: number): boolean {
    const a = this.animation;
    if (!a) return false;
    a.start ??= now;
    const t = MathUtils.clamp((now - a.start) / a.duration, 0, 1);
    const e = easeInOutCubic(t);
    this.apply({
      target: a.from.target.clone().lerp(a.to.target, e),
      yaw: MathUtils.lerp(a.from.yaw, a.to.yaw, e),
      elevation: MathUtils.lerp(a.from.elevation, a.to.elevation, e),
      distance: Math.exp(MathUtils.lerp(Math.log(a.from.distance), Math.log(a.to.distance), e)),
    });
    if (t >= 1) this.animation = null;
    return this.animation !== null;
  }

  private cancelAnimation(): void {
    this.animation = null;
  }

  private snapshot(): CameraState {
    const s = this.state;
    return { target: s.target.clone(), yaw: s.yaw, elevation: s.elevation, distance: s.distance };
  }

  private apply(s: CameraState): void {
    this.state.target.copy(s.target);
    this.state.yaw = s.yaw;
    this.state.elevation = s.elevation;
    this.state.distance = s.distance;
    this.changed();
  }

  // ----------------------------------------------------------------- math

  position(out = new Vector3()): Vector3 {
    const s = this.state;
    const ce = Math.cos(s.elevation);
    return out
      .set(ce * Math.cos(s.yaw), ce * Math.sin(s.yaw), Math.sin(s.elevation))
      .multiplyScalar(s.distance)
      .add(s.target);
  }

  basis(): { right: Vector3; up: Vector3; forward: Vector3 } {
    const s = this.state;
    const ce = Math.cos(s.elevation);
    const forward = new Vector3(-ce * Math.cos(s.yaw), -ce * Math.sin(s.yaw), -Math.sin(s.elevation));
    const right = new Vector3(-Math.sin(s.yaw), Math.cos(s.yaw), 0);
    const up = new Vector3().crossVectors(right, forward);
    return { right, up, forward };
  }

  private changed(): void {
    this.update();
    this.onChange();
  }

  /** Pushes the state into both cameras. */
  update(): void {
    const s = this.state;
    const pos = this.position();
    const tanHalf = Math.tan(MathUtils.degToRad(this.fovDeg) / 2);
    const halfH = s.distance * tanHalf;
    const halfW = halfH * this.aspect;

    const p = this.perspective;
    p.position.copy(pos);
    p.lookAt(s.target);
    p.fov = this.fovDeg;
    p.aspect = this.aspect;
    p.near = Math.max(s.distance * 0.01, 0.5);
    p.far = s.distance * 1000 + 1e6;
    p.updateProjectionMatrix();
    p.updateMatrixWorld();

    const o = this.orthographic;
    o.position.copy(pos);
    o.lookAt(s.target);
    o.left = -halfW;
    o.right = halfW;
    o.top = halfH;
    o.bottom = -halfH;
    o.near = -1e5;
    o.far = s.distance + 1e6;
    o.updateProjectionMatrix();
    o.updateMatrixWorld();
  }
}
