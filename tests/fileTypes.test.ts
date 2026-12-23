import { describe, expect, it } from 'vitest';
import { ATTACHMENT_FILTERS, IMAGE_FILTERS } from '../src/io/fileTypes';

describe('ATTACHMENT_FILTERS', () => {
  it('offers PNG, JPEG, WebP and PDF files, and nothing else', () => {
    expect(ATTACHMENT_FILTERS.flatMap((f) => f.extensions).sort()).toEqual(
      ['.jpeg', '.jpg', '.pdf', '.png', '.webp'].sort(),
    );
  });

  it('takes every image type Import Image takes', () => {
    const offered = new Set(ATTACHMENT_FILTERS.flatMap((f) => f.extensions));
    for (const extension of IMAGE_FILTERS.flatMap((f) => f.extensions)) expect(offered).toContain(extension);
  });
});
