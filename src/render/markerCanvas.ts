import { type Figure, MARKER_BOX, type MarkerLayer } from './markers';

/** Canvas pixels per CSS px: enough for a device pixel ratio of 2, with room to smooth. */
const SCALE = 4;

/** Paints a marker's layers (`markerDrawing`) onto a new canvas, for a point sprite's texture. */
export function paintMarker(layers: readonly MarkerLayer[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = MARKER_BOX * SCALE;
  const g = canvas.getContext('2d')!;
  g.scale(SCALE, SCALE);
  g.translate(MARKER_BOX / 2, MARKER_BOX / 2);
  g.lineJoin = 'round';
  g.lineCap = 'round';
  for (const layer of layers) {
    const style = cssColor(layer.color);
    trace(g, layer.figure);
    if (layer.fill) {
      g.fillStyle = style;
      g.fill();
    }
    if (layer.strokeWidth > 0) {
      g.lineWidth = layer.strokeWidth;
      g.strokeStyle = style;
      g.stroke();
    }
  }
  return canvas;
}

function cssColor(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

function trace(g: CanvasRenderingContext2D, figure: Figure): void {
  g.beginPath();
  if (figure.type === 'circle') g.arc(0, 0, figure.radius, 0, Math.PI * 2);
  else if (figure.type === 'lines')
    for (const [a, b] of figure.lines) {
      g.moveTo(a[0], a[1]);
      g.lineTo(b[0], b[1]);
    }
  else {
    figure.points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
  }
}
