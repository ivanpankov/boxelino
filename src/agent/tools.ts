import { MAX_CUTS } from '../core/ops/loopCut';
import type { ViewPreset } from '../render/CameraController';
import {
  type ArrayOptions,
  type CapturedImage,
  type EntityKind,
  type ModelApi,
  type Target,
  ToolError,
  type Vec3,
} from './ModelApi';
import { type JsonSchema, validate } from './validate';

/**
 * One agent tool: a name, a description for the model, a JSON Schema for its input, and a handler.
 * Nothing here depends on the DOM or on an AI SDK, so the in-app assistant, the tests and a future
 * MCP bridge all use exactly this list.
 */
export interface AgentTool {
  readonly name: string;
  readonly description: string;
  readonly input_schema: JsonSchema & { type: 'object' };
  /** Runs with input that has already passed `validate`. */
  run(api: ModelApi, input: Record<string, unknown>): unknown;
}

/** What a tool call gives back. `image` is set by the capture tool. */
export type ToolResult = { ok: true; value: unknown; image?: CapturedImage } | { ok: false; error: string };

// ---------------------------------------------------------------- schema helpers

const object = (properties: Record<string, JsonSchema>, required: string[] = []) =>
  ({ type: 'object', properties, required, additionalProperties: false }) as const;
const number = (description: string, limits: Pick<JsonSchema, 'minimum' | 'maximum'> = {}): JsonSchema => ({
  type: 'number',
  description,
  ...limits,
});
const integer = (description: string, minimum: number, maximum: number): JsonSchema => ({
  type: 'integer',
  description,
  minimum,
  maximum,
});
const string = (description: string, values?: readonly string[]): JsonSchema => ({
  type: 'string',
  description,
  ...(values && { enum: values }),
});
const boolean = (description: string): JsonSchema => ({ type: 'boolean', description });
const vector = (description: string): JsonSchema => ({
  type: 'array',
  description: `${description} [x, y, z]`,
  items: { type: 'number' },
  minItems: 3,
  maxItems: 3,
});
const ids = (description: string): JsonSchema => ({
  type: 'array',
  description,
  items: { type: 'integer', minimum: 0 },
});
const id = (description: string): JsonSchema => ({ type: 'integer', description, minimum: 0 });

/** The entities a modifying tool acts on. At least one must be given. */
const TARGET: Record<string, JsonSchema> = {
  faces: ids('Face ids'),
  edges: ids('Edge ids'),
  groups: ids('Group ids'),
  instances: ids('Component instance ids'),
  connected_to_face: id('Also act on every face and edge connected to this face: the whole solid it belongs to'),
};

const ARRAY: Record<string, JsonSchema> = {
  copy: boolean('Place a transformed copy and keep the original'),
  copies: integer('With copy: how many copies, each one step further (an array)', 1, 1000),
  divide: boolean('With copies: spread the copies between the original and the full move instead of beyond it'),
};

const VIEWS: readonly ViewPreset[] = ['iso', 'top', 'front', 'right', 'back', 'left', 'bottom'];
const KINDS: readonly EntityKind[] = ['faces', 'edges', 'groups', 'instances', 'materials'];

const targetOf = (input: Record<string, unknown>): Target => ({
  faces: input.faces as number[] | undefined,
  edges: input.edges as number[] | undefined,
  groups: input.groups as number[] | undefined,
  instances: input.instances as number[] | undefined,
  connected_to_face: input.connected_to_face as number | undefined,
});
const arrayOf = (input: Record<string, unknown>): ArrayOptions => ({
  copy: input.copy as boolean | undefined,
  copies: input.copies as number | undefined,
  divide: input.divide as boolean | undefined,
});

const EDIT_REPORT =
  'Returns the ids of the faces, edges, groups and instances created and removed; each created face comes with its normal, centre and area.';

// ---------------------------------------------------------------- the tools

/** Every agent tool, in a fixed order. */
const SWEEP_DESCRIPTION = `Sweeps a profile face along a chain of connected edges (a path), like a moulding or a pipe. The profile must touch the start of the path and stand roughly perpendicular to it. ${EDIT_REPORT}`;
const SWEEP_SCHEMA = object(
  {
    profile: id('The profile face'),
    path: { ...ids('The path edges, connected end to end'), minItems: 1 },
  },
  ['profile', 'path'],
);
const runSweep = (api: ModelApi, i: Record<string, unknown>) => api.sweep(i.profile as number, i.path as number[]);

