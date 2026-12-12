import { type CanvasTexture, type PerspectiveCamera, type Points, type PointsMaterial, Vector3 } from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CameraController } from '../src/render/CameraController';
import type { InferenceResult, InferenceRole } from '../src/render/InferenceEngine';
import {
  BAR_MIN_PX,
  type DrawnShape,
  type Figure,
  MARKER_BOX,
  type MarkerLayer,
  barAngle,
  markerDrawing,
} from '../src/render/markers';
import { Overlay } from '../src/render/Overlay';
import { DARK, LIGHT, PALETTES } from '../src/render/theme';
import { type FakeCanvas, fakeDocument } from './fakeDom';

const SHAPES: DrawnShape[] = [
  'square',
  'triangle',
  'circle',
  'ringDot',
  'x',
  'hourglass',
  'diamondOutline',
  'plus',
  'bar',
  'grip',
  'dot',
];

/** How far a layer reaches from the centre, along x or y. */
function reach(layer: MarkerLayer): number {
  const figure: Figure = layer.figure;
  const coordinates =
    figure.type === 'circle'
      ? [figure.radius]
      : (figure.type === 'polygon' ? figure.points : figure.lines.flat()).flatMap((p) => p.map(Math.abs));
  return Math.max(...coordinates) + layer.strokeWidth / 2;
}

describe.each(Object.values(PALETTES))('marker drawings in the $name theme', (palette) => {
  const draw = (shape: DrawnShape) => markerDrawing(shape, palette.snapPoint, palette.outline, palette.halo);

  it('paint every shape as the halo, then a dark outline, then the role colour, each narrower', () => {
    for (const shape of SHAPES) {
      const layers = draw(shape);
      const pieces = layers.length / 3;
      expect(layers.map((l) => `${l.part} ${l.color}`)).toEqual([
        ...Array(pieces).fill(`halo ${palette.halo}`),
        ...Array(pieces).fill(`outline ${palette.outline}`),
        ...Array(pieces).fill(`color ${palette.snapPoint}`),
      ]);
      for (let i = 0; i < pieces; i++) {
        const [halo, outline, color] = [layers[i]!, layers[pieces + i]!, layers[2 * pieces + i]!];
        expect([halo.figure, outline.figure], shape).toEqual([color.figure, color.figure]);
        expect(outline.strokeWidth - color.strokeWidth, shape).toBe(3); // 1.5 px each side
        expect(halo.strokeWidth, shape).toBeGreaterThan(outline.strokeWidth);
        expect([halo.fill, outline.fill], shape).toEqual([color.fill, color.fill]);
      }
    }
  });

  it('fit their square, and but for the bar leave the pointers their empty 16 px middle', () => {
    for (const shape of SHAPES) {
      const layers = draw(shape);
      // With a clear margin: a turned texture would repeat anything on its edge into the corners.
      expect(Math.max(...layers.map(reach)), shape).toBeLessThanOrEqual(MARKER_BOX / 2 - 2);
      if (shape !== 'bar')
        expect(Math.max(...layers.filter((l) => l.part !== 'halo').map(reach)), shape).toBeLessThanOrEqual(8);
    }
    expect(Math.max(...draw('grip').map(reach))).toBeLessThanOrEqual(8); // halo and all
  });
});

it('draws each snap shape differently, and the "on a thing" ones hollow', () => {
  const colorLayers = (shape: DrawnShape) =>
    markerDrawing(shape, 1, 2, 3)
      .filter((l) => l.part === 'color')
      .map((l) => JSON.stringify([l.figure, l.fill, l.strokeWidth]));
  expect(new Set(SHAPES.map((s) => colorLayers(s).join())).size).toBe(SHAPES.length);
  for (const shape of ['hourglass', 'diamondOutline'] as const)
    expect(markerDrawing(shape, 1, 2, 3).every((l) => !l.fill)).toBe(true);
  for (const shape of ['square', 'triangle', 'circle'] as const)
    expect(markerDrawing(shape, 1, 2, 3).every((l) => l.fill)).toBe(true);
});

describe('barAngle', () => {
  const at = { x: 100, y: 100 };

  it('turns the bar anticlockwise as seen, though screen y runs down', () => {
    expect(barAngle(at, { x: 150, y: 100 })).toBeCloseTo(0, 9);
    expect(barAngle(at, { x: 100, y: 50 })).toBeCloseTo(Math.PI / 2, 9);
    expect(barAngle(at, { x: 130, y: 70 })).toBeCloseTo(Math.PI / 4, 9);
  });

  it('gives up, for a dot, when a 1 m step along the axis is under 8 px on screen', () => {
    expect(BAR_MIN_PX).toBe(8);
    expect(barAngle(at, { x: 107.9, y: 100 })).toBeNull();
    expect(barAngle(at, { x: 108, y: 100 })).not.toBeNull();
    expect(barAngle(at, at)).toBeNull();
  });
});

