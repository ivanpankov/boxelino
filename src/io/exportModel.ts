import { writeGlb } from './export/exportGlb';
import { writeObj } from './export/exportObj';
import { writeStl } from './export/exportStl';
import { type ExportMesh } from './meshExport';
import { toBytes } from './platform/Platform';

import type { ExportFormat } from './fileTypes';

export { EXPORT_FORMATS, type ExportFormat } from './fileTypes';

export interface ExportFile {
  name: string;
  mime: string;
  bytes: Uint8Array;
}

/** The files that make up an export of `mesh`: one, or two for OBJ (the model and its .mtl). */
export function exportFiles(mesh: ExportMesh, format: ExportFormat, baseName: string): ExportFile[] {
  if (format === 'stl') return [{ name: `${baseName}.stl`, mime: 'model/stl', bytes: writeStl(mesh) }];
  if (format === 'glb') return [{ name: `${baseName}.glb`, mime: 'model/gltf-binary', bytes: writeGlb(mesh) }];
  const { obj, mtl } = writeObj(mesh, `${baseName}.mtl`);
  return [
    { name: `${baseName}.obj`, mime: 'model/obj', bytes: toBytes(obj) as Uint8Array },
    { name: `${baseName}.mtl`, mime: 'model/mtl', bytes: toBytes(mtl) as Uint8Array },
  ];
}
