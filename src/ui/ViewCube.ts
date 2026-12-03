import { Vector3 } from 'three';
import type { ProjectionMode } from '../render/CameraController';
import { releaseFocus } from './focus';
import { ICON_EXTENTS, ICON_GRID, ICON_PARALLEL } from './icons';
import { FACES, cellDirection, cubeMatrix, directionKey, faceMatrix } from './viewCubeMath';

const CUBE_SIZE = 48; // CSS px; small enough that every view of it clears the arrows around it
const STEP = Math.PI / 4;
/** Movement before a press on the cube counts as an orbit drag rather than a click. */
const DRAG_START = 4;

export interface ViewCubeActions {
  /** Look at the model from this direction (a vector from the model towards the camera). */
  setViewDirection(dir: Vector3): void;
  /** Turn the view by whole steps (radians). */
  step(yaw: number, elevation: number): void;
  /** Orbit by a drag, in CSS px. */
  orbit(dx: number, dy: number): void;
  home(): void;
  /** Switch between perspective and parallel projection, without moving the view. */
  setProjection(mode: ProjectionMode): void;
  /** Show or hide the ground grid. */
  setGrid(visible: boolean): void;
  /** Fit all visible geometry in the view. */
  zoomExtents(): void;
  /** The key of Zoom Extents now, for the tooltip (it can be remapped). */
  zoomExtentsKey?(): string | undefined;
}

/**
 * A small cube in the corner of the viewport that shows the current view direction and
 * changes it. It is drawn with CSS 3D transforms and turns with the camera.
 *
 * Every face is a 3 × 3 grid: the middle is the face, the edge cells are the edges
 * between two faces and the corner cells are the corners, 26 views in all. Click one
 * to look from there, or drag the cube to orbit. The arrows turn the view by 45°, the
 * small cube at the bottom right returns to the isometric view, the frame at the bottom
 * left is Zoom Extents, the parallel lines at the top left switch the projection and the
 * grid at the top right shows or hides the ground grid.
 *
 * This is interface chrome, not viewport input, so it listens to its own pointer
 * events (the input-boundary test allows this file).
 */
export class ViewCube {
  readonly element: HTMLElement;
  private readonly cube: HTMLElement;
  private readonly zoom: HTMLButtonElement;
  private readonly projection: HTMLButtonElement;
  private parallelOn = false;
  private readonly gridButton: HTMLButtonElement;
  private gridOn = false;
  private drag: {
    id: number;
    lastX: number;
    lastY: number;
    startX: number;
    startY: number;
    moved: boolean;
    cell: HTMLElement | null;
  } | null = null;

  constructor(
    container: HTMLElement,
    private readonly actions: ViewCubeActions,
  ) {
    this.element = el('div', 'viewcube');
    this.element.setAttribute('role', 'group');
    this.element.setAttribute('aria-label', 'View cube');
    const scene = el('div', 'vc-scene');
    scene.style.touchAction = 'none';
    // The cube itself is worked by the pointer; its buttons are what assistive technology gets.
    scene.setAttribute('aria-hidden', 'true');
    this.cube = el('div', 'vc-cube');
    this.cube.style.setProperty('--vc-size', `${CUBE_SIZE}px`);

    for (const face of FACES) {
      const node = el('div', `vc-face vc-face-${face.name}`);
      node.style.transform = `matrix3d(${faceMatrix(face, CUBE_SIZE).join(',')})`;
      for (const row of [1, 0, -1] as const) {
        for (const col of [-1, 0, 1] as const) {
          const dir = cellDirection(face, col, row);
          const kind = Math.abs(col) + Math.abs(row);
          const cell = el('div', `vc-cell ${['vc-center', 'vc-edge', 'vc-corner'][kind]}`);
          cell.dataset.dir = dir.toArray().join(',');
          cell.dataset.key = directionKey(dir);
          if (kind === 0) cell.textContent = face.label;
          node.appendChild(cell);
        }
      }
      this.cube.appendChild(node);
    }
    scene.appendChild(this.cube);

    const arrow = (cls: string, title: string, yaw: number, elevation: number) => {
      const b = el('button', `vc-arrow ${cls}`) as HTMLButtonElement;
      b.type = 'button';
      b.title = title;
      b.setAttribute('aria-label', title);
      b.addEventListener('click', () => {
        releaseFocus(b);
        this.actions.step(yaw, elevation);
      });
      return b;
    };
    const home = el('button', 'vc-home') as HTMLButtonElement;
    home.type = 'button';
    home.title = 'Isometric view';
    home.setAttribute('aria-label', 'Isometric view');
    home.innerHTML =
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/></svg>';
    home.addEventListener('click', () => {
      releaseFocus(home);
      this.actions.home();
    });

    this.zoom = el('button', 'vc-zoom') as HTMLButtonElement;
    this.zoom.type = 'button';
    this.zoom.setAttribute('aria-label', 'Zoom Extents');
    this.zoom.innerHTML = iconSvg(ICON_EXTENTS);
    this.zoom.addEventListener('click', () => {
      releaseFocus(this.zoom);
      this.actions.zoomExtents();
    });
    this.refreshKeys();

    this.projection = switchButton(
      'vc-parallel',
      'Parallel projection',
      'Switch between perspective and parallel projection',
      ICON_PARALLEL,
      () => this.flipParallel(),
    );
    this.setParallel(false);
    this.gridButton = switchButton('vc-grid', 'Grid', 'Show the ground grid', ICON_GRID, () => this.flipGrid());
    this.setGrid(false); // off at start

    this.element.append(
      arrow('vc-arrow-up', 'Rotate the view up', 0, -STEP),
      arrow('vc-arrow-down', 'Rotate the view down', 0, STEP),
      arrow('vc-arrow-left', 'Rotate the view left', STEP, 0),
      arrow('vc-arrow-right', 'Rotate the view right', -STEP, 0),
      scene,
      this.projection,
      this.gridButton,
      this.zoom,
      home,
    );
    container.appendChild(this.element);

    scene.addEventListener('pointerdown', (e) => this.onDown(e, scene));
    scene.addEventListener('pointermove', (e) => this.onMove(e));
    scene.addEventListener('pointerup', (e) => this.onUp(e));
    scene.addEventListener('pointercancel', () => (this.drag = null));
    scene.addEventListener('pointerover', (e) => this.highlight(cellOf(e.target)));
    scene.addEventListener('pointerout', () => this.highlight(null));
  }

