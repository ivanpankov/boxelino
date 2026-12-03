import { Matrix4 } from 'three';
import type { Edge } from '../Edge';
import { Entities } from '../Entities';
import type { Face } from '../Face';
import type { ComponentInstance } from '../Group';
import { restore, snapshot } from '../serialize';
import { moveInto, releaseContents } from './group';

/**
 * True when placing an instance of `definitionId` in `container` would make a component
 * contain itself, directly or through other components.
 */
export function wouldCycle(container: Entities, definitionId: number): boolean {
  const registry = container.registry;
  const start = registry.definitions.get(definitionId);
  if (!start) return false;
  const seen = new Set<Entities>();
  const reaches = (entities: Entities): boolean => {
    if (entities === container) return true;
    if (seen.has(entities)) return false;
    seen.add(entities);
    for (const group of entities.groups.values()) if (reaches(group.entities)) return true;
    for (const instance of entities.instances.values()) {
      const definition = registry.definitions.get(instance.definition);
      if (definition && reaches(definition.entities)) return true;
    }
    return false;
  };
  return reaches(start.entities);
}

/** Makes a component from the selection: a definition holding it, and one instance in its place. */
export function makeComponent(
  entities: Entities,
  edges: Iterable<Edge>,
  faces: Iterable<Face>,
  name = 'Component',
  groups: Iterable<number> = [],
  instances: Iterable<number> = [],
): ComponentInstance | null {
  const definition = entities.addDefinition(name);
  if (!moveInto(entities, definition.entities, edges, faces, groups, instances)) {
    entities.removeDefinition(definition.id);
    return null;
  }
  return entities.addInstance(definition.id, new Matrix4(), name);
}

/** Places another instance of an existing definition. Null when it would nest a component in itself. */
export function placeInstance(
  entities: Entities,
  definitionId: number,
  transform: Matrix4,
  name?: string,
): ComponentInstance | null {
  const definition = entities.registry.definitions.get(definitionId);
  if (!definition || wouldCycle(entities, definitionId)) return null;
  return entities.addInstance(definitionId, transform, name ?? definition.name);
}

/** How many instances use a definition, anywhere in the model. */
export function instanceCount(root: Entities, definitionId: number): number {
  const registry = root.registry;
  const seen = new Set<Entities>();
  const count = (entities: Entities): number => {
    if (seen.has(entities)) return 0;
    seen.add(entities);
    let n = 0;
    for (const group of entities.groups.values()) n += count(group.entities);
    for (const instance of entities.instances.values()) {
      if (instance.definition === definitionId) n++;
      const definition = registry.definitions.get(instance.definition);
      if (definition) n += count(definition.entities);
    }
    return n;
  };
  return count(root);
}

/**
 * Gives one instance its own copy of the definition, so editing it no longer changes the
 * others. Returns the new definition's id, or null when the instance already has the
 * definition to itself (or does not exist).
 */
export function makeUnique(root: Entities, entities: Entities, instanceId: number): number | null {
  const instance = entities.instances.get(instanceId);
  const definition = instance && entities.registry.definitions.get(instance.definition);
  if (!instance || !definition || instanceCount(root, definition.id) < 2) return null;
  const copy = entities.addDefinition(`${definition.name}#`);
  restore(copy.entities, snapshot(definition.entities));
  // The copy's contents hold nested instances by definition id, which are shared on purpose.
  entities.renameDefinition(copy.id, `${definition.name}#${copy.id}`);
  entities.updateInstance(instanceId, { definition: copy.id });
  return copy.id;
}

/** Replaces an instance with its geometry (sticking to what is there), in the instance's place. */
export function explodeInstance(entities: Entities, instanceId: number): void {
  const instance = entities.instances.get(instanceId);
  const definition = instance && entities.registry.definitions.get(instance.definition);
  if (!instance || !definition) return;
  releaseContents(entities, definition.entities, instance.transform, true);
  entities.removeInstance(instanceId);
}
