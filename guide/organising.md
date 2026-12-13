---
description: "Organise a Boxelino model with groups, components, tags and the Outliner, and edit inside a group without disturbing the rest."
---

# Organising a model

## Groups

Select some edges and faces and press `G` (or **Edit → Make Group**). The group is now one object:
a click selects all of it, and it no longer sticks to what it touches, so a line drawn across it
leaves its faces alone. **Move**, **Rotate** and **Scale** act on the group as a whole.

**Edit → Explode** (`Ctrl+Shift+G`) turns it back into loose edges and faces.

## Components

A component is a group whose copies stay alike. Select something and choose **Edit → Make
Component**, then copy it with [Move](./tools/modify.md#move) or [Rotate](./tools/modify.md#rotate).
Editing any one of the copies changes them all.

- **Edit → Make Unique** detaches the selected one, so that it can be changed alone.
- **Edit → Explode** turns it into loose edges and faces.

## Editing inside

Double-click a group or component to edit it. Everything else is dimmed, though it still gives
snaps. Press `Esc`, or click on nothing, to leave.

## Entity Info

The panel describes the selection:

- **nothing selected:** what you are editing, and how much is in it;
- **an edge:** its length;
- **a face:** its area, its front and back materials, and how many edges and holes it has;
- **a group or component:** its name (which you can change), tag, material, and whether it is
  hidden or locked; for a component, also its definition and how many instances there are;
- **several things:** totals.

## Outliner

The panel lists groups, components and section planes as a tree under **Model**.

- The arrow before an item opens or closes it. Items start closed, and entering a group or
  component opens the way to it.
- Click a name to select the item, and double-click it to edit inside it. Selected items have a
  filled row, however you selected them, and the Outliner opens and scrolls as needed to show a new
  selection. The item being edited has a bar at its left.
- The buttons on a row rename, explode, hide and lock a group or component.
- Drag an item by its name onto another group to move it inside, or onto **Model** to move it to
  the top. It stays where it is in the 3D view, and a group left empty is removed, all in one undo
  step. Nothing can be moved into or out of a component's contents or a locked group.

A **locked** group cannot be changed until you unlock it.

## Tags

Tags let you show and hide sets of groups and components together, for example "Roof" or
"Furniture".

- **+ Add tag** makes a tag.
- Select groups or components and use the tag's arrow button (⮕) to give them that tag.
- The eye hides or shows everything with the tag.
- ✎ renames a tag, and ✕ deletes it.

The number beside a tag counts what carries it.
