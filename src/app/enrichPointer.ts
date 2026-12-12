import type { ToolPointerEvent } from '../input/types';
import type { InferenceEngine } from '../render/InferenceEngine';
import type { Picker } from '../render/Picker';
import type { Tool } from '../tools/Tool';

/**
 * Adds what a tool asked for to a pointer event: a pick result when it declares a
 * `pickFilter`, and an inference result when it also returns an `inferenceContext`.
 */
export function enrichPointer(
  tool: Tool,
  e: ToolPointerEvent,
  picker: Picker,
  inference: InferenceEngine,
): ToolPointerEvent {
  if (!tool.pickFilter) return e;
  const pick = picker.pick(e.x, e.y, e.thresholds.pickRadius, tool.pickFilter);
  const ctx = tool.inferenceContext?.();
  const result = ctx
    ? inference.infer(pick, e.x, e.y, ctx, {
        radius: e.thresholds.pickRadius,
        lockHeld: e.modifiers.lockInference,
        free: e.modifiers.noSnap,
        time: e.time,
      })
    : null;
  // A corner snapped from outside the vertex pick radius is picked all the same, for a tool that
  // picks vertices: it sees what it would with the pointer on the corner.
  const vertex = tool.pickFilter.vertices ? result?.vertex : undefined;
  return {
    ...e,
    pick: vertex ? { kind: 'vertex', vertex, point: vertex.position.clone(), faceHit: pick.faceHit } : pick,
    inference: result,
  };
}
