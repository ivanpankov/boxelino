import type { FileFilter } from './platform/Platform';

/**
 * What the File menu and its dialogs need to know about export and import formats, without the
 * writers and parsers themselves: those load only when an export or import runs (exporters and
 * importers are code-split).
 */

export type ExportFormat = 'stl' | 'obj' | 'glb';

export const EXPORT_FORMATS: Record<ExportFormat, { label: string; extension: string }> = {
  stl: { label: 'STL (3D printing, millimetres)', extension: '.stl' },
  obj: { label: 'OBJ with materials (metres, Y up)', extension: '.obj' },
  glb: { label: 'glTF binary, GLB (metres, Y up)', extension: '.glb' },
};

/** The formats Import reads: the name the person knows and the extensions it goes by. */
export const IMPORT_FORMATS: { name: string; extensions: string[] }[] = [
  { name: 'GLB', extensions: ['.glb'] },
  { name: 'glTF', extensions: ['.gltf'] },
  { name: 'OBJ', extensions: ['.obj'] },
  { name: 'STL', extensions: ['.stl'] },
  { name: 'DXF', extensions: ['.dxf'] },
  { name: '3DS', extensions: ['.3ds'] },
  { name: 'FBX', extensions: ['.fbx'] },
];

/** "GLB, glTF, OBJ, STL or DXF": the formats Import reads, as a list for a message. */
export function importFormatList(): string {
  const names = IMPORT_FORMATS.map((f) => f.name);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : (names[0] ?? '');
}

/**
 * What the Import command offers to open. DWG is offered as a second filter, so a DWG file can be
 * chosen and explained (Import cannot read it) instead of being invisible with no hint.
 */
export const IMPORT_FILTERS: FileFilter[] = [
  {
    description: `3D models (${IMPORT_FORMATS.map((f) => f.name).join(', ')})`,
    extensions: IMPORT_FORMATS.flatMap((f) => f.extensions),
  },
  { description: 'AutoCAD drawings (cannot be read: export as DXF)', extensions: ['.dwg'] },
];
export const MTL_FILTERS: FileFilter[] = [{ description: 'Material libraries', extensions: ['.mtl'] }];
/** What Import Image… in the Materials panel offers: the images a texture can be made from. */
export const IMAGE_FILTERS: FileFilter[] = [
  { description: 'Images (PNG, JPEG, WebP)', extensions: ['.png', '.jpg', '.jpeg', '.webp'] },
];
/** What the assistant's Attach button offers: the images and PDF files a message can carry. */
export const ATTACHMENT_FILTERS: FileFilter[] = [
  { description: 'Images and PDF files', extensions: ['.png', '.jpg', '.jpeg', '.webp', '.pdf'] },
];

/** The file's name without its extension, for the new group. */
export function baseName(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

export function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot >= 0 ? fileName.slice(dot).toLowerCase() : '';
}
