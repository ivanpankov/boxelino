import { Color, DoubleSide, Mesh, PlaneGeometry, ShaderMaterial, Vector2 } from 'three';
import type { CameraController } from './CameraController';
import { LIGHT, type ViewportPalette } from './theme';

/**
 * Infinite-looking ground grid on z = 0. Line spacing is a power of ten chosen from
 * the camera distance so cells stay readable; the next finer level fades in and out.
 * Spacing is in millimetres (100 mm lines with 1 m major lines at typical zoom).
 */
export class Grid {
  readonly mesh: Mesh;
  private readonly material: ShaderMaterial;

  constructor() {
    this.material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      // Keep the grid behind anything lying on the ground (faces, edges, axes).
      polygonOffset: true,
      polygonOffsetFactor: 6,
      polygonOffsetUnits: 6,
      side: DoubleSide,
      toneMapped: false,
      uniforms: {
        uSpacing: { value: 1000 },
        uMinorFade: { value: 1 },
        uCenter: { value: new Vector2() },
        uRadius: { value: 10000 },
        uColor: { value: new Color(LIGHT.grid) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vWorld;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xy;
          gl_Position = projectionMatrix * viewMatrix * w;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uSpacing, uMinorFade, uRadius;
        uniform vec2 uCenter;
        uniform vec3 uColor;
        varying vec2 vWorld;

        float lines(vec2 p, float spacing) {
          vec2 q = p / spacing;
          vec2 g = abs(fract(q - 0.5) - 0.5) / max(fwidth(q), vec2(1e-6));
          return 1.0 - min(min(g.x, g.y), 1.0);
        }

        void main() {
          float minor = lines(vWorld, uSpacing) * uMinorFade * 0.35;
          float major = lines(vWorld, uSpacing * 10.0) * 0.6;
          float a = max(minor, major);
          a *= 1.0 - smoothstep(0.5 * uRadius, uRadius, distance(vWorld, uCenter));
          if (a < 0.01) discard;
          gl_FragColor = vec4(uColor, a);
          #include <colorspace_fragment>
        }
      `,
    });
    this.mesh = new Mesh(new PlaneGeometry(4e6, 4e6), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -50;
  }

  setTheme(palette: Readonly<ViewportPalette>): void {
    (this.material.uniforms.uColor!.value as Color).setHex(palette.grid);
  }

  get visible(): boolean {
    return this.mesh.visible;
  }

  set visible(v: boolean) {
    this.mesh.visible = v;
  }

  update(camera: CameraController): void {
    const dist = camera.state.distance;
    const level = Math.log10(Math.max(dist, 1) / 8);
    const u = this.material.uniforms;
    u.uSpacing!.value = Math.pow(10, Math.floor(level));
    u.uMinorFade!.value = 1 - (level - Math.floor(level));
    u.uCenter!.value.set(camera.state.target.x, camera.state.target.y);
    u.uRadius!.value = dist * 20;
  }
}
