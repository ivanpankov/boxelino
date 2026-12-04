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
elsewhere. Pushing into a solid stops at its far side and cuts an opening there. A face pushed
level with another merges with it.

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
   steps of 15°.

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