export const AGENT_TOOLS: readonly AgentTool[] = [
  // Reading
  {
    name: 'get_model_summary',
    description:
      'Summarises the container being edited: counts of faces, edges, groups, instances and materials, its overall bounds (mm), the edit context, the display unit and how many entities are selected.',
    input_schema: object({}),
    run: (api) => api.summary(),
  },
  {
    name: 'list_entities',
    description:
      'Lists faces (id, normal, centre, area, materials), edges (id, ends), groups and component instances (id, name, bounds, material) or materials (id, name, colour, opacity, and for a textured one its texture id, group, size and turn) of the container being edited, a page at a time.',
    input_schema: object(
      {
        kind: string('What to list', KINDS),
        offset: integer('How many items to skip', 0, 1_000_000),
        limit: integer('How many items at most (default 200)', 1, 200),
      },
      ['kind'],
    ),
    run: (api, i) => api.list(i.kind as EntityKind, i.offset as number | undefined, i.limit as number | undefined),
  },
  {
    name: 'list_textures',
    description:
      "Lists the person's own Textures, in the order the Materials panel shows them: for each its id (use it, or its name, with create_material), name, group, the size of one repeat (width and height in mm), whether it is turned and its average colour. The list is the person's and differs from one person to the next, so read it before choosing a texture. It does not change the model or the list.",
    input_schema: object({}),
    run: (api) => api.listTextures(),
  },
  {
    name: 'get_selection',
    description: 'Returns the ids of the selected faces, edges, groups, instances and section planes.',
    input_schema: object({}),
    run: (api) => api.selection(),
  },
  {
    name: 'find_faces',
    description:
      'Finds faces of the container being edited that point along a direction and/or lie nearest to a point, nearest first. Use it to pick the face to push, paint or build on.',
    input_schema: object({
      normal: vector('Direction the faces should point, e.g. [0, 0, 1] for faces facing up'),
      tolerance_degrees: number('How far a face normal may be from that direction (default 1)', {
        minimum: 0,
        maximum: 180,
      }),
      near: vector('Sort by distance from this point (mm)'),
      max: integer('How many faces at most (default 20)', 1, 200),
    }),
    run: (api, i) =>
      api.findFaces({
        normal: i.normal as Vec3 | undefined,
        toleranceDegrees: i.tolerance_degrees as number | undefined,
        near: i.near as Vec3 | undefined,
        max: i.max as number | undefined,
      }),
  },

  // Drawing
  {
    name: 'draw_lines',
    description: `Draws straight edges through the points, in order (closed: back to the first). Edges stick to the geometry they touch, and closed loops in one plane become faces. ${EDIT_REPORT}`,
    input_schema: object(
      {
        points: { type: 'array', description: 'The points (mm)', items: vector('A point'), minItems: 2 },
        closed: boolean('Join the last point back to the first'),
      },
      ['points'],
    ),
    run: (api, i) => api.drawLines(i.points as Vec3[], i.closed as boolean | undefined),
  },
  {
    name: 'draw_rectangle',
    description: `Draws a rectangle from a corner and two perpendicular side vectors; it becomes a face. For a box, draw a rectangle and push_pull its face. ${EDIT_REPORT}`,
    input_schema: object(
      {
        corner: vector('One corner (mm)'),
        side_a: vector('The first side, from the corner (mm), e.g. [1000, 0, 0]'),
        side_b: vector('The second side, from the corner, perpendicular to the first (mm), e.g. [0, 500, 0]'),
      },
      ['corner', 'side_a', 'side_b'],
    ),
    run: (api, i) => api.drawRectangle(i.corner as Vec3, i.side_a as Vec3, i.side_b as Vec3),
  },
  {
    name: 'draw_circle',
    description: `Draws a circle (a regular polygon of segments that selects as one curve) that becomes a face. Push_pull it for a cylinder. ${EDIT_REPORT}`,
    input_schema: object(
      {
        center: vector('Centre (mm)'),
        normal: vector('Direction the circle faces, e.g. [0, 0, 1] on the ground'),
        radius: number('Radius (mm)', { minimum: 0 }),
        segments: integer('Number of segments (default from Preferences)', 3, 999),
      },
      ['center', 'normal', 'radius'],
    ),
    run: (api, i) =>
      api.drawCircle(i.center as Vec3, i.normal as Vec3, i.radius as number, i.segments as number | undefined),
  },
  {
    name: 'draw_polygon',
    description: `Draws a regular polygon with the given number of sides; it becomes a face. ${EDIT_REPORT}`,
    input_schema: object(
      {
        center: vector('Centre (mm)'),
        normal: vector('Direction the polygon faces'),
        radius: number('Distance from the centre to each corner (mm)', { minimum: 0 }),
        sides: integer('Number of sides (default from Preferences)', 3, 999),
      },
      ['center', 'normal', 'radius'],
    ),
    run: (api, i) =>
      api.drawPolygon(i.center as Vec3, i.normal as Vec3, i.radius as number, i.sides as number | undefined),
  },
  {
    name: 'draw_arc',
    description: `Draws an arc about a centre, from a start point, turning by an angle counter-clockwise about the normal. ${EDIT_REPORT}`,
    input_schema: object(
      {
        center: vector('Centre (mm)'),
        start: vector('Start point, in the plane through the centre perpendicular to the normal (mm)'),
        angle_degrees: number('Angle to turn, counter-clockwise about the normal (negative: clockwise)', {
          minimum: -360,
          maximum: 360,
        }),
        normal: vector('Axis of the arc'),
        segments: integer('Number of segments (default from Preferences)', 1, 999),
      },
      ['center', 'start', 'angle_degrees', 'normal'],
    ),
    run: (api, i) =>
      api.drawArc(
        i.center as Vec3,
        i.start as Vec3,
        i.angle_degrees as number,
        i.normal as Vec3,
        i.segments as number | undefined,
      ),
  },

  // Modifying
  {
    name: 'push_pull',
    description: `Pushes or pulls a face along its normal by a distance (mm): positive along the normal, negative into the solid. A flat face becomes a solid; a face of a solid moves, extending the walls around it. Pushed into a solid exactly to its far face it cuts an opening; past it, the rest becomes a block in a new group beyond the opening. ${EDIT_REPORT}`,
    input_schema: object(
      {
        face: id('The face to push or pull'),
        distance: number('Distance along the face normal (mm)'),
        keep_original: boolean('Keep the face where it is and build a new face at the distance'),
      },
      ['face', 'distance'],
    ),
    run: (api, i) => api.pushPull(i.face as number, i.distance as number, i.keep_original as boolean | undefined),
  },
  {
    name: 'offset',
    description: `Draws a copy of a face's outline at a distance on the face: negative inside (making an inner face and a ring), positive outside. ${EDIT_REPORT}`,
    input_schema: object(
      {
        face: id('The face whose outline to offset'),
        distance: number('Offset distance (mm): negative shrinks, positive grows'),
      },
      ['face', 'distance'],
    ),
    run: (api, i) => api.offset(i.face as number, i.distance as number),
  },
  {
    name: 'sweep',
    description: SWEEP_DESCRIPTION,
    input_schema: SWEEP_SCHEMA,
    run: runSweep,
  },
  {
    name: 'move',
    description: `Moves (or copies) entities by a vector (mm). Loose edges and faces stretch the geometry they are joined to; group them first to move them as one object. ${EDIT_REPORT}`,
    input_schema: object({ ...TARGET, vector: vector('How far to move (mm)'), ...ARRAY }, ['vector']),
    run: (api, i) => api.move(targetOf(i), i.vector as Vec3, arrayOf(i)),
  },
  {
    name: 'rotate',
    description: `Rotates (or copies around) entities by an angle about an axis through a point. ${EDIT_REPORT}`,
    input_schema: object(
      {
        ...TARGET,
        origin: vector('A point on the axis (mm)'),
        axis: vector('Axis direction, e.g. [0, 0, 1]'),
        angle_degrees: number('Angle, counter-clockwise about the axis', { minimum: -3600, maximum: 3600 }),
        ...ARRAY,
      },
      ['origin', 'axis', 'angle_degrees'],
    ),
    run: (api, i) => api.rotate(targetOf(i), i.origin as Vec3, i.axis as Vec3, i.angle_degrees as number, arrayOf(i)),
  },
  {
    name: 'scale',
    description: `Scales entities by factors along X, Y and Z, keeping a point fixed. ${EDIT_REPORT}`,
    input_schema: object(
      {
        ...TARGET,
        origin: vector('The point that stays where it is (mm)'),
        factors: vector('Scale factors along X, Y and Z, e.g. [1, 1, 2] to double the height'),
      },
      ['origin', 'factors'],
    ),
    run: (api, i) => api.scale(targetOf(i), i.origin as Vec3, i.factors as Vec3),
  },
  {
    name: 'fillet',
    description: `Rounds edges, or a corner of a flat face, with an arc of a radius (mm); with segments 1 it bevels instead (a chamfer). Give either edges (ids of edges that each join two flat faces of a solid, inside or outside; edges in a straight run between the same two faces are rounded whole) or a face and a corner (a point at one of that face's corners, for a flat face such as a rectangle), not both. Several edges are rounded together with mitred corners, but not three edges at one corner. A radius the faces cannot take is reduced and the reply says so; edges that are soft, part of a circle or arc, or end where no other face meets them are refused with the reason. ${EDIT_REPORT}`,
    input_schema: object(
      {
        edges: { ...ids('Ids of the edges to round'), minItems: 1 },
        face: id('With corner: the flat face whose corner to round'),
        corner: vector('With face: a point at one of the face’s corners (mm), within 1 mm'),
        radius: number('Radius of the arc (mm)'),
        segments: integer('Number of flat strips in the arc, 1 for a chamfer (default 8)', 1, 99),
      },
      ['radius'],
    ),
    run: (api, i) =>
      api.fillet({
        edges: i.edges as number[] | undefined,
        face: i.face as number | undefined,
        corner: i.corner as Vec3 | undefined,
        radius: i.radius as number,
        segments: i.segments as number | undefined,
      }),
  },
  {
    name: 'loop_cut',
    description: `Cuts a loop around a solid or a surface from one edge, as the Loop Cut tool does: across each four-sided face to the opposite side, over rounded and bevelled edges, until the cut closes or reaches a face that does not have four sides. Give a point on the edge where the cut goes, or a number of evenly spaced cuts, not both; with neither, one cut is made in the middle. A point too near a corner is moved and the reply says where the cut was made. The reply says for each cut whether it closed into a loop. ${EDIT_REPORT}`,
    input_schema: object(
      {
        edge: id('The edge to start from, which the cut crosses'),
        point: vector('A point on that edge (mm), within 1 mm, where the cut goes'),
        cuts: integer('How many evenly spaced cuts', 1, MAX_CUTS),
      },
      ['edge'],
    ),
    run: (api, i) =>
      api.loopCut({
        edge: i.edge as number,
        point: i.point as Vec3 | undefined,
        cuts: i.cuts as number | undefined,
      }),
  },
  {
    name: 'erase',
    description: `Erases entities. Erasing an edge also removes the faces it bounds; erasing a face keeps its edges. ${EDIT_REPORT}`,
    input_schema: object(TARGET),
    run: (api, i) => api.erase(targetOf(i)),
  },

  // Organising
  {
    name: 'make_group',
    description: `Makes a named group of entities. Grouped geometry no longer sticks to anything outside it, so group each finished part before building the next one against it. ${EDIT_REPORT}`,
    input_schema: object({ ...TARGET, name: string('Group name, e.g. "Leg"') }),
    run: (api, i) => api.makeGroup(targetOf(i), i.name as string | undefined),
  },
  {
    name: 'make_component',
    description: `Makes a named component of entities: a definition plus one instance. Copies of an instance share the definition, so editing one changes all. ${EDIT_REPORT}`,
    input_schema: object({ ...TARGET, name: string('Component name') }),
    run: (api, i) => api.makeComponent(targetOf(i), i.name as string | undefined),
  },
  {
    name: 'explode',
    description: `Explodes groups and component instances: their contents go back into the container being edited. ${EDIT_REPORT}`,
    input_schema: object({ groups: ids('Group ids'), instances: ids('Component instance ids') }),
    run: (api, i) => api.explode(i.groups as number[] | undefined, i.instances as number[] | undefined),
  },
  {
    name: 'rename',
    description: 'Renames a group or a component instance.',
    input_schema: object(
      {
        kind: string('What to rename', ['group', 'instance']),
        id: id('Its id'),
        name: string('The new name'),
      },
      ['kind', 'id', 'name'],
    ),
    run: (api, i) => api.rename(i.kind as 'group' | 'instance', i.id as number, i.name as string),
  },
  {
    name: 'enter_context',
    description:
      'Opens a group or component instance for editing, as double-clicking does. Ids in later calls then refer to its contents. Returns the new summary.',
    input_schema: object({ id: id('Group or component instance id') }, ['id']),
    run: (api, i) => api.enterContext(i.id as number),
  },
  {
    name: 'leave_context',
    description: 'Closes the group or component being edited and goes up one level. Returns the new summary.',
    input_schema: object({}),
    run: (api) => api.leaveContext(),
  },

  // Materials
  {
    name: 'create_material',
    description:
      "Creates a material and returns its id (or the id of the material that already has that name). Give a colour, or a texture of the person's list from list_textures, by id or by name (the colour then defaults to the texture's own, white unless the person tinted it, so the texture shows as it is; any other colour tints it). A texture can have the size of one repeat in mm and a quarter turn; otherwise it has the size and turn of the list. Paint the material with paint afterwards.",
    input_schema: object(
      {
        name: string('Material name, e.g. "Oak floor"'),
        color: string('Colour as #rrggbb, e.g. "#b5835a". Required without a texture'),
        opacity: number('1 is opaque, 0 fully transparent (default 1)', { minimum: 0, maximum: 1 }),
        texture: string(
          'A texture of the list from list_textures: its id, or its name when only one has it, e.g. "Oak"',
        ),
        texture_width: number("Width of one repeat of the texture in mm (default: the list's)"),
        texture_height: number("Height of one repeat of the texture in mm (default: the list's)"),
        texture_turned: boolean(
          "Turn the texture a quarter turn (90 degrees); false makes it unturned (default: the list's)",
        ),
      },
      ['name'],
    ),
    run: (api, i) =>
      api.createMaterial(i.name as string, i.color as string | undefined, i.opacity as number | undefined, {
        pattern: i.texture as string | undefined,
        width: i.texture_width as number | undefined,
        height: i.texture_height as number | undefined,
        turned: i.texture_turned as boolean | undefined,
      }),
  },
  {
    name: 'paint',
    description: `Paints a material on faces (front, back or both sides) and on groups and instances (their unpainted faces show it; faces inside that have their own material keep it, unless repaint_contents is set). ${EDIT_REPORT}`,
    input_schema: object(
      {
        material: string('Material id, from create_material or list_entities'),
        ...TARGET,
        side: string('Which side of the faces (default front)', ['front', 'back', 'both']),
        repaint_contents: boolean(
          'For groups: also remove the material of every face and group inside, so all of the group shows the new material (default false: faces with their own material keep it). No effect on faces and component instances',
        ),
      },
      ['material'],
    ),
    run: (api, i) =>
      api.paint(
        i.material as string,
        targetOf(i),
        i.side as 'front' | 'back' | 'both' | undefined,
        i.repaint_contents === true,
      ),
  },

  // View
  {
    name: 'set_view',
    description: 'Sets a standard view and/or zooms so the whole model fits. Does not change the model.',
    input_schema: object({
      view: string('Standard view', VIEWS),
      zoom_extents: boolean('Zoom so the whole model fits'),
    }),
    run: (api, i) => api.setView(i.view as ViewPreset | undefined, i.zoom_extents as boolean | undefined),
  },
  {
    name: 'capture_view',
    description:
      'Returns a picture of the viewport as the person sees it, to check the result. Set a view first if needed. Use it at checkpoints, not after every step.',
    input_schema: object({}),
    run: async (api) => ({ captured: true, image: await api.capture() }),
  },
];

