import type { History } from '../commands/History';
import type { Entities } from '../core/Entities';
import type { Model } from '../core/Model';
import { type Scene, cloneScene } from '../core/Scene';
import type { CameraController } from '../render/CameraController';
import { type Style, cloneStyle } from '../render/Style';
import { type Sun, cloneSun } from '../render/sun';

/** What the scene controller needs from the app: the document and the view state it does not own. */
export interface SceneHost {
  model: Model;
  history: History;
  camera: CameraController;
  style(): Readonly<Style>;
  setStyle(style: Readonly<Style>): void;
  sun(): Readonly<Sun>;
  setSun(sun: Readonly<Sun>): void;
}

/**
 * Saved views. Adding, updating, renaming, deleting and reordering scenes are undo
 * steps, because the scenes are part of the model. Applying a scene is not: like orbiting, it
 * changes the view (camera, projection, style, sun) and which tags and section planes are shown,
 * without going on the undo stack.
 */
export class SceneController {
  /** The scene applied or added last, which Update, Rename and Delete act on. */
  current: number | null = null;

  constructor(private readonly host: SceneHost) {}

  get scenes(): readonly Scene[] {
    return this.host.model.registry.scenes;
  }

  /** The view as it is now, as a scene. */
  capture(name: string, id: number): Scene {
    const { model, camera } = this.host;
    return {
      id,
      name,
      camera: camera.savedView(),
      style: cloneStyle(this.host.style()),
      hiddenTags: [...model.registry.tags.values()].filter((t) => !t.visible).map((t) => t.id),
      sections: containers(model).flatMap(({ path, entities }) => {
        const active = entities.activeSection;
        return active ? [{ path, id: active.id }] : [];
      }),
      sun: cloneSun(this.host.sun()),
    };
  }

  /** Saves the current view as a new scene at the end of the strip. Returns its id. */
  add(): number | null {
    const registry = this.host.model.registry;
    const id = registry.nextId;
    const names = new Set(this.scenes.map((s) => s.name));
    let n = this.scenes.length + 1;
    while (names.has(`Scene ${n}`)) n++;
    const scene = this.capture(`Scene ${n}`, id);
    const ok = this.edit('Add Scene', [...this.scenes, scene]);
    if (ok) this.current = id;
    return ok ? id : null;
  }

  /** Leaves the current scene: Update, Rename and Delete no longer apply, and the view stays as it is. */
  deselect(): void {
    this.current = null;
  }

  /** Replaces a scene's view with the current one, keeping its name. */
  update(id: number): boolean {
    const scene = this.scenes.find((s) => s.id === id);
    if (!scene) return false;
    return this.edit(
      'Update Scene',
      this.scenes.map((s) => (s.id === id ? this.capture(s.name, id) : s)),
    );
  }

  rename(id: number, name: string): boolean {
    const trimmed = name.trim();
    if (!trimmed) return false;
    return this.edit(
      'Rename Scene',
      this.scenes.map((s) => (s.id === id ? { ...cloneScene(s), name: trimmed } : s)),
    );
  }

  remove(id: number): boolean {
    const ok = this.edit(
      'Delete Scene',
      this.scenes.filter((s) => s.id !== id),
    );
    if (ok && this.current === id) this.current = null;
    return ok;
  }

  /** Moves a scene `delta` places along the strip (−1: left, +1: right). */
  move(id: number, delta: number): boolean {
    const list = [...this.scenes];
    const from = list.findIndex((s) => s.id === id);
    const to = Math.max(0, Math.min(list.length - 1, from + delta));
    if (from < 0 || from === to) return false;
    const [scene] = list.splice(from, 1);
    list.splice(to, 0, scene!);
    return this.edit('Move Scene', list);
  }

  /**
   * Shows a scene: the camera animates to its view, and its projection, style, tag visibility,
   * active section planes and sun are restored exactly.
   */
  apply(id: number, animate = true): boolean {
    const scene = this.scenes.find((s) => s.id === id);
    if (!scene) return false;
    const { model, camera } = this.host;
    this.current = id;
    camera.restoreView(scene.camera, animate);
    this.host.setStyle(scene.style);
    this.host.setSun(scene.sun);

    const hidden = new Set(scene.hiddenTags);
    const root = model.root;
    for (const tag of [...model.registry.tags.values()]) root.updateTag(tag.id, { visible: !hidden.has(tag.id) });
    model.notify(root.takeChanges());

    // Which plane is active where: resolve the saved paths to containers (a component definition
    // shown by several instances is one container).
    const wanted = new Map<Entities, number>();
    for (const entry of scene.sections) {
      const container = model.resolve(entry.path);
      if (container) wanted.set(container, entry.id);
    }
    for (const { entities } of containers(model)) {
      if (!entities.sections.size) continue;
      const target = wanted.get(entities);
      for (const plane of [...entities.sections.values()])
        if (plane.active && plane.id !== target) entities.updateSection(plane.id, { active: false });
      if (target !== undefined && entities.sections.has(target)) entities.updateSection(target, { active: true });
      model.notify(entities.takeChanges());
    }
    return true;
  }

  private edit(label: string, scenes: Scene[]): boolean {
    return this.host.history.run(label, () => this.host.model.root.setScenes(scenes), []);
  }
}

/** Every container of the model once, with the first path that reaches it. */
function containers(model: Model): { path: number[]; entities: Entities }[] {
  const out: { path: number[]; entities: Entities }[] = [];
  const seen = new Set<Entities>();
  const walk = (entities: Entities, path: number[], depth: number) => {
    if (seen.has(entities) || depth > 32) return;
    seen.add(entities);
    out.push({ path, entities });
    for (const g of entities.groups.values()) walk(g.entities, [...path, g.id], depth + 1);
    for (const i of entities.instances.values()) {
      const d = model.registry.definitions.get(i.definition);
      if (d) walk(d.entities, [...path, i.id], depth + 1);
    }
  };
  walk(model.root, [], 0);
  return out;
}
