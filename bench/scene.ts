import { Vector3 } from 'three';
import { Entities } from '../src/core/Entities';
import { addPolyline } from '../src/core/ops/addPolyline';

/** Gap between shapes (mm), well clear of their 1000mm footprint, so nothing merges. */
const SPACING = 2000;
const BOX_SIZE = new Vector3(1000, 1000, 1000);
const CYLINDER_RADIUS = 500;
const CYLINDER_HEIGHT = 1000;
const CYLINDER_SEGMENTS = 24;

function quad(entities: Entities, points: Vector3[]): void {
  addPolyline(entities, points, { closed: true });
}

/** 6 faces, 12 edges, 8 vertices. */
function addBox(entities: Entities, origin: Vector3, size: Vector3): void {
  const p = (dx: number, dy: number, dz: number) =>
    new Vector3(origin.x + dx * size.x, origin.y + dy * size.y, origin.z + dz * size.z);
  const [b00, b10, b11, b01] = [p(0, 0, 0), p(1, 0, 0), p(1, 1, 0), p(0, 1, 0)];
  const [t00, t10, t11, t01] = [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)];
  quad(entities, [b00, b01, b11, b10]); // bottom
  quad(entities, [t00, t10, t11, t01]); // top
  quad(entities, [b00, b10, t10, t00]); // front
  quad(entities, [b11, b01, t01, t11]); // back
  quad(entities, [b01, b00, t00, t01]); // left
  quad(entities, [b10, b11, t11, t10]); // right
}

/** `segments` + 2 faces: a cap at each end plus one side quad per segment. */
function addCylinder(entities: Entities, origin: Vector3, radius: number, height: number, segments: number): void {
  const bottom: Vector3[] = [];
  const top: Vector3[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const x = origin.x + radius * Math.cos(a);
    const y = origin.y + radius * Math.sin(a);
    bottom.push(new Vector3(x, y, origin.z));
    top.push(new Vector3(x, y, origin.z + height));
  }
  quad(entities, bottom);
  quad(entities, top);
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    quad(entities, [bottom[i]!, bottom[j]!, top[j]!, top[i]!]);
  }
}

export const BOX_FACES = 6;
export const CYLINDER_FACES = CYLINDER_SEGMENTS + 2;

/**
 * Fills `entities` with isolated boxes and 24-sided cylinders, alternating, laid out
 * on a grid with enough spacing that no two shapes ever touch. Stops once it reaches `targetFaces`;
 * the actual count is whatever `entities.faces.size` is afterwards (close to, usually just over, the
 * target).
 */
export function buildScene(entities: Entities, targetFaces: number): void {
  for (const _ of buildSceneSteps(entities, targetFaces));
}

/** `buildScene` a few hundred shapes at a time: yields the face count so far, so a page can show progress between steps. */
export function* buildSceneSteps(entities: Entities, targetFaces: number): Generator<number> {
  const perShape = (BOX_FACES + CYLINDER_FACES) / 2;
  const perRow = Math.max(1, Math.ceil(Math.sqrt(targetFaces / perShape)));
  let i = 0;
  while (entities.faces.size < targetFaces) {
    const origin = new Vector3((i % perRow) * SPACING, Math.floor(i / perRow) * SPACING, 0);
    if (i % 2 === 0) addBox(entities, origin, BOX_SIZE);
    else addCylinder(entities, origin, CYLINDER_RADIUS, CYLINDER_HEIGHT, CYLINDER_SEGMENTS);
    i++;
    if (i % 200 === 0) yield entities.faces.size;
  }
}

/** A point far outside `buildScene`'s grid, for a benchmark edit that never touches existing geometry. */
export function farOrigin(targetFaces: number): Vector3 {
  const perShape = (BOX_FACES + CYLINDER_FACES) / 2;
  const perRow = Math.max(1, Math.ceil(Math.sqrt(targetFaces / perShape)));
  return new Vector3(0, (perRow + 4) * SPACING, 0);
}
