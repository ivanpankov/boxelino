import { describe, expect, it } from 'vitest';
import { captureSize } from '../src/render/captureSize';

describe('captureSize (viewport capture for the assistant)', () => {
  it('scales the long side down to the limit, keeping the shape', () => {
    expect(captureSize(1920, 1080, 1024)).toEqual({ width: 1024, height: 576 });
    expect(captureSize(1080, 1920, 1024)).toEqual({ width: 576, height: 1024 });
    expect(captureSize(3000, 3000, 1024)).toEqual({ width: 1024, height: 1024 });
  });

  it('never scales up, and never goes below 1 px', () => {
    expect(captureSize(800, 600, 1024)).toEqual({ width: 800, height: 600 });
    expect(captureSize(5000, 2, 1024)).toEqual({ width: 1024, height: 1 });
    expect(captureSize(0, 0, 1024)).toEqual({ width: 1, height: 1 });
  });
});