/**
 * The text a host sends back for a result: the value as JSON, or the error message. The in-app
 * chat and the MCP bridge both use it, so Claude reads the same text from either (an image, when
 * there is one, goes beside it as its own block).
 */
export function resultText(result: ToolResult): string {
  return result.ok ? JSON.stringify(result.value) : result.error;
}

const BY_NAME = new Map(AGENT_TOOLS.map((tool) => [tool.name, tool]));

/**
 * Runs a tool by name: checks the input against its schema, runs it, and turns every mistake into
 * an error result. Never throws for a tool's own failure; a bug in our code still surfaces as an error
 * result with its message.
 */
export async function runTool(api: ModelApi, name: string, input: unknown): Promise<ToolResult> {
  const tool = BY_NAME.get(name);
  if (!tool) return { ok: false, error: `There is no tool called ${name}` };
  const problem = validate(tool.input_schema, input ?? {});
  if (problem) return { ok: false, error: problem };
  try {
    const value = await tool.run(api, (input ?? {}) as Record<string, unknown>);
    if (value && typeof value === 'object' && 'image' in value) {
      const { image, ...rest } = value as { image: CapturedImage };
      return { ok: true, value: rest, image };
    }
    return { ok: true, value };
  } catch (error) {
    if (error instanceof ToolError) return { ok: false, error: error.message };
    return { ok: false, error: `Internal error: ${error instanceof Error ? error.message : String(error)}` };
  }
}
