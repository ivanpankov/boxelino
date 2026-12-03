import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  LineDashedMaterial,
  type Vector3,
} from 'three';
import { type AxisRole, LIGHT, type ViewportPalette } from './theme';

const LENGTH = 200_000; // 200 m each way
const AXES: readonly { role: AxisRole; dir: readonly [number, number, number] }[] = [
  { role: 'axisX', dir: [1, 0, 0] }, // red
  { role: 'axisY', dir: [0, 1, 0] }, // green
  { role: 'axisZ', dir: [0, 0, 1] }, // blue
];

/** The role of the red, green or blue axis that `direction` runs along (either way), or null when it is none of them. */
export function axisRoleOf(direction: Vector3): AxisRole | null {
  const length = direction.length();
  if (length === 0) return null;
  const along = AXES.find(
    (axis) =>
      Math.abs(direction.x * axis.dir[0] + direction.y * axis.dir[1] + direction.z * axis.dir[2]) / length > 1 - 1e-6,
  );
  return along?.role ?? null;
}

/** Origin axes: solid in the positive direction, dotted in the negative one. */
export function createAxes(palette: Readonly<ViewportPalette> = LIGHT): Group {
  const group = new Group();
  for (const { role, dir } of AXES) {
    const [x, y, z] = dir;
    const make = (sign: 1 | -1, material: LineBasicMaterial): Line => {
      const g = new BufferGeometry();
      g.setAttribute(
        'position',
        new Float32BufferAttribute([0, 0, 0, sign * x * LENGTH, sign * y * LENGTH, sign * z * LENGTH], 3),
      );
      const line = new Line(g, material);
      line.userData.axis = role;
      line.computeLineDistances();
      line.frustumCulled = false;
      return line;
    };
    group.add(make(1, new LineBasicMaterial()));
    group.add(make(-1, new LineDashedMaterial({ dashSize: 150, gapSize: 150 })));
  }
  themeAxes(group, palette);
  return group;
}

/** Colours the axes of `createAxes` in a theme. */
export function themeAxes(axes: Group, palette: Readonly<ViewportPalette>): void {
  for (const line of axes.children as Line[])
    (line.material as LineBasicMaterial).color.setHex(palette[line.userData.axis as AxisRole]);
}
