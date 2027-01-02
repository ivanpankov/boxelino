---
description: "Push/Pull, Move, Rotate, Align, Scale, Fillet and Loop Cut in Boxelino: make solids, copy, turn, resize, round edges and cut loops."
---

# Modify tools

Several tools do something more with `Ctrl`. You can **hold** it as you click, or **tap** it: press
and release it on its own. A tap lasts until the step is finished or cancelled, and a second tap
takes it back. While a tap is in effect, the status bar says so. After a tap you can type the value.

## Push/Pull

Key: `P`

Turns a face into a solid, or cuts into one.

1. Move the pointer over a face. It turns orange.
2. Click it, or press on it.
3. Move the pointer along the face's direction, then click again or release. Or type the distance
   and press `Enter`; a negative distance goes the other way.

The distance starts at zero where you clicked, and snaps to the height of points and edges
elsewhere. Pushed into a solid, it also snaps to the solid's far side ("Far Face"): stop there to
cut an opening. Go on past it and the opening is cut all the same, and the rest of the distance
becomes a block beyond the far side, in a group of its own. A face pushed level with another merges
with it.

- Type another distance right afterwards to replace the last one.
- Double-click another face to push or pull it by the same distance.
- Tap `Ctrl`, or hold it as you click the second time, to keep the face you started from, building
  a new level on top of it.

## Move

Key: `M`

Moves the selection, or, with nothing selected, whatever you click.

1. Click a point to move from.
2. Click where that point should go (or drag from one to the other). Or type a distance, or an
   offset such as `1,0,0`.

The arrow keys keep the movement on an axis.

**Copying:** tap `Ctrl`, or hold it as you click the destination, to leave the original where it is
and put a copy at the new place. Right after copying you can type:

- a distance, to move the copy there exactly;
- `5x`, for five copies that far apart;
- `/5`, for five copies spread evenly over the distance.

All of it undoes in one step.

## Rotate

Key: `Q`

Turns the selection, or whatever you click.

1. A protractor follows the pointer and lies flat on the face under it, also on a face of a group
   or component, so you can turn something about that face's direction. The arrow keys choose the
   red, green or blue axis instead, before or after you click the center.
2. Click the center of the turn.
3. Click a point that gives the starting direction.
4. Click the new direction, or type the angle in degrees. Near the protractor the angle snaps to
   steps of 15°; hold `Alt` for any angle.

![A box being turned about the middle of its top: a round protractor lies flat there, the box is shown
at its new angle, and the measurements box reads "Angle 30.0°".](../images/rotate.png)

**Copying:** tap `Ctrl`, or hold it as you click the new direction, to turn a copy. Right after
copying, type another angle to change it, or `3x` or `/3` for several copies around the center.

## Align

