/**
 * The loupe: while a finger aims at the 3D view, a magnified circle beside the finger shows what is
 * under it, with the snap marker, which the finger itself hides. It only shows what the view already
 * shows (the status bar and the measurements box carry the values), so it is hidden from assistive
 * technology and takes no pointer input.
 *
 * It copies a square of the view's canvas right after each draw, in the same task, so the canvas
 * needs no preserved drawing buffer.
 */

/** The side of the square of the view that is magnified, in CSS px. */
export const LOUPE_SOURCE = 60;
/** The loupe's diameter on screen, in CSS px: twice the source, so 2× magnification. */
export const LOUPE_SIZE = 120;
/** The space left between the loupe and the finger, in CSS px. */
export const LOUPE_GAP = 40;

export interface Size {
  width: number;
  height: number;
}

/**
 * Where the loupe's top left corner goes, in the viewport's CSS px, for a finger at (x, y): above and
 * to the left of it, clear of the finger. Near the left edge it goes to the right of the finger, near
 * the top edge below it, and it is kept inside the viewport.
 */
export function loupePlacement(x: number, y: number, view: Size, size = LOUPE_SIZE, gap = LOUPE_GAP) {
  let left = x - gap - size;
  if (left < 0) left = x + gap;
  let top = y - gap - size;
  if (top < 0) top = y + gap;
  const clamp = (v: number, max: number) => Math.max(0, Math.min(v, Math.max(0, max)));
  return { left: clamp(left, view.width - size), top: clamp(top, view.height - size) };
}

export class Loupe {
  readonly element: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D | null;
  private aim: { x: number; y: number } | null = null;

  constructor() {
    this.element = document.createElement('canvas');
    this.element.className = 'loupe';
    this.element.setAttribute('aria-hidden', 'true');
    this.element.hidden = true;
    this.context = this.element.getContext('2d');
  }

  get shown(): boolean {
    return this.aim !== null;
  }

  /** A finger aims at (x, y), in the viewport's CSS px. The next draw fills the loupe. */
  show(x: number, y: number, view: Size): void {
    this.aim = { x, y };
    const { left, top } = loupePlacement(x, y, view);
    this.element.style.transform = `translate(${left}px, ${top}px)`;
    this.element.hidden = false;
  }

  hide(): void {
    this.aim = null;
    this.element.hidden = true;
  }

  /** Copies the square around the aim from the view's canvas, just drawn. `ratio` is its device pixels per CSS px. */
  copy(source: HTMLCanvasElement, ratio: number): void {
    const aim = this.aim;
    const g = this.context;
    if (!aim || !g) return;
    const side = Math.round(LOUPE_SIZE * ratio);
    if (this.element.width !== side) {
      this.element.width = side;
      this.element.height = side;
    }
    g.imageSmoothingEnabled = false; // sharp pixels show the snap point better than a blur
    g.clearRect(0, 0, side, side);
    const half = LOUPE_SOURCE / 2;
    g.drawImage(
      source,
      (aim.x - half) * ratio,
      (aim.y - half) * ratio,
      LOUPE_SOURCE * ratio,
      LOUPE_SOURCE * ratio,
      0,
      0,
      side,
      side,
    );
  }
}
