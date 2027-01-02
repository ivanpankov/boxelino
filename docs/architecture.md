# Boxelino — Architecture

How Boxelino is built: the technical reference for working on the code. What the app does for the person using it is described in the [user guide](https://boxelino.com/), whose pages are in [guide/](../guide/index.md).

## Vision and non-goals

You draw flat shapes on the ground or on existing surfaces, then pull them into 3D. There is no history tree and no sketch mode: you work directly on edges and faces, type exact values at any moment, and let snapping ("inference") do most of the precision work.

Non-goals for v1: parametric history, NURBS and curved solids, real-time collaboration and photoreal rendering. A desktop app (Electron) came after v1. Touch and tablet support is not built yet.

## Tech stack

| Concern | Choice |
|---------|--------|
| Build / dev server | Vite (Rolldown) |
| Language | TypeScript (strict) |
| Rendering | three.js (rendering, picking and math classes only) |
| Picking acceleration | `three-mesh-bvh` on face chunks |
| Tests | Vitest in Node (no DOM) |
| UI | Plain DOM + CSS. Panels draw plain-data view models (`ui/panels/viewModels.ts`). |
| Triangulation | earcut through `THREE.ShapeUtils.triangulateShape` (`core/ops/triangulate.ts`) |
| Export | Hand-written STL, OBJ and GLB writers. three's exporters need `FileReader` and cannot be tested in Node. |
| Import | Hand-written STL, OBJ, GLB/glTF, DXF, 3DS and FBX readers (three's loaders return scene objects and need the DOM). `fflate` inflates FBX's compressed arrays. |

## Layers

```
┌──────────────────── UI (DOM) ─────────────────────┐
│ Menu bar · Top bar · Toolbar · Panels · Status/VCB│
└───────────────┬───────────────────────────────────┘
                │ tool activation, VCB text, actions
┌───────────────▼──────────┐     ┌──────────────────┐
│ ToolManager → active Tool│────►│ InferenceEngine  │
└───────────────┬──────────┘     └────────┬─────────┘
                │ history.run(op)         │ uses
┌───────────────▼──────────┐     ┌────────▼─────────┐
│ History (DiffCommand)    │     │ Picker           │
└───────────────┬──────────┘     └────────┬─────────┘
                │ apply                   │ reads
┌───────────────▼─────────────────────────▼─────────┐
│ Model — geometry kernel (pure TS, src/core)       │
└───────────────┬───────────────────────────────────┘
                │ ChangeSet per container
┌───────────────▼───────────────────────────────────┐
│ ModelRenderer (three scene) · Viewport · Overlay  │
└───────────────────────────────────────────────────┘
```

Rules:

- Tools never mutate the model while previewing. They draw previews in the overlay, or as live edit previews (see Rendering), and commit through `history.run(label, op)`.
- The renderer only reacts to model change events and to what tools hand it through `ctx.preview`. It never reads tool state.
- Render on demand (on change, camera move or hover), not every frame.
- Only `InputManager` reads DOM input; only `src/io/platform/` touches files and storage. Both boundaries are enforced by tests (`tests/input.test.ts`, `tests/platform.test.ts`). For pointer, wheel and key events the input test also allows interface chrome with its own input: the view cube, the menu bar, the assistant pane, the dock's width handle and the Outliner (dragging its rows, and Escape to cancel).
- The kernel never imports three scene objects, only math classes.

## Folder layout

```
src/
  main.ts            bootstrap (sets Z-up before anything is created)
  agent/             agent tools: ModelApi (the model for an AI agent), tools (the registry and
                     runTool), validate (the JSON Schema subset tool inputs are checked against);
                     the in-app chat (ChatSession, streamers, systemPrompt); the bridge's
                     protocol and the tab's client (bridgeProtocol, bridgeClient)
  app/               App (wiring), EntitySet (selection, hover), enrichPointer,
                     Document (file, dirty state), Autosave, PaintState, Scenes, Preferences,
                     edits (id-based Erase, Make Group/Component, Explode, Make Unique),
                     AssistantSettings, ToolbarLayout (the palette's hidden tools),
                     bridgeRunner (Claude Code's calls on the open tab)
  core/              geometry kernel: Model, Entities, Vertex, Edge, Face, Curve, Guide,
                     Annotation, Group (groups, instances, definitions, tags, Registry),
                     Material, Section, Scene, SpatialHash, geometry, tolerance, serialize
    ops/             addEdge, findFaces, regions, splitEdge, erase, cleanup, edgeFlags,
                     addPolyline, fillShape, pushPull, reverseFace, mergeCoplanar, refitPlane,
                     transform, transformCurve, autoFold, copy, insertGeometry, offset,
                     fillet, filletMath, filletCorner, faceSides, loopCut, sweep, group, component, moveNode, paint, query, triangulate, section, smooth
  commands/          Command (DiffCommand, CompoundCommand, SnapshotCommand), History
  input/             InputManager, Keymap, ModifierTracker, CtrlTap, thresholds, vcbKeys, types
  render/            Viewport, CameraController, ModelRenderer, ContainerGeometry, Overlay,
                     Picker, InferenceEngine, inferenceMath, Grid, Axes, Background,
                     SunLight, sun, Style, SectionCuts, thickLines
  tools/             Tool, ToolManager and one file per tool; ShapeTool, CircleLikeTool,
                     drawingPlane, arcMath, transformUtils
  ui/                Toolbar, ViewBar, ViewCube, MenuBar, MeasurementsBox, StatusBar, Dialog,
                     ExportDialog, ProgressDialog, AnnotationLabels, SceneTabs, ShortcutEditor,
                     ToolbarDialog, PreferencesDialog, HelpDialogs, icons, DockResize, panels/
  textures/          generated textures: noise, patterns/ (nine generators), catalogue (the 26
                     built-in textures, their groups, default sizes and average colours,
                     `generate`), starter.boxe (the starter set)
  units/             units, parse, UnitSettings
  io/                format (.boxe files), fileTypes, meshExport, exportModel, importModel,
                     export/ (STL, OBJ, GLB), import/ (parseStl, parseObj, parseGltf, parseDxf,
                     parse3ds, fbxContainer, parseFbx, prepare, soup),
                     platform/ (Platform, select, WebPlatform, DesktopPlatform, DesktopHost,
                     desktopBridge, electronHost, MemoryPlatform)
tests/               one file per area; helpers.ts has the World test harness
bench/               benchmark scenes and runner (npm run bench)
electron/            the desktop shell: main process, preload bridge, path allowlist
mcp-bridge/          the MCP server Claude Code starts through .mcp.json (index.mjs, bridge.ts)
```

`Picker` and `InferenceEngine` live in `render/` because they need the camera and the render meshes. They hold no DOM input code.

## Kernel data model

The model is non-manifold: an edge can have any number of faces, so the kernel uses a general graph rather than a half-edge structure.

```ts
Vertex   { id, position: Vector3, edges: Set<Edge> }
Edge     { id, start, end, faces: Set<Face>, soft, hidden, curveId? }
Face     { id, outer: Vertex[], inner: Vertex[][], normal, frontMaterial?, backMaterial? }
Curve    { id, kind: 'circle' | 'arc' | 'polygon', center, normal, radius }
Guide    { id, kind: 'line' | 'point', … }
Dimension, TextNote                       // plain data with vertex / edge-midpoint / free anchors
Group    { id, entities, transform, name, tag?, hidden, locked, material? }
ComponentInstance   { id, definition, transform, name, tag?, hidden, locked, material? }
ComponentDefinition { id, name, entities }                       // in the registry
Registry { definitions, tags, materials, nextId, nextMaterial, root, session }
Material { id, name, color, opacity, group?, texture? }                   // texture: a library pattern (drawn) or an image (stored, not drawn)
Texture  PatternTexture { pattern, width, height, turned? } | ImageTexture { image, width, height }
Entities { vertices, edges, faces, curves, guides, dimensions, notes, groups, instances }
Model    { root, registry, activeContext, activeEntities, activeTransform, space }
```

- Ids are numbers unique within one `Entities` container, stable across undo and redo. Material ids are strings (`m1`, …) that are never reused.
- Loops are plain vertex arrays. The outer loop is counter-clockwise about `normal`, holes are clockwise, and an outer loop may visit a vertex twice where an island touches it at a corner. There is no stored plane: it comes from `normal` and the first vertex.
- `Entities` is the only place that changes links between entities, and it records every change in a `ChangeSet` that names its container.
- Face detection is a region rebuild (`ops/regions.ts`). On any edit it gathers the coplanar sub-graph inside the affected footprint, traces every directed edge once into bounded regions, and nests holes by direct geometric containment.
- Kernel lookups go through `SpatialHash`, so they stay local.

## Undo

`History.run(label, op, path?)` wraps the op in a `DiffCommand`. A command opens a tracking session on the registry. Every container it changes joins that session, and the command keeps one plain-data diff (before and after state of the touched entities) per container. Undo and redo apply only those states, and work after the edit context changes. `replaceLast` undoes the last command and runs a new one in its place. This is how "typed value right after an operation" works. `SnapshotCommand` remains for tests.

`History.record` is `run` that returns the step's change sets (null when nothing changed), so a caller can tell what was created. `History.beginMerge(label)` returns a handle whose recorded steps become one `CompoundCommand` when it commits (one undo step for a whole assistant turn), or are undone when it aborts. While a merge is open, the history's own `run`, `replaceLast`, `execute`, `undo` and `redo` do nothing and `canUndo`/`canRedo` are false; `clear()` closes it.

## Fillet and chamfer

`core/ops/fillet.ts` rounds edges that join two planar faces, `filletCorner.ts` rounds a corner of one flat face, and `filletMath.ts` holds the pure maths. Both ops are plan, then apply: `planFillet` and `planCorner` work out every new vertex, face and removal from the model without changing it, and return either a plan or a refusal reason; `applyFillet` and `applyCorner` then make the change through `Entities`. A refusal therefore leaves the model untouched. The radius is clamped by bisection to the largest the plan accepts, and the plan says what it used, so a tool can tell the user the radius was reduced. A chamfer is the same op with one segment.

- **The wedge.** Where two faces meet at an angle θ (the angle of the wedge they enclose, convex or concave alike), an arc of radius `r` touches each face at a distance `t = r / tan(θ/2)` from the edge, and its centre lies `r / sin(θ/2)` from it. The strip's normal points out of the solid when `nA · uB < 0`. Wedges close to flat or to a knife edge are refused (`FLAT_WEDGE`, `SHARP_WEDGE`).
- **Runs.** Edges in a straight line between the same two faces, including those a line across a face split, are grown into one run and rounded whole.
- **Rails and strips.** The arc is `n` parallel rails, each a line through one arc point. A station is where a rail meets a vertex's plane, so every strip quad is planar. Each rail is cut at its two ends by what the run meets there: a vertex of valence 3 (`end1`, the rails stop on the third face), two runs meeting at a corner (`end2`, cut by the mitre plane with normal `d1 − d2`, after checking that the two sets of rails are symmetric about it), or a vertex inside a run that has one extra edge in each face (`through`). Three runs at one corner, runs at different angles and open ends are refused.
- **Flags.** Edges between strips are soft, so the arc shades smoothly. The seam between a strip and a cut-back face is hidden, so the flat face keeps its shading, while the arc on an end face stays visible. Mitre edges are soft when there is more than one strip. Where visible lines from both faces meet the edge at one point, the edges joining them over the strips are visible, so the line stays drawn all the way across. A strip takes the front and back material of the face it lies nearer. Edges at a replaced vertex are re-made with their flags and `curveId` copied. Polygon curves that a fillet touches are dissolved, and edges of circles and arcs are refused.
- **Corner.** An arc tangent to both edges of a flat face's corner, added as an `arc` curve with `n ≥ 2`; with one segment it is a plain edge.
- **The tool** (`tools/FilletTool.ts`, key `I`) previews with the plan's outline and never touches the model until it commits as one "Fillet" step through `History.run`; a typed radius right afterwards uses `replaceLast`. It picks vertices and edges. **The agent tool** `fillet` (`ModelApi.fillet`) runs the same plan and apply, with either `edges` or `face` and `corner`.

## Loop cut

`core/ops/loopCut.ts` cuts across four-sided faces, from one edge to the opposite side of each face, until the cut closes or has to stop. Like the fillet ops it is plan, then apply: a refusal gives its reason and leaves the model untouched. The tool and the agents share it.

- **Sides of a face.** Faces are polygons with any number of corners, so `core/ops/faceSides.ts` works out which are four-sided. It joins edges that go straight on into sides, so a point left on a side is no corner. A face with four such sides is four-sided whatever its edges are: a box with edges softened by hand is still a box. Otherwise it looks for rounded or bevelled corners, made of sides whose edges belong to one `arc` curve, or that end a strip (in the face on the other side, the edges before and after are not drawn). Neighbouring strip ends count as one piece only where every edge leaving their shared vertex is soft, and one piece going all the way round, as at a cylinder's end, is no corner. A flat face between two fillets has undrawn edges on both sides, as a strip does, so of round pieces that follow each other between plain sides every other one is a corner. Where either half could be, the corners are the half with more pieces, then more edges, then the shorter. With the corners set aside, four straight sides must be left, and the face must have no hole. This reads only the shape and the edge flags, so imported and older files work the same way.
- **The walk.** `walkLoop` goes from the starting edge across each of its faces to the opposite side, then into the face beyond it, in both directions. It stops at a face that is not four-sided or that it has already crossed, at a side whose edges do not all join the same two faces, and where the next face's side is longer, being shared with a third face. Coming back to the starting side closes a ring. It refuses to start on an edge with no face or more than two, on an edge of a rounded corner's outline, and where neither face can be crossed.
- **Positions.** A position is a distance `s` along the starting edge, and each side the walk crosses maps it to `offset + scale·s` along itself. Normally the proportion of the length is kept. Across a face with rounded corners, or one where either side is not drawn (the rails and seams of a fillet), the cut runs square to parallel sides instead, so it does not bend or lean there. If it would then not meet itself again (a taper with a fillet on one side only), the walk is done again with proportions everywhere. The maps are linear, so the positions that stay 1 mm (`MIN_EDGE`) clear of the ends of every side are one interval.
- **Placing.** `planCuts` places one cut at a distance, or up to 99 even ones, on a walk. A distance outside the interval is moved into it and the plan says `moved`; several cuts must all fit. Whether a segment lies inside its face depends on the position, so it is checked here: the cut stops at a face it would leave, and a ring is then followed the other way round too. Moving a cut therefore does not walk again. `planLoopCut` does both steps. A closed cut whose faces all have an edge of one `circle`, and whose points lie on one circle, carries that circle.
- **Applying.** `applyLoopCut` draws each segment with `addEdge`, which splits what it crosses and handles lines already on the faces. A flat ring drawn around a solid also closes a loop through it, which becomes a face, so every face the drawing made that is not part of a crossed face is removed; faces that were there before stay. The edges of a circular cut get a new `circle` curve, so it selects and erases as one.
- **The tool** (`tools/LoopCutTool.ts`, key `U`) picks edges and faces. On a face it takes the side nearest the pointer, as a cylinder's upright edges cannot be picked, and an edge of a rounded corner's outline stands for the side of the strip next to it. It previews the plan's segments in the overlay and keeps the walk until the model changes. A click chooses the edge; the cut stays in the middle until the pointer has moved, then follows the point of the edge nearest the pointer's ray, snapping to the middle unless snapping is off. While it slides, the tool puts the midpoint snap marker on the middle of the edge and the distance beside the pointer, again at every pointer event, as the app takes both off first; the measurements box stays empty. When a number of cuts was typed before the click, the press makes that many even cuts and nothing slides; the number is used once. The commit plans again inside `History.run`, as one "Loop Cut" step, and selects the new edges. A typed value goes to the pending cut, else to the cut just made while it is the last step, still selected and the pointer has not moved on to another loop (`replaceLast`), else to the one selected edge, else it is the number of cuts for the next click. A whole number with no unit (`parseCount`) is a number of cuts there, except for a pending cut, a cut made from a distance, and a selected edge with no loop shown under the pointer. A length is never a number of cuts, so it reaches the selected edge either way. The box label, Cuts or Distance, says which. Pointing ignores the selection.
- **The agent tool** `loop_cut` (`ModelApi.loopCut`) runs the same plan and apply from an `edge`, with a `point` on it, a number of `cuts`, or neither for the middle. Unlike the tool it does not move off a rounded corner: that edge is refused with the reason.

## Agent tools

An AI agent edits the model through a fixed list of typed tools in `src/agent/`, which imports nothing from the DOM or from an AI SDK:

- **`tools.ts`**: `AGENT_TOOLS`, each tool a name, a description, a JSON Schema `input_schema` and a handler, in a fixed order. `runTool(api, name, input)` checks the input with `validate.ts`, runs the tool and returns `{ok: true, value, image?}` or `{ok: false, error}`. It never throws for a tool's own failure.
- **`ModelApi.ts`**: the model as the tools see it. Lengths are in mm, angles in degrees, and ids belong to the container being edited. Each edit checks its ids first (a `ToolError` leaves the model untouched), runs as one step through the host's `recorder`, and returns an `EditReport`: the faces, edges, groups and instances created and removed, each created face with its normal, centre and area.
- **The same commits as the mouse.** Edits reuse what the interactive tools commit through: the ops in `core/ops`, `applyTransform` (Move, Rotate, Scale) and `app/edits.ts` (Erase, Make Group, Explode…). The two paths therefore give the same geometry; `tests/agentTools.test.ts` checks it for push/pull, move and rotate.
- **`AgentHost`** is what the tools need from their surroundings: the model, a `recorder` (`History`, or a merge handle so a turn is one undo step), the selection (read only), the segment-count preferences, the display unit, entering and leaving groups, and an optional `view` (standard views, zoom extents, capture). `App` is one host; `tests/helpers.ts` has `headlessHost()` with no view, where the capture tool reports an error.

A host for another agent runner, such as an MCP server, maps `AGENT_TOOLS` to its own tool list (name, description, `input_schema`), builds a `ModelApi` on its own `AgentHost`, and answers each call with `runTool`.

## MCP bridge

Claude Code (or another MCP client) can use the agent tools on the open tab through a local bridge, with no API key on the app's side:

```
Claude Code ──MCP over stdio──▶ mcp-bridge (Node) ──WebSocket on 127.0.0.1──▶ the Boxelino tab
```

- **`mcp-bridge/index.mjs`** is what `.mcp.json` runs. It is plain JavaScript that loads `bridge.ts` through Vite's `ssrLoadModule` (as `bench/index.mjs` does), so there is no build step and the bridge always offers the current tools. Stdout carries MCP only: Vite runs silent and the bridge logs to stderr. It closes and exits when stdin closes, so no stray bridge keeps the port. Settings: `--port` or `BOXELINO_BRIDGE_PORT` (default 47321), and `BOXELINO_BRIDGE_ORIGINS` for extra page origins.
- **`mcp-bridge/bridge.ts`**: the MCP SDK's low-level `Server` lists `AGENT_TOOLS` unchanged, with `BRIDGE_INSTRUCTIONS` (`agent/systemPrompt.ts`) as the server instructions. A `ws` server listens on 127.0.0.1, accepts only `http://localhost:*` and `http://127.0.0.1:*` origins (plus configured ones), and holds one tab. Calls go to the tab one at a time. The bridge answers itself when there is no tab, the tab drops mid-call, it does not answer within 60 s, or the port is taken. Results go back with `resultText` (the same text the in-app chat sends), and a capture goes back as an `image/png` block.
- **`agent/bridgeProtocol.ts`** holds the messages (`hello` with `toolSetHash`, `welcome` or `refused`, `call`, `result`). It is shared by both sides, with no DOM or Node imports. The hash makes a tab and a bridge from different versions refuse each other.
- **`agent/bridgeClient.ts`** is the tab's side, and the only file under `src/` that opens a WebSocket (`tests/platform.test.ts`). It says hello, runs calls, reports `waiting` / `connected` / `busy` / `mismatch`, and retries every 5 s.
- **`app/bridgeRunner.ts`** runs each call as `App`'s agent host, around a recorder that names steps "Claude Code: …". It cancels the person's half-finished operation only when a call edits or opens or leaves a group. While the in-app assistant runs a turn (`history.merging`), it refuses calls. `App.syncBridge` starts and stops the client to match Preferences → Claude Code, loading this module, the client and the tools on first use. The status bar shows the connection's state.

`devDependencies` only: `@modelcontextprotocol/sdk` and `ws` never reach the app's bundle.

## Rendering

- Each container has a `ContainerGeometry`. Its face and edge buffers are split into id-range chunks, and a change rebuilds only the chunks it touched. A face chunk has one pick geometry (with an indirect BVH, never drawn) and up to three drawn meshes over shared buffers. Faces are indexed with one vertex per face corner, never shared between faces (`triangulateIndexed`, the same triangles `triangulate` gives export). The `faces` mesh shares the pick geometry's index when it draws every face, so a ray hit's `faceIndex` is the drawn triangle. `faces` draws every opaque face side in one double-sided pass (`render/twoSidedFaces.ts`). `frontT` and `backT` draw translucent sides after it. Front and back have RGBA colour attributes (material colour × selection or hover tint, alpha = opacity), plus a per-vertex flags byte for sides with no material, sides drawn by a translucent mesh, and faces a live preview hides. An edge chunk has `line`, `backEdge` (dashed, off by default) and, with profiles on, `profile` (thick lines).
- Vertex formats are compact, because navigation on large models is bound by vertex fetch. Positions are float32. Face colours are uint8 RGBA and normals int16 ×4, both normalized. Edges carry a one-byte index into a palette (`render/edgePalette.ts`): normal, hidden, selected, hover, erase, and `none`, which the vertex shader drops (a live preview hides the edge). Every compact attribute has 1 or 4 components. Chrome on Windows draws through ANGLE on Direct3D 11, which has no 3-component 8- or 16-bit vertex formats and would convert such buffers on the CPU at every upload.
- Antialiasing only for still frames. The canvas has no antialiasing. A frame drawn while the camera moves goes straight to it (`render/frameQuality.ts` decides; a still frame follows 150 ms after the last camera change). Every other frame is drawn into a viewport-owned 4× MSAA framebuffer (`render/StillFrameTarget.ts`), handed to three through `setRenderTargetFramebuffer` and marked like a WebXR target so three writes sRGB output as on the canvas, then blitted to the canvas once. `tests/renderer.test.ts` checks the three.js behaviours this relies on.
- `ModelRenderer` draws the root's meshes directly. Every group and instance is a transformed copy that shares its container's geometry, so instances cost no extra buffers. Inherited and dimmed materials are material sets, not baked colours, because one definition can be shown by instances with different materials.
- Live edit previews: while Move, Rotate, Align, Scale or Push/Pull previews an edit, the tool hands the display a `PreviewSpec` through `ctx.preview` (`render/EditPreview.ts`, implemented by `ModelRenderer.preview`). The spec names the edited container's faces and edges to hide, parts to draw, and groups or instances to move or copy by a matrix. A part is a scratch container (`Entities.scratch`, never recorded) holding a copy of a region with its ids (`core/ops/region.ts`: `copyRegion`, and `pushRegion` for a push), placed by a matrix; a tool may stretch it and ask for a rebuild, or hand over a new one (Push/Pull runs `pushPull` on a fresh copy of its region at each distance). Hiding sets the hidden flag and the `none` edge colour through `ContainerGeometry.suppress`, with no chunk rebuild. Parts are drawn by a `ContainerGeometry` built with `pickable: false` (no pick meshes, no BVH), kept out of the renderer's geometries, under every placement of the edited container (each instance of a component shows it), with that placement's material set. Moved nodes get the matrix in front of their transform, and copied nodes a second drawn node. A model or context change clears the preview and marks it `stale`; the tool shows it again from the model. Above `PREVIEW_FACE_LIMIT` faces a tool uses its overlay outline instead.
- Guides, dimensions and leaders are lines in the model scene. Their text is DOM (`ui/AnnotationLabels.ts`).
- The display style (`render/Style.ts`) is view state: switching it rebuilds material sets (and, for monochrome, hidden line or profiles, the chunks), never the model. Faces next to soft edges get averaged normals when their chunk is built.
- Section planes are entities (`core/Section.ts`). The active plane of each container on a node's path clips its materials (three's `clippingPlanes`). The Picker skips hits on the cut-away side. `render/SectionCuts.ts` keeps the thick cut lines per face chunk, so an edit recomputes only the faces it touched.
- `render/SunLight.ts` holds the lights. With shadows on, the directional light follows the sun (`render/sun.ts`) and its shadow camera is fitted to the model's bounds.

## Textures

A material's texture is either a recipe, `{pattern, width, height, turned?}`, which names one of the 26 built-in patterns and the size in mm of one repeat, or a picture, `{image, width, height, average}`, a JPEG data URL inside the file. The panel offers only pictures: the built-in patterns are no longer a list of their own, and stay in the code to draw materials of files saved before (they are never removed, since a `.boxe` file must keep opening), and to make the texture packs. A material also has an optional `group` (text): where a texture sits in the Textures list. The file format is still version 3, and a file without groups reads as before.

- **`src/textures/`** is pure code with no DOM or three.js. `noise.ts` has a seeded random source, hashes, value noise, fractal noise and cellular noise, all periodic so a repeat tiles. `patterns/` has nine generators (veneer, fibres, rotary, bricks, tiles, stone, surfaces, metal, fabric) that each take a parameter set, and `catalogue.ts` lists the 26 textures with their group, default size, average colour (a constant, kept in step with the pixels by a test) and a generator. `generate(id, size)` returns one repeat as RGBA bytes, the same bytes every time (`tests/fixtures/texture-checksums.json`), and tests check that opposite edges join. A repeat takes about 60 ms at 512 × 512; the veneer textures (Oak, Walnut, Pine), which sample each pixel twice across their fine lines and layer more noise, three to four times as long.
- **`render/TextureLibrary.ts`** is renderer-wide. It owns a `DataArrayTexture` (512 × 512 layers, mipmaps, sRGB, anisotropy 8, doubling its layer count as patterns are added, a layer uploaded when its pattern is first used) and a slot table, a 256 × 1 float texture of `(layer, width, height, turned)`. A textured material gets a slot (1 to 255, 0 is none) and a pattern gets a layer. A size or turn edit rewrites one table entry, with no geometry rebuilt. Unknown patterns, failed generation and a 256th material get no slot and draw as their colour.
- **Placement is in the fragment shader**, from the object-space position and normal: on a floor `u = x, v = y`, on any other face `u` runs along the face (with a fixed sign, so coplanar faces agree) and `v` up the slope. Turning swaps them, `(u, v) → (v, −u)`. Dividing by the size in mm gives the repeat, so the pattern is continuous across faces in a plane, follows a group when it is moved and needs no per-vertex coordinates.
- **Textured meshes.** A face chunk draws a textured side with `texFaces` (opaque), `texFrontT` and `texBackT` (translucent) instead of `faces`, `frontT` and `backT`. These meshes, and only these, carry an extra `slots` attribute (uint8 × 4: the front slot, the back slot and two spare bytes), so a model without textures has the buffers and the shader source it had before (`tests/renderer.test.ts` pins the plain shader's hash). The shader (`twoSidedFaces.ts`, `patchTwoSided(..., textures)`) multiplies the side's colour by the texel, so the colour is a tint. The Push/Pull target side stays a solid colour.
- **Inherited textures.** A group or instance painted with a textured material passes it down through the material set; the set carries a `plainSlot` uniform, so faces without a material of their own draw that texture, and a face with its own keeps it. Sets are keyed by the inherited material (id and colour) and its slot.
- **Display styles.** Hidden Line and Monochrome draw no textures (`look.plain` gives plain routing), and X-ray draws them translucent.
- **The panel** (`ui/panels/MaterialsPanel.ts`, host `app/materialsHost.ts`) shows the Textures list with thumbnails from `ui/textureThumbnails.ts` (`paintSwatchFill`), and edits the group, size and turn through `core/ops/textureMaterial.ts` (which also finds or adds the material for a texture, as one undo step).
- **Trying a colour.** While the colour picker is open, `ModelRenderer.previewMaterialColor(id, color)` draws one material in another colour and never writes it to the model, so the revision, the undo history, saving and autosave are untouched. Every drawing read of a face material's colour goes through one function (`ContainerGeometry`'s `colorOf`), so a chunk rebuilt during a preview is right by itself. `ContainerGeometry.recolorMaterial` rewrites the colour buffers of the face sides with that material (selection and hover tints, opacity and textures kept) and uploads them, with no rebuild. Material sets are keyed by the inherited material's id as well as its colour, so a preview recolours the sets of that material in place and not a group painted with another material of the same colour. The preview ends by itself when the material goes or the model is reset. In the panel, `ui/panels/colourPick.ts` turns the colour field's `input`, `change` and `blur` into preview, end and commit (Chrome sends a last `input` with the old colour on Esc and nothing else); the panel hands on at most one colour per frame, and keeps swatches and the colour field up to date in place while a field holds the focus, so an open picker is not closed by a redraw.
- **The Textures list** is the one list of textures a person has, kept between sessions and shared by models. `Platform.savedTextures` (`list`, `write`, `remove`) stores opaque texts by id and knows nothing of materials; ids are letters, digits, `_` and `-` (`isSavedTextureId`), so they are safe as file names. `WebTextureStore` keeps them in its own IndexedDB database `boxelino-textures` (not a store in `boxelino`, so a tab on an older version cannot block an upgrade; it closes on `onversionchange`), `DesktopPlatform` in `textures/<id>.json` in the app data folder (temporary file, then rename), `MemoryPlatform` in a map with a one-shot failure hook for tests. `list` gives an empty list when storage is unavailable; `write` and `remove` reject.
  - `io/savedTextureFormat.ts` writes and reads one text (`boxelino-texture`, version 1, `savedAt`, a material with its group). Reading holds it to the same material check as a `.boxe` file (`checkMaterial` in `io/format.ts`), requires a texture and, for a picture, a data URL `parseImageDataUrl` accepts; anything else, a newer version included, reads as null: not listed and left in storage.
  - `app/SavedTextures.ts` is the collection: it holds the list, orders it by `savedAt`, and changes it only after the write or removal succeeded. Operations run one after another; the list is read again when the section opens and at the start of each save, addition and removal. `save` asks about a name clash, `addMany` adds a batch without questions (a name taken gets the lowest free number; a look-alike, by `sameLook`, is skipped; each is written on its own so one failure does not stop the rest). `app/savedTextureFlows.ts` holds saving, choosing, removing, importing from a file and getting packs, with their messages and the questions passed in, and `materialsHost.ts` wires them. Choosing uses `sameLook` and `ensureMaterialLike` (`core/ops/textureMaterial.ts`): a model material with the same colour, opacity and texture (the name, group and `average` left out) is reused, else a copy is added as one undo step. Saving, adding and removing are not undo steps and do not mark the model changed.
  - **The starter set.** The first time the list is read it is written with the eight textures of `src/textures/starter.boxe`, a pack (below) held in its own chunk and loaded only then (`app/starterSet.ts`). The entries have fixed ids (`starter-oak`, …) and a marker entry `starter-set` is written with them, so a set that was written once is never written again, and removing the textures does not bring them back. When storage refuses, the set is held in memory for the session and tried again next time.
  - **Groups** (`core/textureGroups.ts`): the known groups in order, then a person's own by name, then Other (none). A typed group is tidied (`normaliseGroup`: ends trimmed, 40 characters at most, the spelling of a group already in use kept whatever the case), and `groupOf` gives a built-in pattern with no group its catalogue group.
  - **Packs.** A pack is a `.boxe` file with materials and no geometry, which is why one file can be opened as a model or imported from. `io/textureFile.ts` reads any `.boxe` text into textures (`readTextureFile`): only the marker, the version and the materials are read, a plain colour is not counted and one that cannot be used (an unknown pattern, a bad field, a picture that is an address or too large) is left out and counted. `io/texturePacks.ts` is the only place that calls `fetch` (a test fails on any other): it reads `index.json` of the textures repository and one pack, with no credentials, no referrer, redirects refused, a size limit for each (64 KB, 20 MB), a time-out and a cancel. File names in the index must match `^[a-z0-9-]+\.boxe$`. `app/getTextures.ts` is the controller (reading, packs, downloading, error), `ui/GetTexturesDialog.ts` its dialog. `scripts/texture-packs.mjs` makes the packs and the starter file from the built-in patterns in headless Chromium, so that the pictures are the same everywhere.
  - **The desktop app's CSP** (`electron/security.ts`) allows `connect-src` to `https://raw.githubusercontent.com/ivanpankov/boxelino-textures/` by path prefix, besides the Anthropic API and the local bridge. The page may connect nowhere else.
  - The panel shows the list in one grid by group (`texturesView`, `listTextures` in `ui/panels/viewModels.ts`), and `ui/TextureChecklistDialog.ts`, which knows nothing of what it is used for, lists textures by group with checkboxes (`ChecklistState` holds ticking, group boxes and the mixed state) and resolves to the ticked ids, for removing and for adding.
  - **Import Image…** (`app/imageImport.ts`) also adds its texture to the list with the group and size from the dialog; if storage refuses, the model keeps its material and a message says so.
- **Export** (`io/meshExport.ts`) gives a pattern texture's material the catalogue's average colour times its colour.
- **Agents** get `list_textures`, which reads the person's list (ids, names, groups, no pictures), and a `create_material` that takes a texture by id or by a name that only one entry has, `texture_width`, `texture_height` and `texture_turned` (the colour is optional with a texture, and the entry's look is the default). `ModelApi.createMaterial` checks everything before it changes anything, and a name already used by a material with another texture, size or turn is an error naming that material. An empty list is told so, and the agent is to ask the person to add textures.

