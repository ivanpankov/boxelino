---
description: "Paint faces and groups with colours and generated textures in Boxelino using the Paint Bucket and the Materials panel."
---

# Materials tools

## Paint Bucket

Key: `B`

Choose a material in the **Materials** panel, then click:

- a face, to paint the side you see (if the face is part of a selection, all selected faces);
- a group or component, to paint it as a whole. Its faces that have no material of their own show
  that one; faces you painted before grouping keep their paint.

With the Paint Bucket:

- `Alt` and click picks up the material under the pointer;
- `Ctrl` and click paints the connected faces that have the same material;
- `Shift` and click on a face replaces that material everywhere in what you are editing;
- `Shift` and click on a group paints the group and removes the paint of everything inside it (every
  face and every group in it), so all of it shows the new material. One undo brings the old paint
  back. A component is painted as with a plain click, because its faces are shared by every copy of
  it;
- `Ctrl+Shift` and click replaces it on the connected faces only.

## The Materials panel

The panel (**View → Materials**) shows the materials as swatches.

- Click a swatch to choose it for painting.
- **Properties**, under the swatches, shows and hides the chosen material's **Name**, **Colour** and
  **Opacity**. While they show, choosing another swatch shows its properties. Double-clicking a
  swatch chooses it and shows its properties in one go. A material that is not fully opaque lets you
  see through.
- Choosing a colour shows it at once, on the swatch and on everything painted with the material, while
  the colour picker is open. Closing the picker keeps the last colour as one undo step, however many
  you tried. `Esc` brings back the colour you started with and adds no step. A swatch shows a new
  colour, name or opacity as soon as it is set.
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
- The material's colour tints the texture, so its field is named **Tint**: white shows the texture as
  it is, and another colour darkens or colours it. A tint can only darken or shift the texture, never
  lighten it, so blue on an orange wood gives a grey. The model follows the colour picker while you
  choose. **Opacity** works as for any material.
- The pattern is laid out on the model, not on each face: faces in one plane line up, a floor
  follows the red and green axes, and on a wall or a roof the pattern runs along the face with its
  up direction pointing up the slope. A group you move or copy takes its pattern with it.
- **Hidden Line** and **Monochrome** show no textures, and **X-ray** shows them see-through.
- Up to 255 different textured materials are drawn at once; further ones show their colour.
- Export carries no textures. A textured material is exported as the texture's average colour times
  the material's colour.

## Your own images

To use a picture of your own, such as a particular brick, a photographed floor or a company's
cladding, open **Textures** and press **Import Image…**. Choose a PNG, JPEG or WebP file of up to
20 MB and 16384 pixels on a side. The **Import Image** dialog opens with the file's name and a
preview of the picture repeated three by three. Press **Import** (or `Enter`) to add it. The model
gets a material named after the file (with a number after it when that name is taken), white so the
picture shows as it is, and it becomes the one to paint with. Its **Properties** open with the focus
on **Width**, so you can type the real size of the picture at once. Adding it is one undo step.
**Cancel**, `Esc`, a click outside the dialog and cancelling the file dialog change nothing, and a
file Boxelino cannot read or that is too large is refused with a message.

- One repeat of the picture starts 1 m long on its longer side, with the other side in proportion.
  Set **Width** and **Height** to the size the picture has in real life (they are not linked, so type
  both). **Turn 90°** works as for the library textures.
- The picture is kept inside the model, so a saved `.boxe` file shows it on any machine, even when
  the original is gone. To keep files small it is scaled down to at most 1024 pixels on its longer
  side and saved as a JPEG: expect about 100 to 300 KB for a photograph. A photo that was taken
  sideways is turned upright, and everything else the file held, such as where it was taken, is
  dropped.
- Transparent parts of a picture become white, so the material's **Tint** shows through them: a
  black logo on a transparent background, on a blue material, shows black on blue. Faces do not
  become see-through because of a picture; only **Opacity** does that.
- The top of the picture points up the wall or up the slope of a roof, and towards green on a floor.
  Seen from the side it is painted on, it reads the right way round on every wall and on the back of
  a face.
- A photograph that does not tile shows seams where it repeats. Tick **Make seamless** in the
  dialog (see below), or choose the picture's size so that one repeat covers the surface.
- Each picture takes about 1.3 MB of graphics memory while it is drawn, so a model with very many
  pictures can be slow on a small graphics card.
- A picture is only ever drawn from the model itself: Boxelino never loads one from the web or from
  another file, even if a file names one. A picture that cannot be read shows the material's colour,
  and the file keeps it as it was.
