import type { Row } from './run';

/**
 * CI limits for the 100k-face benchmark. Each is the value measured in a performance pass with a
 * generous margin for slower CI machines, and never looser than the 100k target. Opening, saving and
 * memory are logged but have no threshold: opening still misses its target, and memory has no margin
 * to give under its 500 MB.
 */
/** The row's timings that a threshold can apply to (every field but the phase list). */
type TimedKey = Exclude<keyof Row, 'openPhases'>;

export const THRESHOLDS_100K: {
  key: TimedKey;
  label: string;
  limitMs: number;
  targetMs: number;
  measuredMs: number;
}[] = [
  { key: 'commitMs', label: 'Commit', limitMs: 30, targetMs: 50, measuredMs: 2.3 },
  { key: 'undoMs', label: 'Undo', limitMs: 30, targetMs: 50, measuredMs: 2.1 },
  { key: 'redoMs', label: 'Redo', limitMs: 30, targetMs: 50, measuredMs: 2.7 },
  { key: 'pickMs', label: 'Pick+infer', limitMs: 8, targetMs: 8, measuredMs: 2.2 },
  { key: 'sectionCommitMs', label: 'Commit+section', limitMs: 30, targetMs: 50, measuredMs: 2.5 },
  // The repaint when the hover highlight moves shares the hover frame with pick + inference (8 ms).
  { key: 'hoverMs', label: 'Hover repaint', limitMs: 4, targetMs: 8, measuredMs: 0.05 },
];

/** Rows at or above this many faces are checked against the 100k thresholds. */
const CHECKED_FROM = 90_000;
const CHECKED_TO = 150_000;

/** The thresholds a benchmark run exceeds, as messages that name the metric. Empty when it passes. */
export function exceeded(rows: readonly Row[]): string[] {
  const out: string[] = [];
  for (const row of rows) {
    if (row.faces < CHECKED_FROM || row.faces > CHECKED_TO) continue;
    for (const t of THRESHOLDS_100K) {
      const value = row[t.key];
      if (value > t.limitMs)
        out.push(
          `${t.label} at ${row.faces.toLocaleString('en')} faces took ${value.toFixed(1)}ms, over its ${t.limitMs}ms threshold`,
        );
    }
  }
  return out;
}