## Picking and inference

- Faces are picked with a ray cast against the chunk BVHs. Edges and vertices are picked in screen space through a grid that updates incrementally for changed entities and rebuilds when the view changes. Candidates hidden behind the face hit are rejected by depth. During a live edit preview the picker sees what is drawn: it skips the faces and edges the preview hides (and vertices whose edges it all hides), those faces hide nothing, and the preview's faces (`ModelRenderer.previewOccluders`, double-sided meshes without a BVH) hide the vertices and edges behind them without being picked.
- Tools, the Picker and the InferenceEngine work in the edited container's local space and convert to and from world space at the edges (`Model.space`, `Overlay.setSpace`). Camera-derived directions are approximate inside rotated or scaled containers.
- The origin axes hold no geometry, so only the InferenceEngine knows them: it offers them as lines (`originAxes`, mapped into the edited container's space) beside the start-point axes, and the origin as a point. An axis the cursor ray reaches behind the face hit is skipped.
- `Picker.surfaceAt` gives the nearest visible face under the pointer wherever it is, locked groups included: its point and plane from the face's own vertices (the meshes are float32), its normal, outline and owner (loose, in a child group or instance of the edited container, or outside it), all in the edited container's space. It can see through named children of that container. With `InferenceContext.onSurface` the InferenceEngine keeps a point or edge snap only where it lies on that face, and gives "On Face" otherwise, with no locks or direction guides; Align's pivot uses it.
- Align (`tools/AlignTool.ts`) takes two such faces. `core/ops/align.ts` works out the turn in world space and carries it back into the edited container (`space⁻¹ · R · space`), because an unevenly scaled container keeps neither angles nor rotations; a node's transform may therefore hold more than a rotation. Shift reaches it as the `flip` modifier. The app does not interrupt a tool for undo, redo or a change of edit context, so Align listens for model and context changes and drops its operation.
- `Picker.foreignSnap` gives inference-only vertices and edges from containers that cannot be picked. It is a linear scan after a bounds test and is not yet indexed.

## Files and platform

- A `.boxe` file is versioned JSON written by `io/format.ts` from `snapshotModel`, validated in full before `restoreModel`, and upgraded by the `MIGRATIONS` table.
- The extension is known only to `app/Document.ts` (`EXTENSION`) and `electron-builder.yml` (`fileAssociations`). The file's format marker is `boxelino` and its MIME type `application/x-boxelino`.
- `Platform` (`io/platform/Platform.ts`) is the only way to reach files, storage, the window title and the close guard. `WebPlatform` uses the File System Access API with fallbacks; `MemoryPlatform` is for tests.
- `select.ts` picks the platform at start-up: `createPlatform()` gives `WebPlatform` in a browser. Inside the Electron shell, whose preload puts the bridge on the global object, it loads `DesktopPlatform` as its own chunk, so the web build never loads desktop code. `main.ts` passes the result to `App`.
- `DesktopPlatform` works only through the small `DesktopHost` interface, so the desktop platform is tested in Node against a fake host. `electronHost.ts` implements it over the preload's bridge (`desktopBridge.ts`: its type and global name), and is the only file that calls the bridge. Nothing under `src/` imports `electron` (`tests/platform.test.ts`).
- The `electron/` folder holds the shell (`npm run desktop`). Its decisions are pure modules tested in Node; `main.ts` only wires them to Electron. The main process does the file and dialog work. It allows only paths the person picked, files the operating system handed over, and the app data folder. The page runs isolated and sandboxed, without Node.
- The packaged Windows app can update itself (`electron/updates.ts`, `electron/updater.ts`). `updates.ts` is the job's state machine (idle, checking, available, downloading, downloaded) over a small `Updater` interface, tested in Node with a scripted one; `updater.ts` is that interface over `electron-updater`, bundled into `main.cjs` like the rest. The only address it checks is the one the build wrote into the app as `app-update.yml` (the `publish` entry of `electron-builder.yml`): no bridge call takes an address or a path. `main.ts` makes the job only when the app is packaged, runs on Windows and has that file; elsewhere every update call is refused and the page, told by `updatesSupported`, shows no update menu item or option. The page owns every question and setting. What a release must hold for the check to work is in [releasing.md](releasing.md).
- Two optional platform calls serve the desktop: `confirmClose(isDirty, settle)` lets a host that can hold the close ask save / discard / cancel through `Document`, and `onExternalOpen` hands over files the operating system opens with the app, which `Document` opens like a recent file.
- Export builds triangles from the model (`io/meshExport.ts`, `walkFaces`, `effectiveMaterial`). Import parses to a triangle soup, then `prepareImport` welds, joins coplanar patches, traces outlines and softens creases in yielding steps, and `applyImport` adds the result as a group.
  - Every reader (`io/import/parse*.ts`) turns bytes into a `TriangleSoup` in millimetres and Z up and throws `ImportError` with a message for the person, never a raw `RangeError`; `importModel.ts` picks it by extension and `fileTypes.ts` (`IMPORT_FORMATS`) is the one list the dialog filter and the unknown-type message share. `.dwg` is offered as a second filter only so it can be explained.
  - DXF (`parseDxf.ts`) reads the ASCII pair stream: `$INSUNITS`, then `3DFACE`, `MESH` and polyface or polygon-mesh `POLYLINE` in `ENTITIES`; anything else is tallied for the message when nothing can be imported. 3DS (`parse3ds.ts`) walks length-checked chunks.
  - FBX is two layers. `fbxContainer.ts` turns binary (32- or 64-bit offsets, raw or zlib arrays) and ASCII into one node tree. `parseFbx.ts` reads the settings, models, geometries, materials and connections from it: the file's up axis becomes +Z, coordinate +X and front -Y, a model's matrix is its parents' times translation, pre-rotation, rotation (order `abc` is Rc·Rb·Ra), inverse post-rotation and scale, and a mirroring transform reverses the winding.
  - None of these rules has been checked against real files yet.

## Performance design

The design choices behind the performance on large models:

- Incremental render updates over chunks of about 5k faces.
- `three-mesh-bvh` per face chunk, and a screen-space grid for edges and vertices.
- Local kernel lookups through a spatial hash.
- Per-entity diff undo.
- Shared geometry for component instances (`InstancedMesh` only if benchmarks ask for it).
- `npm run bench` builds 10k, 100k and 500k scenes (`--max 100000` stops at 100k) and reports build, commit, undo, redo, pick + inference, open, JS heap and commit-with-section times. With `--check` (as in CI) it fails when a 100k value exceeds its threshold in `bench/thresholds.ts`.
- Vendor code is split into three.js core, three.js renderer and three-mesh-bvh chunks; exporters and importers load on first use.

## Main technical risks

1. **Robust face detection and splitting.** Fixed by the region rebuild, and guarded by the fuzz test (`tests/kernel.fuzz.test.ts`, 1,200 seeds, with random rectangles so holes occur often).
2. **Floating-point drift** after many transforms. Snap to existing vertices within tolerance and re-fit face planes after each op (`refitPlane`).
3. **Push/Pull smart behaviours.** Extending neighbours, cut-through and zero thickness are built one rule at a time, each with its own tests (`tests/pushPull.test.ts`).
4. **Performance on large models.** At 100k faces a local commit takes about 5 ms and an undo about 4 ms in Node (`npm run bench`). Opening a 100k file takes about 2.9 s against a 1 s target, and memory is near its limit: both need structural work. Anything that loops over a whole container on every change breaks this; `ContainerGeometry` and `SectionCuts` look up chunk id ranges for that reason.
5. **Input conflicts.** Camera navigation must work during every tool, and typing must reach the measurements box without a click. A tool that reads raw events breaks the path to touch support, so code review checks for it.
