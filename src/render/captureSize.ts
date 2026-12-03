/**
 * The size of a viewport capture: the canvas scaled down, keeping its shape, so its long side is at
 * most `maxSize` px. Never scaled up; never smaller than 1 px.
 */
export function captureSize(width: number, height: number, maxSize: number): { width: number; height: number } {
  const scale = Math.min(1, maxSize / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
