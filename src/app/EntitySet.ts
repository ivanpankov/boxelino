import type { Entities } from '../core/Entities';

export type SetMode = 'replace' | 'add' | 'toggle' | 'subtract';

/** A set of edge, face, group, instance and section plane ids (all in the active container). Used for the selection and for the hover highlight. */
export class EntitySet {
  readonly edges = new Set<number>();
  readonly faces = new Set<number>();
  readonly groups = new Set<number>();
  readonly instances = new Set<number>();
  readonly sections = new Set<number>();
  /**
   * How the renderer colours the set: normally, as "about to be erased" (Eraser), or as the face a
   * tool will act on (Push/Pull: orange, over the selection tint).
   */
  style: 'select' | 'erase' | 'target' = 'select';
  private readonly listeners = new Set<() => void>();

  onChange(listener: () => void): void {
    this.listeners.add(listener);
  }

  get size(): number {
    return this.edges.size + this.faces.size + this.groups.size + this.instances.size + this.sections.size;
  }

  clear(): void {
    this.set([], []);
  }

  /** Replaces the contents. Notifies only if something changed. */
  set(
    edges: Iterable<number>,
    faces: Iterable<number>,
    groups: Iterable<number> = [],
    instances: Iterable<number> = [],
    sections: Iterable<number> = [],
  ): void {
    const e = new Set(edges);
    const f = new Set(faces);
    const g = new Set(groups);
    const i = new Set(instances);
    const s = new Set(sections);
    if (
      sameSet(e, this.edges) &&
      sameSet(f, this.faces) &&
      sameSet(g, this.groups) &&
      sameSet(i, this.instances) &&
      sameSet(s, this.sections)
    )
      return;
    this.replace(this.edges, e);
    this.replace(this.faces, f);
    this.replace(this.groups, g);
    this.replace(this.instances, i);
    this.replace(this.sections, s);
    this.emit();
  }

  /** Combines ids into the set according to the Select tool's modifier rules. */
  apply(
    mode: SetMode,
    edges: Iterable<number>,
    faces: Iterable<number>,
    groups: Iterable<number> = [],
    instances: Iterable<number> = [],
    sections: Iterable<number> = [],
  ): void {
    if (mode === 'replace') return this.set(edges, faces, groups, instances, sections);
    const nextEdges = new Set(this.edges);
    const nextFaces = new Set(this.faces);
    const combine = (target: Set<number>, ids: Iterable<number>) => {
      for (const id of ids) {
        if (mode === 'add') target.add(id);
        else if (mode === 'subtract') target.delete(id);
        else if (target.has(id)) target.delete(id);
        else target.add(id);
      }
    };
    combine(nextEdges, edges);
    combine(nextFaces, faces);
    const nextGroups = new Set(this.groups);
    const nextInstances = new Set(this.instances);
    combine(nextGroups, groups);
    combine(nextInstances, instances);
    const nextSections = new Set(this.sections);
    combine(nextSections, sections);
    this.set(nextEdges, nextFaces, nextGroups, nextInstances, nextSections);
  }

  /** Drops ids whose entities no longer exist (after erase, undo or redo). */
  prune(entities: Entities): void {
    this.set(
      [...this.edges].filter((id) => entities.edges.has(id)),
      [...this.faces].filter((id) => entities.faces.has(id)),
      [...this.groups].filter((id) => entities.groups.has(id)),
      [...this.instances].filter((id) => entities.instances.has(id)),
      [...this.sections].filter((id) => entities.sections.has(id)),
    );
  }

  private replace(target: Set<number>, next: Set<number>): void {
    target.clear();
    for (const id of next) target.add(id);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}

function sameSet(a: Set<number>, b: Set<number>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}
