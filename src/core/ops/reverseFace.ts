import type { Entities } from '../Entities';
import type { Face } from '../Face';

/** Flips a face inside out: reverses every loop and negates the normal. */
export function reverseFace(entities: Entities, face: Face): void {
  entities.markFaceModified(face);
  face.outer.reverse();
  for (const loop of face.inner) loop.reverse();
  face.normal.negate();
}
