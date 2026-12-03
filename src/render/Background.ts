import { BufferAttribute, BufferGeometry, Color, Mesh, ShaderMaterial, Vector3 } from 'three';
import type { CameraController } from './CameraController';
import { LIGHT, type ViewportPalette } from './theme';

/**
 * Sky/ground gradient with the horizon where it really is. Drawn as a full-screen
 * triangle; the view ray of each pixel is rebuilt from the camera basis with a
 * perspective model, so parallel projection still shows a horizon. The style says whether the sky
 * and the ground show; the theme says what colour they and the plain background are.
 */
export class Background {
  readonly mesh: Mesh;
  private readonly material: ShaderMaterial;
  private palette: Readonly<ViewportPalette> = LIGHT;
  private sky = true;
  private ground = true;

  constructor() {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));

    this.material = new ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uForward: { value: new Vector3() },
        uRight: { value: new Vector3() },
        uUp: { value: new Vector3() },
        uTan: { value: 0.3 },
        uAspect: { value: 1 },
        uZenith: { value: new Color() },
        uHorizonSky: { value: new Color() },
        uHorizonGround: { value: new Color() },
        uNadir: { value: new Color() },
      },
      vertexShader: /* glsl */ `
        varying vec2 vNdc;
        void main() {
          vNdc = position.xy;
          gl_Position = vec4(position.xy, 1.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uForward, uRight, uUp;
        uniform float uTan, uAspect;
        uniform vec3 uZenith, uHorizonSky, uHorizonGround, uNadir;
        varying vec2 vNdc;
        void main() {
          vec3 d = normalize(uForward + vNdc.x * uAspect * uTan * uRight + vNdc.y * uTan * uUp);
          vec3 sky = mix(uHorizonSky, uZenith, smoothstep(0.0, 0.8, d.z));
          vec3 ground = mix(uHorizonGround, uNadir, smoothstep(0.0, 0.8, -d.z));
          gl_FragColor = vec4(mix(ground, sky, smoothstep(-0.015, 0.015, d.z)), 1.0);
          #include <colorspace_fragment>
        }
      `,
    });

    this.mesh = new Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -100;
    this.applyColors();
  }

  /** Turns the sky gradient and the ground colour on or off (off: the plain background). A style switch. */
  setShown(sky: boolean, ground: boolean): void {
    this.sky = sky;
    this.ground = ground;
    this.applyColors();
  }

  setTheme(palette: Readonly<ViewportPalette>): void {
    this.palette = palette;
    this.applyColors();
  }

  private applyColors(): void {
    const u = this.material.uniforms;
    const { skyZenith, skyHorizon, groundHorizon, groundNadir, background } = this.palette;
    u.uZenith!.value.setHex(this.sky ? skyZenith : background);
    u.uHorizonSky!.value.setHex(this.sky ? skyHorizon : background);
    u.uHorizonGround!.value.setHex(this.ground ? groundHorizon : background);
    u.uNadir!.value.setHex(this.ground ? groundNadir : background);
  }

  update(camera: CameraController): void {
    const { right, up, forward } = camera.basis();
    const u = this.material.uniforms;
    u.uForward!.value.copy(forward);
    u.uRight!.value.copy(right);
    u.uUp!.value.copy(up);
    u.uTan!.value = Math.tan((camera.fovDeg * Math.PI) / 360);
    u.uAspect!.value = camera.aspect;
  }
}
