---
description: "How the Boxelino window works: edges and faces, snapping, the drawing plane, typing exact values, selecting and looking around."
---

# The basics

## The window

- **Menu bar:** File, Edit, View, Draw, Tools and Help.
- **View bar,** below it: Undo, Redo, **Hidden Geometry**, **Guides**, **Delete Guides** and
  **Units**.
- **Tool palette,** on the left. Point at a button to see its name and key.
- **3D view,** with the scene tabs at its top left and the view cube at its top right.
- **Panels,** on the right: Entity Info, Outliner, Materials and Tags. The **View** menu shows and
  hides them, and adds Styles and Shadows. Drag the left edge of the panels to make them wider, and
  double-click it to set the width back.
- **Status bar,** at the bottom: it says what the current tool expects next. At its right end is
  the **measurements box**.

## Edges and faces

A model is made of **edges** (straight lines) and **faces** (flat surfaces).

- A closed loop of edges that lie in one plane becomes a face.
- If the edges of a loop are there but its face is not, as at the top of an open box, draw a shape
  over them to get the face back: a rectangle from corner to corner, or the Line tool all the way
  round.
- A line drawn across a face splits it in two.
- A shape drawn inside a face becomes its own face, leaving a hole in the one around it.
- Erasing an edge also removes the faces that need it.
- Loose edges and faces stick together where they touch, so moving one part drags its neighbours
  with it. To keep a part separate, make it a [group](./organising.md).

Circles, arcs and polygons are made of straight edges that belong to one curve: selecting or
erasing one piece takes the whole curve.

## Snapping

While you draw or move, the pointer snaps to the things around it. A marker shows what you are on,
and a label beside it names it.

| Marker | Meaning |
| --- | --- |
| Filled gold square | Endpoint |
| Filled gold triangle | Midpoint |
| Filled gold circle | Center |
| Gold ring with a dot | Origin |
| Gold × | Intersection |
| Hollow pink hourglass | On Edge |
| Hollow pink diamond | On Face |
| Short red, green or blue bar (a dot when the axis points straight at you) | On an axis, or along it from a remembered point |
| Grey plus | Guide Point |
| Small grey dot | Free: snapping is off while you hold `Alt` |

The line you are drawing turns red, green or blue when it runs along an axis, and pink when it is
parallel or perpendicular to an edge. Edges and faces inside groups give snaps too.

**Tracking from a point:** rest the pointer on an endpoint or a midpoint for half a second, then
move away. A dotted guide shows when you are in line with it. Two points can be remembered at once;
`Esc` forgets them.

**Referring to an edge:** rest on an edge for a moment, and lines drawn afterwards can snap
parallel or perpendicular to it.

**Locks** hold a direction while you move the pointer elsewhere, for example to take a height from
another point:

| Key | Locks to |
| --- | --- |
| `→` | the red axis |
| `←` | the green axis |
| `↑` | the blue axis (up and down) |
| `↓` | parallel or perpendicular to the edge you referred to |
| `Shift`, held | whatever line or plane is showing |

Press the same arrow again to unlock. Locks are cleared when the step is finished.

**Placing freely:** hold `Alt` while you move the pointer to turn snapping off, for example to put a
point close to a corner but not on it. The point lies exactly where the pointer is: on the face
under it, or else on the ground or the tool's plane. The marker becomes a small grey dot labelled
"Free", and snapping comes back when you let go of `Alt`. A lock you have already set, with an arrow
key or with `Shift`, still holds the point to its line or plane, but the point no longer jumps to
corners and edges near the pointer. A value you type is unaffected. **Push/Pull** then follows the
pointer along the face's direction without stopping at the far face, and **Rotate** and
**Protractor** give any angle, not only steps of 15°.

Tapping and releasing `Alt` alone opens the menu bar, as in most programs. Holding it while you use
the pointer does not. On some Linux desktops `Alt` and a drag moves the whole window: click, move
and click again instead of pressing, dragging and releasing.

## The drawing plane

**Rectangle**, **Circle**, **Polygon** and **Arc** draw flat shapes, so they need a plane. It is,
in this order:

1. the plane you lock with an arrow key: `↑` flat (like the ground), `→` upright and facing along
   the red axis, `←` upright and facing along the green axis;
2. otherwise the face under the pointer when you click the first point;
3. otherwise, when your first point is on empty ground or empty space (the axes, the origin and
   guides count as empty), a flat one through that point, unless you look almost level (less than
   about 15° up or down);
4. otherwise whichever of the flat plane and the two upright ones faces you most. This is what you
   get from a level view, where it is upright, and when you start on a corner or an edge of
   something already drawn: from the starting view that is upright too, which suits a door at the
   foot of a wall. Press `↑` there to draw flat.

A lock chosen this way lasts for one shape. The plane goes through your first point.

On a sloping face such as a roof, a rectangle's sides run with the slope and across it, lined up
with the red or green axis as seen from above. On an upright face its sides are level and plumb.

The **Line** tool has no drawing plane to choose: with nothing to snap to, its first point lies on
the ground, and the next ones stay at that height. When you look almost level, they go on an upright
plane facing you instead.

## Typing values

Whenever a tool shows a size in the measurements box, you can type the one you want and press
`Enter`. Just start typing: the digits go to the box.

- A bare number is in the unit chosen under **Units** (metres at first).
- `250mm`, `25cm` and `2.5m` always mean what they say.
- Use a dot for decimals. Commas separate several values: `4,3` is a width and a height.
- `Backspace` corrects, and `Esc` cancels.
- A value that cannot be used is marked in red.

What each tool accepts is described with the tool.

**Drawing from the keyboard:** with the Line tool, type `0,0,0` and press `Enter` to start at the
origin. Then press `→`, type `3` and press `Enter`; `←`, `2`, `Enter`; `→`, `-3`, `Enter`; `←`,
`-2`, `Enter`. You have an exact room outline of 3 m by 2 m, with a floor.

## Selecting

Use the [Select tool](./tools/basic.md#select) (`Space`). Click a face or an edge, hold `Ctrl` or
`Shift` for more, or drag a window around several things. What you select is what **Move**,
**Rotate**, **Scale**, `Delete` and **Make Group** work on.

## Looking around

| To | Do this |
| --- | --- |
| Turn the view | Drag with the middle button |
| Move sideways | `Shift` and drag with the middle button |
| Zoom | Turn the wheel (towards the pointer) |
| See the whole model | `Shift+Z`, or **View → Zoom Extents** |

The same can be done with the left button with the [camera tools](./tools/camera.md).

The **view cube** at the top right turns with the view:

- click a face, an edge or a corner to look from there;
- drag it to turn the view;
- its arrows turn the view by 45°;
- the buttons at its corners give the isometric view, zoom to the whole model, switch to parallel
  projection and show a grid on the ground.

**Parallel projection** (also in the **View** menu) draws without perspective, which suits plans
and elevations.
