import { describe, expect, it } from 'vitest';
import { THRESHOLDS_100K, exceeded } from '../bench/thresholds';
import type { Row } from '../bench/run';

const row = (patch: Partial<Row> = {}): Row => ({
  faces: 100_000,
  buildMs: 9000,
  commitMs: 5,
  undoMs: 4,
  redoMs: 5,
  pickMs: 2.5,
  openMs: 900,
  openPhases: [],
  prepareMs: 200,
  heapMb: 300,
  buffersMb: 80,
  hoverMs: 0.5,
  saveMs: 400,
  sectionCommitMs: 5,
  ...patch,
});

describe('benchmark thresholds', () => {
  it('are the measured values with a margin, and never looser than the 100k targets', () => {
    for (const t of THRESHOLDS_100K) {
      expect(t.limitMs).toBeLessThanOrEqual(t.targetMs);
      expect(t.limitMs).toBeGreaterThanOrEqual(t.measuredMs * 3);
    }
  });

  it('a slow 100k commit fails the run and names the metric', () => {
    expect(exceeded([row()])).toEqual([]);
    expect(exceeded([row({ commitMs: 61.2 })])).toEqual([
      'Commit at 100,000 faces took 61.2ms, over its 30ms threshold',
    ]);
    expect(exceeded([row({ pickMs: 9, undoMs: 31 })]).map((m) => m.split(' ')[0])).toEqual(['Undo', 'Pick+infer']);
    // Only the 100k row is checked: 10k and 500k rows are logged.
    expect(exceeded([row({ faces: 10_016, commitMs: 99 }), row({ faces: 500_000, commitMs: 99 })])).toEqual([]);
  });
});