describe('the overlay draws markers (Snap marker shapes and colours)', () => {
  beforeAll(() => void vi.stubGlobal('document', fakeDocument()));
  afterAll(() => void vi.unstubAllGlobals());

  const css = (color: number) => `#${color.toString(16).padStart(6, '0')}`;
  const overlay = () => new Overlay({ append: () => {} } as unknown as HTMLElement);
  const snap = (shape: InferenceResult['shape'], role: InferenceRole, barDir?: Vector3): InferenceResult => ({
    point: new Vector3(),
    kind: 'endpoint',
    shape,
    role,
    barDir,
    tooltip: '',
    guides: [],
  });
  const points = (o: Overlay, name: 'marker' | 'anchor' | 'grips' | 'activeGrip') =>
    (o as unknown as Record<string, Points>)[name]!;
  /** The distinct colours painted on the texture points are drawn with, in order. */
  const painted = (p: Points) => {
    const texture = (p.material as PointsMaterial).map as CanvasTexture;
    return [...new Set((texture.image as unknown as FakeCanvas).painted)];
  };

  it('in the role colour of the theme, and again after a theme change', () => {
    const o = overlay();
    o.setMarker(snap('square', 'snapPoint'));
    o.setAnchor({ point: new Vector3(), shape: 'circle', role: 'ink' });
    o.setGrips([new Vector3()], new Vector3());
    const all = () => (['marker', 'anchor', 'grips', 'activeGrip'] as const).map((n) => painted(points(o, n)));
    const want = (p: typeof LIGHT) =>
      [p.snapPoint, p.ink, p.selectionSpace, p.target].map((color) => [
        ...new Set([p.halo, p.outline, color].map(css)),
      ]);
    expect(all()).toEqual(want(LIGHT));
    o.setTheme(DARK);
    expect(all()).toEqual(want(DARK));
    expect(points(o, 'marker').visible).toBe(true);
    // The texture is untinted: the colours are those painted.
    expect((points(o, 'marker').material as PointsMaterial).color.getHex()).toBe(0xffffff);
  });

  it('draws the free marker as a dot in the free colour of each theme (Free placement marker)', () => {
    const o = overlay();
    o.setMarker({ ...snap('dot', 'free'), kind: 'free', tooltip: 'Free' });
    const want = (p: typeof LIGHT) => [...new Set([p.halo, p.outline, p.free].map(css))];
    expect(painted(points(o, 'marker'))).toEqual(want(LIGHT));
    expect(points(o, 'marker').visible).toBe(true);
    o.setTheme(DARK);
    expect(painted(points(o, 'marker'))).toEqual(want(DARK));
  });

  it('turns the bar along its axis on screen, and makes it a dot when the axis points at the viewer', () => {
    const o = overlay();
    const camera = new CameraController();
    camera.setViewport(900, 700);
    camera.setView('top', false);
    const renderer = { getSize: (v: { set(w: number, h: number): unknown }) => (v.set(900, 700), v) };
    const frame = () => {
      camera.camera.updateMatrixWorld();
      const marker = points(o, 'marker');
      (marker.onBeforeRender as (...args: unknown[]) => void)(renderer, null, camera.camera as PerspectiveCamera);
      return marker.material as PointsMaterial;
    };
    const barCanvas = () => (frame().map!.image as unknown as FakeCanvas).painted;

    o.setMarker(snap('bar', 'axisX', new Vector3(1, 0, 0)));
    expect(frame().map!.rotation).toBeCloseTo(0, 6); // red runs to the right from above
    const strokes = barCanvas().length;
    o.setMarker(snap('bar', 'axisY', new Vector3(0, 1, 0)));
    expect(frame().map!.rotation).toBeCloseTo(Math.PI / 2, 6); // green runs up
    o.setMarker(snap('bar', 'axisZ', new Vector3(0, 0, 1)));
    const dot = frame(); // blue points straight at a viewer above
    expect(dot.map!.rotation).toBe(0);
    // The bar is stroked three times; the dot is filled and stroked, then filled in its colour.
    expect([strokes, barCanvas().length]).toEqual([3, 5]);
    expect(barCanvas().at(-1)).toBe(css(LIGHT.axisZ));
  });
});
