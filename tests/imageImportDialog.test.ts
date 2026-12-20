import { describe, expect, it } from 'vitest';
import { SEAM_PERCENT, previewGrid } from '../src/ui/ImageImportDialog';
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
