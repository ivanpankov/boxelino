---
description: "Offset, Follow Me, Tape Measure, Protractor and Section Plane in Boxelino, and how guides help you place things exactly."
---

# Construction tools

**Guides** are dashed helper lines and points. They snap like edges (hold `Shift` to stay on one),
are never part of a face, and are shown or hidden with **Guides** in the view bar. Remove one with
the Eraser, or all of them with **Delete Guides**.

## Offset

Key: `F`

Draws a copy of a face's outline, inside or outside it. Click a face (or select connected edges
first), move in or out and click, or type the distance. A negative distance goes the other way, and
an offset that would collapse the shape stops short of that.

Type another distance right afterwards to replace it, or double-click another face to repeat it.

## Follow Me

Key: `W`

Sweeps a flat shape along a path: a pipe, a moulding or a turned shape.

1. Draw the path, and a face at one end of it, upright to the path.
2. Select the path's edges.
3. Choose **Follow Me** and click the face.

Before: the path is selected, and a circle stands upright at its end.

![A path of two straight edges with one corner, selected, and an upright circle around one of its
ends.](../images/follow-me-before.png)

After a click on the circle: it has been swept along the path into a pipe.

![A round pipe that follows the path round its corner.](../images/follow-me-after.png)

## Tape Measure

Key: `T`

Click two points to measure between them. The same two clicks also leave a guide:

- starting on an edge and moving away from it makes a guide line parallel to the edge, at the
  distance you click or type;
- starting on a point makes a guide point where you finish.

To measure without leaving a guide, tap `Ctrl` (press and release it on its own). Tap again to turn
guides back on. The status bar shows which it is.

**Resizing the whole model:** right after measuring, type the length that the measured distance
should have. Boxelino asks "Resize the model?" before doing it.

## Protractor

Key: `K`

Makes a guide line at an angle. Click the center, then a starting direction, then the angle. Type
degrees (`30`) or a slope (`1:2`). The protractor lies on the face under the pointer, or on the
plane you lock with an arrow key. Near the protractor the angle snaps to steps of 15°; hold `Alt` for
any angle.

## Section Plane

No key until you [give it one](../preferences.md#keyboard-shortcuts); find it in the palette or the
**Tools** menu.

Click a face to place a plane on it that cuts the model open. How to move it and switch it on and
off is under [Section planes](../presenting.md#section-planes).
