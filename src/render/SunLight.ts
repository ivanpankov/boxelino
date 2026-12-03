import {
  AmbientLight,
  Box3,
  DirectionalLight,
  Group,
  Mesh,
  Object3D,
  PlaneGeometry,
  ShadowMaterial,
  Vector3,
} from 'three';
import { UNTINTED } from './theme';
import { DEFAULT_SUN, type Sun, cloneSun, sameSun, sunDirection } from './sun';

const AMBIENT = 1.6;
const AMBIENT_WITH_SUN = 1.0;
const FIXED = 1.8;
const SUN = 2.4;
const SHADOW_MAP = 2048;
/** Where shadows fall when the model is empty: a 10 m box on the ground. */
const DEFAULT_BOUNDS = new Box3(new Vector3(-5000, -5000, 0), new Vector3(5000, 5000, 3000));

/**
 * The lights. With shadows off: a fixed ambient and directional light, as before.
 * With shadows on: the directional light comes from the sun and casts a shadow map fitted to the
 * model's bounds, and a ground plane that only shows shadows catches them. Nothing here
 * animates: the caller renders one frame when `apply` reports a change.
 */
export class SunLight {
  readonly object = new Group();
  readonly ambient = new AmbientLight(UNTINTED, AMBIENT);
  /** The light used while shadows are off. */
  readonly fixed = new DirectionalLight(UNTINTED, FIXED);
  readonly sun = new DirectionalLight(UNTINTED, SUN);
  /** Catches shadows on the ground; invisible itself. */
  readonly ground: Mesh;
  private current: Sun = cloneSun(DEFAULT_SUN);
  private bounds: Box3 | null = null;
  private readonly target = new Object3D();

  constructor() {
    this.fixed.position.set(-3, -5, 8);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.02;
    this.sun.target = this.target;
    this.ground = new Mesh(new PlaneGeometry(1, 1), new ShadowMaterial({ opacity: 0.28 }));
    this.ground.receiveShadow = true;
    this.ground.renderOrder = -1;
    this.object.add(this.ambient, this.fixed, this.sun, this.target, this.ground);
    this.update();
  }

  /** Whether shadows are being cast now. */
  get shadows(): boolean {
    return this.current.shadows;
  }

  /**
   * Follows a sun setting and the model's bounds (world space, null when empty). Returns true
   * when what is drawn changes, so the caller can render one frame; false when nothing did.
   */
  apply(sun: Readonly<Sun>, bounds: Box3 | null): boolean {
    const boundsSame =
      (this.bounds === null && bounds === null) || (!!this.bounds && !!bounds && this.bounds.equals(bounds));
    // While shadows are off, the bounds do not matter.
    if (sameSun(sun, this.current) && (boundsSame || !sun.shadows)) return false;
    this.current = cloneSun(sun);
    this.bounds = bounds?.clone() ?? null;
    this.update();
    return true;
  }

  private update(): void {
    const on = this.current.shadows;
    const direction = sunDirection(this.current);
    const up = direction.z > 0.01;
    this.fixed.visible = !on;
    this.sun.visible = on && up;
    this.ground.visible = on && up;
    this.ambient.intensity = on && up ? AMBIENT_WITH_SUN : AMBIENT;
    if (!on) return;

    // Fit the shadow camera to a sphere around the model, so every part of it casts and receives.
    const box = this.bounds && !this.bounds.isEmpty() ? this.bounds : DEFAULT_BOUNDS;
    const center = box.getCenter(new Vector3());
    const radius = Math.max(box.getSize(new Vector3()).length() / 2, 500);
    this.target.position.copy(center);
    this.target.updateMatrixWorld();
    this.sun.position.copy(center).addScaledVector(direction, radius * 2);
    const cam = this.sun.shadow.camera;
    cam.left = -radius * 1.05;
    cam.right = radius * 1.05;
    cam.top = radius * 1.05;
    cam.bottom = -radius * 1.05;
    cam.near = radius * 0.5;
    cam.far = radius * 3.5;
    cam.updateProjectionMatrix();
    this.sun.updateMatrixWorld();
    // The ground catcher lies just under the model's lowest point, large enough for long shadows.
    const size = radius * 8;
    this.ground.scale.set(size, size, 1);
    this.ground.position.set(center.x, center.y, Math.min(box.min.z, 0) - 0.5);
    this.ground.updateMatrixWorld();
  }
}
