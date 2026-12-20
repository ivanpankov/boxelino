import { describe, expect, it } from 'vitest';
import { SEAM_PERCENT, afterTileChange, afterTyping, previewGrid } from '../src/ui/ImageImportDialog';
import { MAX_SEAM, MIN_SEAM } from '../src/textures/seamless';

describe('the Import Image dialog preview', () => {
  it('fits three repeats of a square tile across the square', () => {
    expect(previewGrid(500, 500)).toEqual({ cellWidth: 160, cellHeight: 160, cssWidth: 240, cssHeight: 240 });
  });

  it('fits the longer side and keeps the proportions of a wide or tall tile', () => {
    expect(previewGrid(1000, 500)).toEqual({ cellWidth: 160, cellHeight: 80, cssWidth: 240, cssHeight: 120 });
    expect(previewGrid(500, 1000)).toEqual({ cellWidth: 80, cellHeight: 160, cssWidth: 120, cssHeight: 240 });
  });

  it('never gives a repeat of no pixels', () => {
    expect(previewGrid(1366, 1).cellHeight).toBe(1);
  });

  it('offers the seam widths the module accepts, and starts inside them', () => {
    expect(SEAM_PERCENT.min / 100).toBe(MIN_SEAM);
    expect(SEAM_PERCENT.max / 100).toBe(MAX_SEAM);
    expect(SEAM_PERCENT.start).toBeGreaterThanOrEqual(SEAM_PERCENT.min);
    expect(SEAM_PERCENT.start).toBeLessThanOrEqual(SEAM_PERCENT.max);
  });
});

describe('the Import Image dialog size fields', () => {
  const parse = (text: string) => (Number.isFinite(Number(text)) && text.trim() !== '' ? Number(text) : null);
  /** A 1200 by 800 picture: 1 m wide and 0.667 m high to start with. */
  const start = { size: { width: 1000, height: 666.67 }, aspect: 800 / 1200 };

  it('links Width and Height by the tile proportion', () => {
    const wide = afterTyping(start, 'width', '2400', parse)!;
    expect(wide.size.width).toBe(2400);
    expect(wide.size.height).toBeCloseTo(1600, 6);
    const tall = afterTyping(start, 'height', '800', parse)!;
    expect(tall.size.height).toBe(800);
    expect(tall.size.width).toBeCloseTo(1200, 6);
  });

  it('keeps the width and recomputes the height when Make seamless changes the tile', () => {
    // At 12 % the seamless tile of 1200 x 800 is 1056 x 704: a different proportion would change the height.
    const onNearly = afterTileChange(start, { width: 1056, height: 704 });
    expect(onNearly.size.width).toBe(1000);
    expect(onNearly.size.height).toBeCloseTo(666.67, 1);
    const onSquare = afterTileChange(start, { width: 400, height: 500 });
    expect(onSquare.size).toEqual({ width: 1000, height: 1250 });
    expect(onSquare.aspect).toBe(1.25);
    // And back with Make seamless off.
    expect(afterTileChange(onSquare, { width: 1200, height: 800 }).size.height).toBeCloseTo(666.67, 1);
  });

  it('keeps the size as it was for text that is not a length', () => {
    expect(afterTyping(start, 'width', 'wide', parse)).toBeNull();
    expect(afterTyping(start, 'width', '', parse)).toBeNull();
  });

  it('lets a size of zero through, for Import to refuse with its message', () => {
    expect(afterTyping(start, 'width', '0', parse)!.size).toEqual({ width: 0, height: 0 });
  });
});
