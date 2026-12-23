import { describe, expect, it } from 'vitest';
import { carriesFiles, readDroppedFiles } from '../src/io/platform/droppedFiles';

describe('readDroppedFiles', () => {
  it('reads two files in order, with their names and bytes', async () => {
    const files = [new File([Uint8Array.from([1, 2, 3])], 'chair.jpg'), new File([Uint8Array.from([9])], 'plans.pdf')];
    const read = await readDroppedFiles({ files });
    expect(read.map((f) => f.name)).toEqual(['chair.jpg', 'plans.pdf']);
    expect([...read[0]!.bytes]).toEqual([1, 2, 3]);
    expect([...read[1]!.bytes]).toEqual([9]);
  });

  it('gives nothing for no files, an empty list or no data', async () => {
    expect(await readDroppedFiles({ files: [] })).toEqual([]);
    expect(await readDroppedFiles({})).toEqual([]);
    expect(await readDroppedFiles(null)).toEqual([]);
  });

  it('leaves out a file that cannot be read', async () => {
    const broken = { name: 'gone.png', arrayBuffer: () => Promise.reject(new Error('gone')) } as unknown as File;
    const read = await readDroppedFiles({ files: [broken, new File([Uint8Array.from([5])], 'ok.png')] });
    expect(read.map((f) => f.name)).toEqual(['ok.png']);
  });
});

describe('carriesFiles', () => {
  it('is true when the drag lists Files among its types', () => {
    expect(carriesFiles({ types: ['text/plain', 'Files'] })).toBe(true);
    expect(carriesFiles({ types: ['text/plain', 'text/html'] })).toBe(false);
    expect(carriesFiles({})).toBe(false);
    expect(carriesFiles(null)).toBe(false);
  });
});