  /** Whether the Parallel button is on. */
  get parallel(): boolean {
    return this.parallelOn;
  }

  /** Shows the projection as on or off, without changing the camera (it already has it). */
  setParallel(on: boolean): void {
    this.parallelOn = on;
    markSwitch(this.projection, on);
  }

  /** Flips the projection as a click on the button does. */
  flipParallel(): void {
    this.setParallel(!this.parallelOn);
    this.actions.setProjection(this.parallelOn ? 'parallel' : 'perspective');
  }

  /** Whether the ground grid is shown. */
  get grid(): boolean {
    return this.gridOn;
  }

  /** Shows the grid button as on or off, without changing the grid (the app already has it). */
  setGrid(on: boolean): void {
    this.gridOn = on;
    markSwitch(this.gridButton, on);
  }

  /** Flips the grid as a click on the button does. */
  flipGrid(): void {
    this.setGrid(!this.gridOn);
    this.actions.setGrid(this.gridOn);
  }

  /** Updates the Zoom Extents tooltip after a key was remapped. */
  refreshKeys(): void {
    const key = this.actions.zoomExtentsKey?.();
    this.zoom.title = key ? `Zoom Extents (${key})` : 'Zoom Extents';
  }

  /** Turns the cube to match the camera. Call after the camera moves. */
  update(right: Vector3, up: Vector3, forward: Vector3): void {
    this.cube.style.transform = `matrix3d(${cubeMatrix(right, up, forward).join(',')})`;
  }

  // ----------------------------------------------------------------- pointer

  private onDown(e: PointerEvent, scene: HTMLElement): void {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      scene.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic events cannot be captured */
    }
    this.drag = {
      id: e.pointerId,
      lastX: e.clientX,
      lastY: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      cell: cellOf(e.target),
    };
  }

  private onMove(e: PointerEvent): void {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > DRAG_START) {
      d.moved = true;
      this.highlight(null);
    }
    if (d.moved) this.actions.orbit(e.clientX - d.lastX, e.clientY - d.lastY);
    d.lastX = e.clientX;
    d.lastY = e.clientY;
  }

  private onUp(e: PointerEvent): void {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    if (!d.moved && d.cell?.dataset.dir) {
      const [x, y, z] = d.cell.dataset.dir.split(',').map(Number);
      this.actions.setViewDirection(new Vector3(x, y, z));
    }
  }

  /** Lights up every cell that stands for the same edge or corner. */
  private highlight(cell: HTMLElement | null): void {
    for (const c of this.cube.querySelectorAll('.vc-cell.hover')) c.classList.remove('hover');
    if (!cell || this.drag?.moved) return;
    for (const c of this.cube.querySelectorAll(`.vc-cell[data-key="${cell.dataset.key}"]`)) c.classList.add('hover');
  }
}

function el(tag: string, className: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

const iconSvg = (path: string): string =>
  `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;

/** A corner button that switches something on and off; `flip` runs on a click. */
function switchButton(
  className: string,
  label: string,
  title: string,
  icon: string,
  flip: () => void,
): HTMLButtonElement {
  const b = el('button', className) as HTMLButtonElement;
  b.type = 'button';
  b.title = title;
  b.setAttribute('aria-label', label);
  b.innerHTML = iconSvg(icon);
  b.addEventListener('click', () => {
    releaseFocus(b);
    flip();
  });
  return b;
}

function markSwitch(button: HTMLButtonElement, on: boolean): void {
  button.classList.toggle('active', on);
  button.setAttribute('aria-pressed', String(on));
}

function cellOf(target: EventTarget | null): HTMLElement | null {
  return target instanceof HTMLElement ? target.closest<HTMLElement>('.vc-cell') : null;
}
