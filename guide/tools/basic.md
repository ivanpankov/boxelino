---
description: "Boxelino's basic tools: Select, Line and Eraser, with their keys, clicks, drags and what each does."
---

# Basic tools

## Select

Key: `Space`

- Click a face or an edge to select it. Clicking one piece of a circle, arc or polygon selects the
  whole curve.
- `Ctrl` and click adds, `Shift` and click adds or removes, `Ctrl+Shift` and click removes.
- Double-click a face to select it with its edges, or an edge to select it with its faces.
- Triple-click to select everything connected.
- Drag from left to right to select what lies wholly inside the window. Drag from right to left to
  select everything the window touches.
- Click on nothing, or press `Esc`, to deselect.

Double-click a [group or component](../organising.md) to edit inside it; `Esc` or a click on
nothing leaves it again.

`Ctrl+A` selects everything, and `Delete` erases the selection.

## Line

Key: `L`

Click the start, then each next point. The chain ends when you press `Esc`, double-click, or click
back on the start. You can also press, drag and release to draw a line in one movement; the chain
then goes on from its end. A closed loop in one plane becomes a face, and a line across a face
splits it.

In the measurements box:

- a length, such as `2.5`, goes that far in the direction you are pointing, or along a locked axis;
  a negative length goes the other way;
- `3,2,0` is a point, measured from the origin; typed before the first click, it starts the line
  there;
- `[1,0,0]` is a point measured from the start of the line.

## Eraser

Key: `E`

Click an edge, or drag across several. Clicking a guide, or a group or component, removes it.
Erasing one piece of a curve erases the whole curve. The Eraser does not erase faces: select a face
and press `Delete`, or erase one of its edges.

- `Shift` hides edges instead of erasing them.
- `Ctrl` softens them: a soft edge is not drawn, and the faces beside it look like one smooth
  surface.
- `Ctrl+Shift` brings back hidden and soft edges. Turn on **Hidden Geometry** to see them first.
