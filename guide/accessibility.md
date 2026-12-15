---
description: "Use Boxelino by keyboard, with themes, UI scale, contrast and reduced motion, and what still needs a pointer."
---

# Accessibility

## Using the interface by keyboard

`Tab` and `Shift+Tab` move through the controls, and the one with the focus has an outline. The
menus, the Outliner, the scene tabs, the Materials list and the texture library each take one `Tab` stop; inside them use
the arrow keys, `Home` and `End`.

| Where | Keys |
| --- | --- |
| Menu bar | `←` `→` change menu, `↓` `↑` move inside it, `Esc` closes it |
| Outliner | `→` opens an item or steps into it, `←` closes it or steps out, `Enter` or `Space` selects, `Tab` goes through the row's buttons |
| Scene tabs | arrows move, `Enter` or `Space` shows the scene |
| Materials list | `Enter` or `Space` chooses a material; again, on the chosen one, edits it |
| Texture library | arrows, `Home` and `End` move, `Enter` or `Space` chooses a texture |

While a control has the focus, the keys it uses (`Space` and `Enter` on a button, and in the places
above also the arrows, `Home` and `End`) are not shortcuts; other keys still are. Click the 3D view
to give all keys back to it. A mouse click leaves no focus on a button.

## What still needs a pointer

Boxelino needs a pointer: a mouse, a finger or a pen ([touch and pen](./touch.md)). Drawing and picking
in the 3D view are done with it, though sizes and points can be [typed](./basics.md#typing-values).
So are dragging the edges of the panels and
the assistant pane, clicking the faces, edges and corners of the view cube, dragging or
double-clicking Outliner rows, and double-clicking labels in the view.

## Themes, size and contrast

Choose a light or dark **Theme**, or follow the operating system, and set the **UI scale** from
80 % to 200 %, both in [Preferences](./preferences.md#preferences). In Windows high-contrast mode
the interface takes the system's colours; material swatches, the view cube and the 3D view keep
their own.

## Reduced motion

When your system asks for reduced motion, view changes (from the view cube, **Zoom Extents**, the
view presets and the scene tabs) happen at once instead of gliding, a rejected value is marked in
red without shaking, and the cursor in the measurements box does not blink. Boxelino follows the
setting while it is open.
