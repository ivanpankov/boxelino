/**
 * Files that arrive in an event instead of a picker: dropped on the page or pasted. Like the pickers,
 * reading them belongs to the platform, so no other code touches `File`.
 */

/** A file's name and bytes. */
export interface ReadFile {
  name: string;
  bytes: Uint8Array;
}

/** The part of a `DataTransfer` that is read here (a drop's, or a paste's `clipboardData`). */
export interface FileSource {
  files?: ArrayLike<File> | null;
  types?: ArrayLike<string> | null;
}

/** Whether a drag or paste carries files: judged from its types, which can be read before the drop. */
export function carriesFiles(data: FileSource | null | undefined): boolean {
  return Array.from(data?.types ?? []).includes('Files');
}

/** The files of a drop or paste, in order, with their bytes; empty when there are none. A file that cannot be read is left out. */
export async function readDroppedFiles(data: FileSource | null | undefined): Promise<ReadFile[]> {
  const files = Array.from(data?.files ?? []);
  const read = await Promise.all(
    files.map(async (file): Promise<ReadFile | null> => {
      try {
        return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
      } catch {
        return null;
      }
    }),
  );
  return read.filter((file): file is ReadFile => file !== null);
}
