---
description: "Paint faces and groups with colours and generated textures in Boxelino using the Paint Bucket and the Materials panel."
---

# Materials tools

## Paint Bucket

Key: `B`

Choose a material in the **Materials** panel, then click:

- a face, to paint the side you see (if the face is part of a selection, all selected faces);
- a group or component, to paint it as a whole. Its faces that have no material of their own show
  that one.

With the Paint Bucket:

- `Alt` and click picks up the material under the pointer;
- `Ctrl` and click paints the connected faces that have the same material;
- `Shift` and click replaces that material everywhere in what you are editing;
- `Ctrl+Shift` and click replaces it on the connected faces only.

## The Materials panel

The panel (**View → Materials**) shows the materials as swatches.

- Click a swatch to choose it for painting.
- **Properties**, under the swatches, shows and hides the chosen material's **Name**, **Colour** and
  **Opacity**. While they show, choosing another swatch shows its properties. Double-clicking a
  swatch chooses it and shows its properties in one go. A material that is not fully opaque lets you
  see through.
- **New** and **Copy** add a material. **Delete** removes the chosen one, and takes it off
  everything that used it (undo brings it back).
- **In model** shows only the materials in use.

## Textures

Under the swatches, **Textures** opens a library of 26 patterns drawn by the app: woods, brick,
tiles, stone, plaster and concrete, metals and fabric. **Group** narrows the list. Click a texture,
or move with the arrow keys (`Home` and `End` go to the ends) and press `Enter`, to choose it for
painting. The model gets a material named after the texture, or reuses the one it already has. Then
paint with it as with any material. Choosing is one undo step.

- A textured material's swatch shows the texture. Its **Properties** add **Width** and **Height**,
  the size of one repeat in your display unit, and **Turn 90°**. A size must be above zero.
- The material's **Colour** tints the texture: white shows it as it is, another colour darkens or
  colours it. **Opacity** works as for any material.
- The pattern is laid out on the model, not on each face: faces in one plane line up, a floor
  follows the red and green axes, and on a wall or a roof the pattern runs along the face with its
  up direction pointing up the slope. A group you move or copy takes its pattern with it.
- **Hidden Line** and **Monochrome** show no textures, and **X-ray** shows them see-through.
- Up to 255 different textured materials are drawn at once; further ones show their colour.
- Export carries no textures. A textured material is exported as the texture's average colour times
  the material's colour.
- A material with a picture from an older file keeps the picture, but it is not drawn: its colour
  shows.

Claude can use the textures too: see [Claude Code](../claude-code.md) and
[AI assistant](../ai-assistant.md).
