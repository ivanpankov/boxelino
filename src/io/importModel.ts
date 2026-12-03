import { parseDxf } from './import/parseDxf';
import { parseFbx } from './import/parseFbx';
import { parseGltf } from './import/parseGltf';
import { parseObj } from './import/parseObj';
import { parse3ds } from './import/parse3ds';
import { parseStl } from './import/parseStl';
import { ImportError, type TriangleSoup } from './import/soup';
import { toText } from './platform/Platform';

import { extensionOf, importFormatList } from './fileTypes';

export { IMPORT_FILTERS, IMPORT_FORMATS, MTL_FILTERS, baseName, extensionOf } from './fileTypes';

/** Reads a file by its extension into triangles. `mtl` is an OBJ's material library, when there is one. Throws `ImportError`. */
export function parseForImport(fileName: string, bytes: Uint8Array, mtl?: string): TriangleSoup {
  switch (extensionOf(fileName)) {
    case '.glb':
    case '.gltf':
      return parseGltf(bytes);
    case '.obj':
      return parseObj(toText(bytes), mtl);
    case '.stl':
      return parseStl(bytes);
    case '.dxf':
      return parseDxf(bytes);
    case '.3ds':
      return parse3ds(bytes);
    case '.fbx':
      return parseFbx(bytes);
    case '.dwg':
      throw new ImportError(
        `${fileName} is an AutoCAD DWG file. DWG is a closed format that Boxelino cannot read. Save or export the drawing as DXF from the program that made it, and import that.`,
      );
    default:
      throw new ImportError(`${fileName} is not a format Boxelino can import. Use ${importFormatList()}.`);
  }
}
