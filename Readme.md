<img src="src/assets/app-icon.svg" alt="Boxelino logo: a box with its top pulled up" width="160">

# Boxelino

**The simple solution for everything.**

A browser-based push/pull 3D modeller built with three.js.

## Develop

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (kernel, shape tools, tools, inference, picking, camera, input, units)
npm run typecheck
npm run lint        # oxlint (correctness rules; `lint:fix` applies the safe fixes)
npm run format     # Prettier (`format:check` only reports), then the linter's fixes
npm run build      # static build in dist/
npm run check:a11y # accessibility checks on the built app in headless Chromium (run build first);
                   # `-- toolbar` runs only matching sections, `-- --list` lists them, `--theme=dark`, `--jobs=N`;
                   # CHROME_PATH picks the browser, else Playwright's cached Chromium; A11Y_SHOTS=<folder> keeps screenshots
npm run guide:screenshots  # redraws the user guide's pictures in guide/images/ from the built app (run
                   # build first) in headless Chromium; `-- scale` draws only matching scenes; look at them before committing
npm run bench      # benchmark at 10k, 100k and 500k faces (`-- --max 100000 --check` as in CI)
                   # in the browser: `npm run preview`, then open /?bench=100000; results in bench/RESULTS.md
```

The AI assistant calls the Claude API straight from the browser, so it needs no server. To use it, put an Anthropic API key in **Edit → Preferences… → AI assistant**. The key is kept in this browser only (never in files), and requests are billed to it. Its code and the Claude SDK load only when the first message is sent. It has not yet been tried with a real API key. The tools Claude uses live in `src/agent/` and run without a browser; see "Agent tools" in [docs/architecture.md](docs/architecture.md).

### Use with Claude Code

Claude Code, signed in with your claude.ai account, can build in the open tab through the same tools, with no API key. Usage counts against your Claude subscription.

1. Run `npm install`, then open this folder in Claude Code (VS Code or the terminal). Approve the `boxelino` MCP server it finds in `.mcp.json`. `/mcp` shows whether it is running.
2. Run `npm run dev` and open the app. In **Edit → Preferences… → Claude Code**, turn on **Let Claude Code control this tab**. The status bar shows **Claude Code connected**.
3. Ask Claude Code, for example "In Boxelino, build a 1.8 × 0.9 m table, 75 cm high, with four 5 cm square legs".

Each call Claude makes is one undo step named "Claude Code: …". Claude Code asks permission for each tool unless you allow them all, for example with `"mcp__boxelino"` under `permissions.allow` in `.claude/settings.local.json`. The bridge listens on `127.0.0.1:47321` and accepts only pages served from `localhost` or `127.0.0.1`. To use another port, set it in Preferences and as `"env": {"BOXELINO_BRIDGE_PORT": "48000"}` in the `.mcp.json` entry. One tab can be connected at a time. While the in-app assistant is replying, Claude Code's calls are refused. See "MCP bridge" in [docs/architecture.md](docs/architecture.md).

The desktop app (below) works the same way: turn on the same preference in its window.

## Desktop app

The same build also runs as a desktop app in Electron. It saves in place with Ctrl+S (Cmd+S on macOS), opens `.boxe` files from the file manager, has a native menu bar, asks before closing with unsaved changes, and keeps autosaves in its app data folder. The theme chosen in Preferences also colours the native menus, the title bar where the system draws it, and the window before the page appears; with **System** they follow the operating system. (If you chose the theme your system is not in, that first moment uses the system's.)

```sh
npm run desktop        # builds the app and opens it in a window
npm run desktop:build  # installers for the system it runs on, in release/
```

- **Linux:** `release/boxelino_<version>_amd64.deb` and `release/Boxelino-<version>.AppImage`. Install the `.deb` with `sudo apt install ./release/boxelino_<version>_amd64.deb`; it registers `.boxe` files with Boxelino. The AppImage runs without installing (`chmod +x`, then start it) and registers nothing. It needs FUSE 2 (`libfuse2`); without it, start it with `APPIMAGE_EXTRACT_AND_RUN=1`.
- **Windows:** build on Windows itself, from a clone, with Node only: `npm install`, then `npm run desktop:build`. It makes `release\Boxelino Setup <version>.exe`, a per-user installer (into `%LOCALAPPDATA%\Programs\Boxelino`) that registers `.boxe` files. Newer npm versions warn that the install scripts of `esbuild` and `electron-winstaller` were not approved; the build does not need them.
- **macOS:** a `.dmg` is configured but has not been tried.

The installers are not signed. On Windows, SmartScreen says "Windows protected your PC" when you run a downloaded installer: choose **More info**, then **Run anyway**. (An installer you built yourself is not marked as downloaded, so Windows does not ask.) On macOS, Gatekeeper refuses the app: open it from Finder with right-click → **Open**, or allow it in **System Settings → Privacy & Security**. Linux does not warn. There is no auto-updater yet.

**In WSL:** WSLg draws with software unless it is told to use the GPU. `npm run desktop` sets `GALLIUM_DRIVER=d3d12` and Chromium's `--ignore-gpu-blocklist --use-gl=angle --use-angle=gl` for you. An installed app or the AppImage started without them still works, but draws with software, more slowly. Also, `xdg-open` in WSL hands files to Windows rather than to Linux apps.

## Controls

Every key below can be changed in **Edit → Keyboard Shortcuts…**. Menus, tooltips and **Help → Keyboard Shortcuts** always show the current keys. Digits and the other characters of typed values always go to the measurements box.

| Input | Action |
|-------|--------|
| `Space` / `L` / `E` | Select / Line / Eraser |
| `R` / `C` / `N` / `A` | Rectangle / Circle / Polygon / Arc |
| `P` / `M` / `Q` / `S` | Push/Pull / Move / Rotate / Scale |
| `F` / `W` / `T` / `K` | Offset / Follow Me / Tape Measure / Protractor |
| `D` / `X` | Dimension / Text |
| `G` / `Ctrl+Shift+G` | Make a group from the selection / explode the selected groups and components (also in the Outliner) |
| `Ctrl+N` / `Ctrl+O` / `Ctrl+S` / `Ctrl+Shift+S` | New / Open / Save / Save As |
| `Ctrl+K` | Open or close the assistant pane (also View → Assistant) |
| `B` | Paint Bucket |
| `O` / `H` / `Z` | Orbit / Pan / Zoom (left-drag then navigates) |
| Middle-drag | Orbit around the point under the cursor (Shift: pan) |
| Wheel | Zoom towards the cursor |
| `Shift+Z` | Zoom extents |
| View cube (top right) | Click a face, edge or corner to look from there; drag it to orbit; arrows turn the view 45°; the small cube is the isometric view |
| `Ctrl+Z` / `Ctrl+Y` (or `Ctrl+Shift+Z`) | Undo / redo |
| `Delete`, `Ctrl+A`, `Esc` | Erase the selection, select all, cancel or deselect |

When the operating system asks for reduced motion, view changes (the view cube, its arrows and home, Zoom Extents, view presets and scene tabs) jump to the new view instead of animating, a value the measurements box rejects is marked in red without shaking, and the caret does not blink. The setting is followed while Boxelino is open.

**Select:** click; `Ctrl` adds, `Shift` toggles, `Ctrl+Shift` subtracts; double-click a face or edge to include its edges or faces; triple-click for everything connected; drag left→right for a window select, right→left for a crossing select.

**Line:** click the start, then each next point. `Esc`, a double-click, or a click back on the start ends the chain. Closed loops become faces; a line across a face splits it.

**Eraser:** click or drag across edges. `Shift` hides, `Ctrl` softens, `Ctrl+Shift` unsoftens (turn on **Hidden** to reach them). Erasing one segment of a circle, arc or polygon erases the whole curve.

**Rectangle:** two clicks, or press–drag–release, for opposite corners. Sides come out axis-aligned on the drawing plane. Type `w,h` for exact sizes; a single value sets only the width.

**Circle / Polygon:** click the centre, then the radius (or type one). Circle defaults to 24 segments, Polygon to 6 sides; type `Ns` to change the count. Polygon's `Ctrl` switches between a circumscribed and an inscribed radius.

**Arc:** click the start, the end, then a point the arc bulges through (or type a bulge distance, `0.5r` for an exact radius, or `Ns` for the segment count). Snaps to the tangent of an edge at the start point, or to a half circle.

**Push/Pull:** hover a face, which turns orange, click it (or press on it), move along its normal and click (or release); or type a distance. The push starts where you clicked the face, at zero. The distance snaps to the height of points and edges elsewhere. Pushing into a solid stops at its far side and cuts an opening; pushing a face flush with another merges them. Type again right after to replace the push; double-click another face to repeat it; `Ctrl` keeps the starting face.

**Move / Copy:** click a base point and destination, or type an `x,y,z` offset or distance. Arrow keys lock an axis. Ctrl copies; after a copy, type `5x` for five evenly spaced copies or `/5` to divide the distance into five steps. The original and array are one undo step.

**Rotate:** a protractor follows the cursor and lies on the face under it, also on a face of a group or component (so you can turn it about that face's normal); the arrow keys choose a red, green or blue axis instead, before or after the center click. Click the center, reference direction and angle. The angle snaps to 15° increments near the protractor; type degrees in the measurements box. Ctrl copies, then `3x` or `/3` creates a radial array.

**Align** (button after Rotate, and the Tools menu; no key until you give it one): turns a group or component so that one of its faces is parallel to another face. Click a face of the group (that point stays where it is, and snaps to the face's corners, midpoints and edges), then point at any other face: the group is shown turned, and a click makes it so. It takes the smallest turn; hold `Shift` for the other way round. At a right angle, such as a floor face to a wall, the face turns to meet the side of the wall you see. Only groups and components turn, so make a group of loose geometry first. If the face you click belongs to a selected group, all selected groups and components turn together. Align only turns: to bring the faces together afterwards, use **Move** from a point on one face to a point on the other. It does not set how the group is spun on that face; **Rotate** about the face does.

**Scale:** select geometry and click a bounding-box grip, then its destination. Corners scale uniformly; edge and face grips scale selected axes. The grip a click would take turns orange, and stays orange while you scale it. Where grips lie straight behind one another, as when you look straight along an axis in parallel projection, the click takes the one that scales the fewest axes: from straight above, a side grip leaves the height alone. Ctrl scales from the center and Shift toggles uniform scaling. Type a factor (`2`), per-axis factors (`2,1,1`) or a target size with an explicit unit (`500mm`).

**Offset:** click a face (or select connected edges first), move in or out and click; or type a distance. Type again right after to replace it; double-click another face to repeat the distance. Offsets that would collapse are clamped.

**Follow Me:** select the path edges, then click a profile face that is perpendicular to the path where they meet. A pipe, a moulding frame and a lathed shape are all one click.

**Tape Measure:** two clicks measure. Start on an edge and move away to make a parallel guide (type the distance); start on a point to leave a guide point. `Ctrl` toggles guide creation. After measuring, type a length to resize the whole model (you are asked first). Guides are dashed, show with **Guides** in the top bar, snap like any other line (Shift locks one), and the Eraser or **Delete Guides** removes them.

**Protractor:** click the centre, a reference direction and the angle for an angled guide line; type degrees or a slope like `1:2`.

**Dimension / Text:** Dimension takes two points (or one edge), then the line's offset. Text takes a vertex, edge or face and a position, and starts with its coordinates, length or area. Double-click either label to edit it.

**Groups and components:** select geometry and press `G` to make a group; a line drawn across it then leaves its faces alone. **Edit → Make Component** makes a component, and moving it with `Ctrl` or placing more instances shares one definition, so editing one instance changes them all (**Make Unique** detaches one, **Explode** dissolves it). Double-click a group or component to edit it (everything else is dimmed); `Esc`, or a click on nothing, leaves it. Move, Rotate and Scale move a whole group by changing its transform. Things outside the group still give snap points. The Outliner, Entity Info and Tags panels (View menu) rename, hide, lock and tag groups and components. In the Outliner, the arrow before a group or component opens or closes it; items start closed, and entering a group opens the way to it. Selected groups and components have a filled row, however you selected them, and the Outliner opens and scrolls as needed to show a new selection; the group being edited has a bar at its left. Drag a group or component by its name onto another group to move it inside, or onto **Model** to move it to the top level: it stays where it is in the view, and a group left with nothing in it is removed (one undo step). Nothing can be dragged into or out of a component's contents or a locked group.

**Paint Bucket:** pick a material in the Materials panel (View menu), then click a face to paint the side you see (the whole selection if the face is selected), or a group or component to paint it; unpainted faces inside a painted group show its material. `Alt` samples the material under the cursor, `Ctrl` fills the connected faces with the same material, `Shift` replaces that material everywhere you are editing, `Ctrl+Shift` only on the connected faces. Double-click a swatch to edit its name, colour and opacity; a translucent material shows through to what is behind it. Deleting a material takes it off everything that used it (undo brings it back).

**Files:** the **File** menu has New, Open, recent files, Save, Save As, Import and Export. A file keeps the model, the display unit and the camera (not the undo history). Files are named `.boxe`. The title shows a dot while there are unsaved changes, and you are asked before anything replaces them. Unsaved work is also copied to the browser a few seconds after each change and offered back the next time the app starts. **Export** writes STL (millimetres, for slicers; it warns when the model is not a closed solid), OBJ with materials, or GLB; you can export the whole model or only the selection. **Import** reads GLB, glTF, OBJ (and its `.mtl`), STL, DXF, 3DS or FBX into a new group, joins flat triangles back into faces and makes shallow folds smooth, with a progress dialog you can cancel. Units and axes follow each format: DXF uses its drawing units (millimetres when it names none) and reads only 3D faces, meshes and polyface or polygon meshes, in ASCII; 3DS has no units, so one unit is taken as one centimetre (use Scale if a file is in other units); FBX (7.0 or later, binary or ASCII) uses its own unit and up axis and places each model by its transforms. DWG, a closed format, cannot be read: the Import dialog offers it only to explain that, and the message says to export the drawing as DXF.

**Section Plane** (Tools menu; no key until you give it one): click a face to place a plane on it. It cuts away the side you look from, so move it into the model with **Move** (it moves along its normal only), turn it with **Rotate**, or type a distance right after placing it. Everything on the cut-away side is hidden and cannot be picked, and the cut edges are drawn thick. One plane per group or component is active: **Edit → Activate / Deactivate Section Plane**. **View → Section Planes** shows or hides the planes themselves.

**Styles** (View → Styles): presets (Default, Shaded, Architectural, Hidden Line, Monochrome, X-ray, Construction) and the individual switches. A style changes only how the model is drawn, not the model or the undo history, and it is saved with the file. It decides the switches; your theme decides the colours. In both themes, edges are thin dark lines on faces, and hidden and soft edges are grey when **Hidden** shows them. A line with no face is drawn in ink (dark in the light theme, light in the dark one), so it shows against the sky and the ground. Faces without a material are toned down in the dark theme, and **Hidden Line** there draws dark faces with light edges. Selection is blue and hover a lighter blue, on faces and edges alike.

**Shadows** (View → Shadows, or View → Shadows On): set the sun from a date, a time, the location and the north angle, or directly with azimuth and elevation sliders. Shadows are off by default.

**Scenes:** the tab strip at the top of the viewport. **+** saves the current view (camera, projection, style, hidden tags, active section plane and sun). Click a tab to go back to it. **Update**, **Rename**, **◀ ▶** and **✕** act on the current scene, and each of these is one undo step.

**Preferences** (Edit → Preferences…): the theme (**System**, **Light** or **Dark**), the **UI scale** (80 to 200 %), display unit and decimals for each unit, default segment counts for circles, polygons and arcs, the autosave delay, the field of view (degrees, or a focal length such as `50mm`), the AI assistant's key, model and effort, and whether Claude Code may control the tab, on which port. They are remembered for new documents; the theme applies at once, to the panels and the viewport together. With **System**, the default, Boxelino is dark when the operating system is, and follows it while open. The UI scale also applies at once: it enlarges or shrinks the menus, toolbars, panels, status bar, dialogs, assistant pane and view cube, in the browser and the desktop app alike, while the 3D view, its markers and its labels keep their size. The panels' and the assistant pane's widths stay as you set them, so widen them, or scroll, at a large scale. In Windows high-contrast mode the interface takes the system's colours; material swatches, the view cube and the 3D view keep their own. With the **Zoom** tool, type `45` for a field of view or `35mm` for a lens.

**Toolbar** (View → Customize Toolbar…, or right-click the tool palette): untick a tool to hide its button, and tick it to put it back. The palette changes at once, and a group with every tool hidden goes with its separator. **Select** is always shown. A hidden tool still works: its shortcut and its Draw or Tools menu item are unchanged, and while it is the active tool no button is highlighted. **Reset** shows every tool again. The choice is remembered in this browser, or by the desktop app.

**Assistant** (View → Assistant, `Ctrl+K`): describe what to build or change and press Enter (Shift+Enter for a new line); your selection, the group you are editing and your display unit go with each message, so "make this 20 cm taller" works. Claude's edits appear as it makes them. Each step is a row you can open to see its exact values, and **Thinking** rows show a summary of its reasoning. While it works you can look around and select, but your own edits and undo wait; **Stop** ends the reply and keeps what was done. A whole reply undoes with one `Ctrl+Z` or **Undo this turn**. **New chat** starts over without touching the model, and opening or starting a document starts a new chat. The model and effort are set in Preferences; the conversation is not saved.

**Drawing plane (Rectangle/Circle/Polygon/Arc):** the first click can land anywhere; from it, the plane is the arrow-key lock (`→` red-normal, `←` green-normal, `↑` blue-normal), else the face under the cursor, else, when the first point is on no point or edge of the model and the view is not nearly level (less than about 15° up or down), the level plane through that point, else whichever axis plane faces the camera most.

**Snapping (Line):** the marker's shape shows what you are on, and a tooltip names it. Points are gold: a filled square for an endpoint, a triangle for a midpoint, a circle for a centre, a ring with a dot for the origin and an × for an intersection. Snaps onto something are pink and hollow: an hourglass on an edge, a diamond on a face. On an axis, or from a remembered point along one, the marker is a short bar along that axis in its red, green or blue (a dot when the axis points straight at you); a guide point shows a grey plus. The line you draw is red, green or blue along an axis and pink when parallel or perpendicular to an edge. Rest on a point for half a second to track from it (dotted guides). Arrow keys lock a direction (`→` red, `←` green, `↑` blue, `↓` parallel/perpendicular); `Shift` locks what is showing; press the arrow again to unlock.

**Keyboard in the interface:** **Tab** and **Shift+Tab** reach every control, and the control with the focus has an outline. The Outliner, the scene tabs, the Materials list and the menus are one Tab stop each, with the arrow keys, **Home** and **End** moving inside them. In the Outliner, **→** opens a group or steps into it, **←** closes it or steps out, **Enter** or **Space** selects as a click does, and **Tab** from a row goes through that row's buttons. On the scene tabs the arrows only move: **Enter** or **Space** shows the scene. In the Materials list, **Enter** or **Space** chooses a material, and again on the chosen one opens its editor. In the menu bar **←** and **→** change menu, **↓** and **↑** move inside it and **Esc** closes it. While a control has the focus, the keys it uses (**Space** and **Enter** on a button, also the arrows, **Home** and **End** in these lists) are not shortcuts; other keys still are, and clicking the 3D view gives all keys back to it. A mouse click leaves no focus on a button. Dragging the panels' and the assistant pane's edges, the view cube's faces, edges and corners, dragging or double-clicking Outliner rows, and double-clicking labels in the view still need a pointer.

**Typing values:** digits start the measurements box. While drawing a line, `3` goes 3 units along the current direction, `3,2,0` is a point, `[1,0,0]` is relative to the start. Bare numbers use the unit chosen at the top right (`m` by default); `250mm`, `25cm` or `2.5m` always mean what they say. With nothing started, `0,0,0` starts the line at that point, so a room can be drawn from the keyboard: `0,0,0` ⏎, `→` `3` ⏎, `←` `2` ⏎, `→` `-3` ⏎, `←` `-2` ⏎.

## License

Boxelino is licensed under the [Apache License 2.0](LICENSE).