No key until you [give it one](../preferences.md#keyboard-shortcuts); its button follows **Rotate**
in the palette, and it is in the **Tools** menu.

Turns a group or component so that one of its faces is parallel to another face.

1. Click a face of the group. The point you click stays where it is, and snaps to the face's
   corners, midpoints and edges.
2. Point at any other face. The group is shown turned; click to accept.

It takes the smallest turn; hold `Shift` to turn the other way round. At a right angle, such as a
floor face to a wall, the face turns to meet the side of the wall you see. If the face you click
belongs to a selected group, all selected groups and components turn together. Align only turns: to
bring the faces together, **Move** from a point on one to a point on the other. Use **Rotate** to
spin the group on the face. Loose edges and faces cannot be aligned (make a group first), and
neither can a locked group.

## Scale

Key: `S`

Select something, then click one of the grips on the box around it, and click or type to set the new
size.

- A corner grip scales evenly. A grip on an edge or a face scales only some directions.
- The grip that a click would take is orange, and stays orange while you scale with it.
- Where grips lie straight behind one another, as when you look straight along an axis in parallel
  projection, the click takes the one that scales the fewest directions: from straight above, a side
  grip leaves the height alone.
- Tap or hold `Ctrl` to scale from the center.
- Hold `Shift` while you set the size with the pointer to switch between even and uneven scaling.
- Type a factor (`2`), a factor for each axis (`2,1,1`), or a size with its unit (`500mm`). Of the
  factors for each axis, only those the grip scales are used: all three from a corner grip.

![A selected box with Scale: square grips at its corners, at the middle of its edges and at the middle
of its faces. The corner grip under the pointer is orange.](../images/scale-grips.png)

## Fillet

Key: `I`

Rounds an edge, or a corner of a flat face, with an arc of the radius you give. With one segment it
cuts the edge off flat instead (a chamfer).

1. Move the pointer over an edge. It is highlighted. To round the corner of a flat face, such as a
   rectangle drawn on the ground, point at the corner.
2. Click it, or press on it.
3. Move away from it, along the faces, and click again or release. The new outline is shown as you
   move, and the measurements box reads **Radius**. Or type the radius and press `Enter`.

It works on the outside edge of a box and on the inside edge of an L, and on edges where the faces
meet at any angle between about 10° and 170°. A straight run of edges between the same two faces, for
example a side that a line drawn across it split in two, is rounded as one.

- **Several edges:** select them first, then click one of them, or just type the radius. Where two of
  them meet at a corner, their roundings meet in a clean mitre. The four top edges of a box, or the
  four vertical edges of a plate, round together.
- **Segments:** the arc is made of 8 flat strips. Type a number with `s` (`12s`) to change it, and
  `1s` for a chamfer. Together with the radius, it is `0.05 4s`. The number is kept for the next
  fillet.
- **A radius that does not fit** is reduced to the largest the faces allow, and the status bar says
  so. A radius of zero or less changes nothing.
- Type another radius right afterwards to replace the last fillet.
- A line drawn across the edge, from one face to the other, stays visible over the rounded part.
- Double-click another edge to round it by the same radius.
- The strips of a rounded edge shade smoothly, and the lines where they meet the flat faces are
  hidden, so the flat faces keep their shading. The arc where a rounded edge ends against another
  face stays visible.
- Each fillet takes the material of the faces it was cut from: where they differ, the half of the
  strip nearer each face takes that face's material.

**What it cannot round.** It changes nothing and says why when:

- three of the edges at one corner are selected: round fewer of them at a time;
- two edges meet at a corner at different angles, as on a slanted prism;
- an edge ends where no other face meets it (an open sheet), or more than three faces meet at its end;
- the edge is soft or hidden, or part of a circle or an arc, such as the rim of a cylinder;
- the two faces lie in one plane.

A corner of a solid, where three edges meet, is not a corner of a flat face: round its edges
instead. Edges inside a group or component can be rounded once you open it, and a locked group
cannot.

## Loop Cut

Key: `U`

Cuts all the way round a solid in one step: for the line of a drawer, a band to push in, or a part to
scale into a taper. From one edge it cuts each four-sided face across to the opposite side, and goes
on from face to face until the cut closes into a loop.

1. Move the pointer over an edge, or over a face. The loop that would be cut is shown, through the
   middle. Over a face it starts from the side of the face nearest to the pointer, which is how you
   cut round a cylinder.
2. Click to choose it.
3. Move along the edge and click again, or press, drag and release. The cut follows, and its distance
   from the nearer end shows beside the pointer. A triangle marks the middle of the edge, and the cut
   snaps to it; hold `Alt` to place it freely. Two clicks without moving cut in the middle.

![A box with Loop Cut placing a cut: a loop runs round the box a quarter of the way along it, a label
beside the pointer reads 0.500m, and a triangle marks the middle of the top front edge](../images/loop-cut.png)

**Several cuts at once.** Before the first click, type a number and press `Enter`: `3` shows three
loops evenly spaced, and the next click makes them. There is nothing to place, so there is no second
click. `1` cuts in the middle, and `0` goes back to placing one cut by hand. The number is for that
click only; `Esc` clears it. The measurements box is labeled **Cuts** while a number you type would
be a number of cuts, and **Distance** while it would be a distance.

The new edges are selected afterwards, ready for **Move** or **Scale**, and one undo takes the whole
cut back. Erase them and the faces are whole again. A cut round a cylinder is a circle, and selects
as one.

**Typing a distance.** Instead of the second click, type:

- a distance from the end of the edge nearer to the pointer, and `Enter`; a negative distance is
  measured from the other end;
- `3x`, for three cuts evenly spaced, or `/4`, for four equal parts, up to 99 cuts. The number is for
  that cut only. Typed before the first click, these set the number of cuts as a plain number does.

**Changing the last cut.** Right after a cut, type to change it: a plain number is read as the cut
was given, as a number of cuts or as a distance. A length with its unit, such as `30cm`, is always a
distance, and `3x` or `/4` a number of cuts. Once you move the pointer on and another loop is shown,
what you type is for the next cut.

**Without the pointer:** select one edge, choose **Loop Cut** and type. The distance is from the lower
end of the edge, or for a level edge from its end nearer the origin. While the pointer rests on the
model and a loop is shown, a plain number is a number of cuts instead: move the pointer off the model,
or give the distance with its unit.

**Rounded edges.** A cut crosses a rounded or beveled edge through all its strips, straight across,
and a face with rounded corners counts as four-sided when it has four straight sides. So a box can be
cut all round after its edges were rounded. To cut across a rounded edge, point at it or at the arc
at its end. A cut stays clear of the rounded corner itself: a distance that would run into it is moved
to the nearest one possible, and the status bar says where.

**Where it stops.** As in other modelers, a cut ends at a face that does not have four sides, such as
the top of an L-shaped solid or the round end of a cylinder, at a face with a hole, and at a side
shared with more than one other face. Points along a straight side, such as one left by an earlier
cut, do not count as corners.

Loop Cut cuts what you are editing. [Open a group or component](../organising.md#editing-inside) to cut inside it;
a cut in a component shows in every copy.
