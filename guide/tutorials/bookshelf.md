---
description: "Build a bookshelf in Boxelino from two sides and five boards, with exact sizes, groups, copies and a wood texture, in about fifteen minutes."
---

# A bookshelf

You will build a shelf 0.8 m wide, 0.3 m deep and 1.8 m tall, from two sides and five boards, each
18 mm thick. Along the way you use [Rectangle](../tools/draw.md#rectangle),
[Push/Pull](../tools/modify.md#push-pull), [Move](../tools/modify.md#move) with copies,
[groups](../organising.md#groups) and a [wood texture](../tools/materials.md#textures).

Sizes are in metres, the default unit, so 18 mm is `0.018`. Check that **Units** in the view bar says
**m**.

## 1. The first side

1. Press `R` for the Rectangle tool. Click the point where the red, green and blue lines meet, move
   the pointer a little up and to the right, then type `0.018,0.3` and press `Enter`.
   The rectangle is 18 mm wide and 0.3 m deep.
2. Press `P` for Push/Pull, click the rectangle, move up, type `1.8` and press `Enter`. It is now a
   thin standing board.
3. Press `Ctrl+A` to select it, then `G` to make it a group. A group is one object that nothing else
   sticks to, which is what you want for separate boards.

## 2. The second side

1. Press `M` for Move. Click the corner of the side at the red, green and blue point, then move the
   pointer to the right, along the red line.
2. Tap `Ctrl` to copy instead of move. The status bar says **Copy on**.
3. Type `0.782` and press `Enter`. The copy is placed 0.782 m to the right, so that the two sides
   are 0.8 m apart from outside to outside.
4. Press `Esc`, then `Space` to go back to the Select tool.

![The two sides of the shelf, standing apart.](../images/bookshelf-sides.png)

## 3. The first board

1. Press `R`. Click the bottom front corner of the *inner* face of the left side, move the pointer
   to the right and up the screen, type `0.764,0.3` and press `Enter`. That is the width between the sides, 0.8 m
   less two sides of 18 mm.
2. Press `P`, click the new rectangle, move up, type `0.018` and press `Enter`.
3. Press `Space` for the Select tool and triple-click the board, which selects everything
   connected to the place you click. Press `G` to make it a group.

![The first board, between the sides at the bottom.](../images/bookshelf-board.png)

## 4. Copy the board up

1. Press `M`. Click the bottom front corner of the board's left end, and move the pointer up.
2. Tap `Ctrl`, type `1.782` and press `Enter`. A copy is placed 1.782 m higher, so that its top is
   level with the tops of the sides.
3. Right away, type `/4` and press `Enter`. The copy becomes four copies spread evenly between the
   bottom and the top, so you now have five boards.
4. Press `Esc`, then `Space`.

The Outliner lists seven groups: two sides and five boards.

![The shelf with its five boards.](../images/bookshelf-boards.png)

## 5. Paint it with wood

1. In the **Materials** panel, open **Textures** and choose **Pine**, one of the eight textures
   Boxelino starts you with.
2. Press `Ctrl+A` to select everything, then `B` for the Paint Bucket, and click any part of the
   shelf. Everything you selected is painted.
3. Press `Esc`, then `Space`.

![The finished shelf, painted with a pine texture.](../images/bookshelf-wood.png)

## 6. Save it

Press `Ctrl+S` and name the file. It is saved as a `.boxe` file you can open again later. See
[Files](../files.md#new-open-and-save).

## Where next

- Make the shelf your own size: select a group and change it with [Scale](../tools/modify.md#scale),
  or start again with other sizes.
- Add a back panel, or move the boards to different heights.
- [Export](../files.md#export) the shelf for another program.
- Try the [box for 3D printing](./print-box.md).
