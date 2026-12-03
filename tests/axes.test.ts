import { Color, type Line, type LineBasicMaterial, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { axisRoleOf, createAxes, themeAxes } from '../src/render/Axes';
import { DARK, LIGHT } from '../src/render/theme';
import { Grid } from '../src/render/Grid';

describe('axisRoleOf', () => {
  it('gives the red, green and blue of the axis a direction runs along, either way', () => {
    expect(axisRoleOf(new Vector3(1, 0, 0))).toBe('axisX');
    expect(axisRoleOf(new Vector3(0, -1, 0))).toBe('axisY');
    expect(axisRoleOf(new Vector3(0, 0, 3))).toBe('axisZ');
  });

  it('tolerates the rounding of a computed normal', () => {
    expect(axisRoleOf(new Vector3(1e-9, 0, 1))).toBe('axisZ');
  });

  it('gives null for a slanted direction and for a zero vector', () => {
    expect(axisRoleOf(new Vector3(1, 1, 0))).toBeNull();
    expect(axisRoleOf(new Vector3(0.1, 0, 1))).toBeNull();
    expect(axisRoleOf(new Vector3())).toBeNull();
  });
});

describe('the axes and the grid', () => {
  /** Each axis line's colour, positive then negative, for X, Y and Z. */
  const colors = (axes: ReturnType<typeof createAxes>) =>
    (axes.children as Line[]).map((line) => (line.material as LineBasicMaterial).color.getHex());

  it("draw each axis in the theme's axis role, both halves", () => {
    const axes = createAxes();
    const roles = (p: typeof LIGHT) => [p.axisX, p.axisX, p.axisY, p.axisY, p.axisZ, p.axisZ];
    expect(colors(axes)).toEqual(roles(LIGHT));
    themeAxes(axes, DARK);
    expect(colors(axes)).toEqual(roles(DARK));
    expect(colors(createAxes(DARK))).toEqual(roles(DARK));
    themeAxes(axes, LIGHT);
    expect(colors(axes)).toEqual(roles(LIGHT));
  });

  it("draws the grid in the theme's grid colour", () => {
    const grid = new Grid();
    const color = () =>
      (grid.mesh.material as unknown as { uniforms: { uColor: { value: Color } } }).uniforms.uColor.value;
    expect(color().getHex()).toBe(LIGHT.grid);
    grid.setTheme(DARK);
    expect(color().getHex()).toBe(DARK.grid);
  });
});
