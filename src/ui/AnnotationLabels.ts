import { dimensionGeometry, dimensionLabel, noteGeometry } from '../core/Annotation';
import type { Vector3 } from 'three';
import type { Model } from '../core/Model';
import type { CameraController } from '../render/CameraController';
import type { UnitSettings } from '../units/UnitSettings';

/**
 * Dimension and text-note labels as DOM elements over the viewport. Text stays sharp,
 * and a unit switch only needs `refresh`. Double-click a label to edit it; for a
 * dimension an empty text returns to the measured value.
 */
export class AnnotationLabels {
  private readonly labels = new Map<number, HTMLElement>();

  constructor(
    private readonly container: HTMLElement,
    private readonly model: Model,
    private readonly camera: CameraController,
    private readonly units: UnitSettings,
    private readonly onEdit: (id: number, text: string) => void,
  ) {
    model.onChange(() => this.refresh());
    model.onContextChange(() => this.refresh());
    units.onChange(() => this.refresh());
  }

  /** Re-creates the labels' text from the model and the display unit. */
  refresh(): void {
    const root = this.model.activeEntities;
    for (const [id, el] of this.labels) {
      if (!root.dimensions.has(id) && !root.notes.has(id)) {
        el.remove();
        this.labels.delete(id);
      }
    }
    const show = (id: number, text: string | null) => {
      let el = this.labels.get(id);
      if (!el) {
        el = this.createLabel(id);
        this.labels.set(id, el);
      }
      el.hidden = text === null;
      if (!el.querySelector('form')) el.textContent = text ?? '';
    };
    for (const dimension of root.dimensions.values()) {
      show(
        dimension.id,
        dimensionLabel(root, dimension, (mm) => this.units.format(mm)),
      );
    }
    for (const note of root.notes.values()) show(note.id, note.text);
  }

  /** Moves the labels to where their dimension lines and notes are on screen. Call once per frame. */
  update(): void {
    if (this.labels.size === 0) return;
    const { width, height } = this.camera.viewportSize;
    const cam = this.camera.camera;
    const { forward } = this.camera.basis();
    const eye = this.camera.position();
    cam.updateMatrixWorld();
    const toWorld = this.model.activeTransform;
    const root = this.model.activeEntities;
    for (const [id, el] of this.labels) {
      const dimension = root.dimensions.get(id);
      const note = root.notes.get(id);
      let at: Vector3 | null = null;
      if (dimension) {
        const g = dimensionGeometry(root, dimension);
        at = g && g.lineA.clone().add(g.lineB).multiplyScalar(0.5);
      } else if (note) {
        at = noteGeometry(root, note).position;
      }
      if (!at) {
        el.style.visibility = 'hidden';
        continue;
      }
      at.applyMatrix4(toWorld);
      const behind = this.camera.mode === 'perspective' && at.clone().sub(eye).dot(forward) <= 0;
      const ndc = at.project(cam);
      el.style.visibility = behind ? 'hidden' : 'visible';
      el.style.transform = `translate(${((ndc.x + 1) / 2) * width}px, ${((1 - ndc.y) / 2) * height}px) translate(-50%, -50%)`;
    }
  }

  private createLabel(id: number): HTMLElement {
    const el = document.createElement('div');
    el.className = 'dimension-label';
    el.title = 'Double-click to edit the text';
    el.addEventListener('dblclick', () => this.edit(id, el));
    this.container.appendChild(el);
    return el;
  }

  private edit(id: number, el: HTMLElement): void {
    const current = this.model.activeEntities.dimensions.get(id) ?? this.model.activeEntities.notes.get(id);
    if (!current) return;
    const form = document.createElement('form');
    const input = document.createElement('input');
    input.type = 'text';
    input.value = current.text ?? '';
    input.setAttribute('aria-label', 'Label text');
    input.placeholder = el.textContent ?? '';
    input.size = Math.max(6, input.placeholder.length + 2);
    form.appendChild(input);
    const finish = (commit: boolean) => {
      if (!form.isConnected) return;
      form.remove();
      if (commit) this.onEdit(id, input.value.trim());
      this.refresh();
    };
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      finish(true);
    });
    input.addEventListener('blur', () => finish(false));
    el.textContent = '';
    el.appendChild(form);
    input.focus();
    input.select();
  }
}
