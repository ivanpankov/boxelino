import { Vector3 } from 'three';
import type { Entities } from '../Entities';
import type { Face } from '../Face';

/**
 * Recomputes a face's normal from its vertices (Newell's method), to correct drift
 * after an op moves them (docs/architecture.md, risks, risk 2). Degenerate (near-zero-area) faces keep
 * their old normal, since there is nothing to fit.
 */
export function refitPlane(entities: Entities, face: Face): void {
  const loop = face.outer;
  const n = new Vector3();
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i]!.position;
    const b = loop[(i + 1) % loop.length]!.position;
    n.x += (a.y - b.y) * (a.z + b.z);
    n.y += (a.z - b.z) * (a.x + b.x);
    n.z += (a.x - b.x) * (a.y + b.y);
  }
  if (n.lengthSq() < 1e-12) return;
  entities.setFaceNormal(face, n.normalize());
}
