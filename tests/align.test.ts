import { Matrix3, Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { alignment, alignTurn, type Turn } from '../src/core/ops/align';

const V = (x: number, y: number, z: number) => new Vector3(x, y, z).normalize();
const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);
const RAD = Math.PI / 180;
/** Up, tipped by `degrees` towards red. */
const tipped = (degrees: number) => V(Math.sin(degrees * RAD), 0, Math.cos(degrees * RAD));

const UP = V(0, 0, 1);
const DOWN = V(0, 0, -1);
const RED = V(1, 0, 0);
const GREEN = V(0, 1, 0);

/** Where `turn` takes the direction `v`. */
const turned = (v: Vector3, turn: Turn | null) => (turn ? v.clone().applyAxisAngle(turn.axis, turn.angle) : v.clone());
const degrees = (turn: Turn | null) => (turn ? turn.angle / RAD : 0);
const same = (a: Vector3, b: Vector3) => expect(a.distanceTo(b)).toBeLessThan(1e-9);

describe('alignTurn', () => {
  it('tilts a top face to a 30° slope (Tilt a box to a slope)', () => {
    const turn = alignTurn(UP, tipped(30), false);
    expect(degrees(turn)).toBeCloseTo(30, 9);
    same(turned(UP, turn), tipped(30));
  });

  it('turns the same whichever way the target normal points, away from a right angle', () => {
    const a = alignTurn(UP, tipped(30), false)!;
    const b = alignTurn(UP, tipped(30).negate(), false)!;
    expect(b.angle).toBeCloseTo(a.angle, 9);
    same(b.axis, a.axis);
  });

  it('does not turn a bottom face over (No needless flip)', () => {
    const turn = alignTurn(DOWN, tipped(30), false);
    expect(degrees(turn)).toBeCloseTo(30, 9);
    same(turned(DOWN, turn), tipped(30).negate());
  });

  it('ends face to face at a right angle (Floor to wall)', () => {
    // The wall's front faces -red, towards the viewer.
    const front = RED.clone().negate();
    const turn = alignTurn(DOWN, front, false);
    expect(degrees(turn)).toBeCloseTo(90, 9);
    same(turned(DOWN, turn), RED);
    // Within the tolerance of a right angle it is the same, whichever side of it.
    for (const off of [-0.0005, 0.0005]) {
      const wall = V(-Math.cos(off * RAD), 0, Math.sin(off * RAD));
      expect(turned(DOWN, alignTurn(DOWN, wall, false)).x).toBeCloseTo(1, 6);
    }
  });

  it('gives the other parallel orientation with flip (Shift flips)', () => {
    const turn = alignTurn(DOWN, tipped(30), true);
    expect(degrees(turn)).toBeCloseTo(150, 9);
    same(turned(DOWN, turn), tipped(30));
    // At a right angle: away from the wall instead of into it.
    same(turned(DOWN, alignTurn(DOWN, RED.clone().negate(), true)), RED.clone().negate());
  });

  it('does not turn faces that are parallel, also within the tolerance (Already parallel)', () => {
    for (const target of [UP, DOWN, tipped(0.0009), tipped(179.9995)]) expect(alignTurn(UP, target, false)).toBeNull();
    expect(degrees(alignTurn(UP, tipped(0.01), false))).toBeCloseTo(0.01, 6);
  });

  it('flips parallel upright faces about the upright line (Turn around a wall panel)', () => {
    for (const target of [RED, RED.clone().negate(), V(1, 0.000001, 0)]) {
      const turn = alignTurn(RED, target, true)!;
      expect(degrees(turn)).toBe(180);
      same(turn.axis, UP);
    }
  });

  it('flips a parallel slope about its line up the slope', () => {
    const slope = tipped(30);
    const turn = alignTurn(slope, slope, true)!;
    expect(degrees(turn)).toBe(180);
    expect(turn.axis.dot(slope)).toBeCloseTo(0, 9);
    expect(turn.axis.y).toBeCloseTo(0, 9);
    expect(turn.axis.z).toBeGreaterThan(0);
    same(turned(slope, turn), slope.clone().negate());
  });

  it('flips level faces about red, also when they are level only within the tolerance (Turn over a level face)', () => {
    for (const source of [UP, DOWN, tipped(0.0005)]) {
      const turn = alignTurn(source, UP, true)!;
      expect(degrees(turn)).toBe(180);
      expect(turn.axis.x).toBeCloseTo(1, 9);
      expect(turn.axis.dot(source)).toBeCloseTo(0, 9);
    }
  });

  it('never gives a number that is not finite', () => {
    const normals = [UP, DOWN, RED, GREEN, RED.clone().negate(), tipped(0.001), tipped(89.999), V(1, 1, 1)];
    for (const source of normals)
      for (const target of normals)
        for (const flip of [false, true]) {
          const turn = alignTurn(source, target, flip);
          if (!turn) continue;
          expect([...turn.axis.toArray(), turn.angle].every(Number.isFinite)).toBe(true);
          expect(turn.axis.length()).toBeCloseTo(1, 9);
          expect(Math.abs(turned(source, turn).dot(target))).toBeCloseTo(1, 8);
        }
  });
});

describe('alignment in the edited container', () => {
  const spaces: [string, Matrix4][] = [
    ['at the model’s top level', new Matrix4()],
    [
      'in a group scaled 2,1,1',
      new Matrix4().makeTranslation(500, -200, 80).multiply(new Matrix4().makeScale(2, 1, 1)),
    ],
    ['in a mirrored group', new Matrix4().makeRotationZ(0.4).multiply(new Matrix4().makeScale(-1, 1, 1))],
  ];

  it.each(spaces)('leaves the faces parallel in the world and turns rigidly there, %s', (_, space) => {
    const pivot = P(300, 400, 500);
    const source = V(0, 0, 1);
    const target = V(1, 1, 1);
    const result = alignment({ space, pivot, source, target, flip: false })!;
    const { matrix } = result;

    expect(pivot.clone().applyMatrix4(matrix).distanceTo(pivot)).toBeLessThan(1e-6);

    const worldNormal = (n: Vector3, m: Matrix4) =>
      n.clone().applyMatrix3(new Matrix3().getNormalMatrix(m)).normalize();
    const after = worldNormal(source, space.clone().multiply(matrix));
    expect(Math.abs(after.dot(worldNormal(target, space)))).toBeCloseTo(1, 9);

    // A child's corners keep their distances from one another in the world, so its sizes and angles.
    const corners = [P(0, 0, 0), P(1000, 0, 0), P(0, 700, 0), P(0, 0, 300), P(1000, 700, 300)];
    const before = corners.map((c) => c.clone().applyMatrix4(space));
    const moved = corners.map((c) => c.clone().applyMatrix4(matrix).applyMatrix4(space));
    for (let i = 0; i < corners.length; i++)
      for (let j = i + 1; j < corners.length; j++)
        expect(moved[i]!.distanceTo(moved[j]!)).toBeCloseTo(before[i]!.distanceTo(before[j]!), 6);
    expect(matrix.determinant()).toBeCloseTo(1, 9);
  });

  it('is null when there is nothing to turn', () => {
    const space = new Matrix4().makeScale(2, 1, 1);
    expect(alignment({ space, pivot: P(0, 0), source: UP, target: UP, flip: false })).toBeNull();
  });
});