- Export carries no pictures. A material with a picture is exported as the picture's average colour
  times the material's colour.
- Importing through **File → Import**, dragging a file in, and pasting are not supported, and
  neither is changing the picture of an existing material (import it again instead). Claude can list a picture material (as `image`, with its size and turn) and paint with
  it, but cannot import one.

### Making a picture seamless

Ticking **Make seamless** in the Import Image dialog turns the picture into a tile that repeats left
to right and top to bottom without a visible edge, so a wall or a floor larger than one repeat shows
no lines and no bands of light and dark. It is off when the dialog opens, and then the picture is
added as it is. The preview shows the result repeated three by three, and follows each change.

- **Even out lighting** (on) first removes slow changes of brightness across the picture, such as
  one side lit more than the other, which would show as a band at every repeat. Detail smaller than
  about a tenth of the picture is kept. Turn it off to keep a brightness change you want.
- **Seam width** (5 % to 25 %, starting at 12 %) is the share of the picture that is used to join
  each pair of opposite edges. Boxelino finds the least visible line through that strip and softens
  it a little. A wider seam hides more, and gives up more of the picture. The preview changes when
  you let go of the slider, or at each key press when you move it with the arrow keys.
- The tile is smaller than the picture by the seam in each direction: a 1200 by 800 picture at
  12 % gives a tile of 1056 by 704 pixels. It is then kept at most 1024 pixels on its longer side,
  and starts 1 m long on that side like any imported picture, so set **Width** and **Height** as
  usual.
- The same picture with the same settings always gives the same tile. It is made on your computer;
  nothing is sent anywhere.
- A picture under 64 pixels on its shorter side is too small to make seamless. The checkbox is
  unavailable and the dialog says why, and **Import** adds the picture as it is.
- A picture already in the model cannot be made seamless afterwards. Import the original file again
  with **Make seamless** ticked: it gives a better result than the stored, smaller copy.

Make seamless suits pictures of surfaces with no pattern of their own: stone, concrete, plaster,
wood grain, fabric, grass and sand. It does not suit:

- regular patterns, such as bricks and tiles, because the joints on the two sides will not line up;
- a picture with one distinct feature, such as a knot or a stain, which is then repeated in every
  tile;
- a photo taken at an angle, whose far side is smaller than its near side.

## My Textures

A picture you imported belongs to the model it was imported into. To use it, or a library texture
with a colour and size you set, in other models too, keep a copy in **My Textures**. Nothing is kept
unless you ask: importing a picture does not add it.

- **Save to My Textures** is the last row of a textured material's **Properties**. It keeps the
  material as it is: name, texture, size of one repeat, turn, colour and opacity. A size you just
  typed is kept even if you press the button without leaving the field. A status message confirms
  it. Saving does not change the model, and is not an undo step. A material without a texture, or
  with a texture Boxelino cannot draw, has no such button.
- **My Textures** is a choice in the **Group** list of the library, and its textures come first when
  all groups show. Each is named with its group, for example "cladding, My Textures". The one that
  looks like the chosen material is marked. With none saved, the group says how to save one.
- **Choosing** a saved texture works as for the library: it makes current the model's material that
  looks the same (same texture, size, turn, colour and opacity), or else adds a copy to the model,
  as one undo step. A name the model already has gets a number after it.
- **A name already saved.** Saving a different texture under a name that is already in My Textures
  asks whether to **Replace** it, **Keep both** (the new one is saved as "name 2", and the material in
  the model keeps its name) or **Cancel** (`Esc` does the same). Saving the same texture twice adds
  nothing and says it is already there.
- **Remove Textures…**, under **Group**, lists the saved textures with a checkbox each, none ticked.
  **Select all** ticks every one. **Remove** is unavailable until you tick one, shows how many you
  ticked, and asks for confirmation. Removing is not an undo step.
- **Models keep their own copy.** A texture you choose is stored in the model like an imported
  picture, so a saved `.boxe` file looks the same on a computer where My Textures is empty. Removing
  a texture from My Textures changes no model, and editing a material in a model does not change My
  Textures.

My Textures is kept on this computer only and is never sent anywhere. In the desktop app it is
kept by the app; in the browser it is kept by the browser for this site's address, so clearing the
site's data erases it, and another browser, another computer or the desktop app has its own. A
texture used in a saved `.boxe` file is safe in that file. See
[where your data is kept](../files.md#where-your-data-is-kept).

Claude can use the textures too: see [Claude Code](../claude-code.md) and
[AI assistant](../ai-assistant.md).
