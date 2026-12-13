---
description: "Model a small box with round corners and 2 mm walls in Boxelino, then export it as an STL file for a 3D printer, step by step in millimetres."
---

# A box for 3D printing

You will model a small box, 60 mm long, 40 mm wide and 30 mm tall, with round corners and walls 2 mm
thick, and export it as an STL file for a 3D printer. You use [Rectangle](../tools/draw.md#rectangle),
[Fillet](../tools/modify.md#fillet), [Push/Pull](../tools/modify.md#push-pull),
[Offset](../tools/construction.md#offset) and [Export](../files.md#export).

## 1. Work in millimetres

Printed parts are small, so set **Units** in the view bar, at the top right, to **mm**. The numbers
you type now mean millimetres, and sizes are shown in millimetres.

## 2. A rectangle with round corners

1. Press `R` for the Rectangle tool. Click the point where the red, green and blue lines meet, move
   the pointer a little up and to the right, type `60,40` and press `Enter`.
2. Press `Shift+Z` to fit the view to it.
3. Press `I` for the Fillet tool. Point at one corner of the rectangle and click it, move away from the
   corner along the edges, type `4` and press `Enter`. The corner is rounded with a radius of 4 mm.
4. Do the same with the other three corners.

![A rectangle with four rounded corners.](../images/print-box-corners.png)

## 3. Pull it up

Press `P` for Push/Pull, click the rectangle, move up, type `30` and press `Enter`. You have a solid
60 by 40 by 30 mm.

![The rounded box as a solid.](../images/print-box-solid.png)

## 4. Hollow it out

1. Press `F` for the Offset tool and click the top face. Move the pointer *inside* its outline, type
   `2` and press `Enter`. A second outline 2 mm inside the first is drawn: it will be the inside of the
   wall.
2. Press `P`, click the face inside the new outline, move down, type `28` and press `Enter`. The
   inside is cut 28 mm deep, which leaves a floor 2 mm thick.
3. Press `Space` to go back to the Select tool.

![The finished box, open at the top, with thin walls.](../images/print-box-hollow.png)

## 5. Export it for printing

1. Choose **File → Export…**.
2. Choose **STL (3D printing, millimetres)** and **The whole model**, then choose **Export**.
3. Name the file and save it. In Firefox the file is downloaded instead.

![The Export dialog with STL chosen.](../images/print-box-export.png)

The STL file is in millimetres, as printers expect, and measures 60 by 40 by 30 mm. Open it in your
printer's slicing program to print it. Boxelino warns you if what you export is not a closed solid,
which a printer needs.

## Where next

- Make a lid: draw a second rectangle on the ground beside the box, round it the same way, pull it up
  2 mm, and offset and pull down a rim that fits inside the walls.
- Change the walls or the radius, which you can do from the start with other numbers.
- Try the [bookshelf](./bookshelf.md).
