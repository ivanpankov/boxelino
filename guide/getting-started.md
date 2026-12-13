---
description: "Draw a floor, pull it up into a box 2.5 m high, type exact sizes, look around and save your first model in Boxelino, step by step."
---

# Getting started

In a few minutes you will draw a floor of 4 m by 3 m, pull it up into a box 2.5 m high, look
around it and save it.

<!--@include: ./parts/support.md-->

## Open Boxelino

Choose **Open Boxelino** at the top of this page. The app starts with an empty model. You see the
ground, the red, green and blue axes, and a short hint.

Around the 3D view are:

- the **menu bar** and, below it, a bar with undo, redo and the units;
- the **tool palette** on the left;
- the **panels** on the right;
- the **status bar** at the bottom, which says what the current tool expects next, and at its right
  end the **measurements box**, which shows sizes and takes the ones you type.

![The empty app: menu bar and view bar at the top, the tool palette on the left, the 3D view with the
axes, the view cube and the hint in the middle, the Entity Info, Outliner, Materials and Tags panels on
the right, and the status bar with the measurements box at the bottom.](./images/app-start.png)

## 1. Draw the floor

1. Press `R`, or choose **Rectangle** in the tool palette.
2. Click on the ground, a little right of the middle in the lower half of the view. That is the
   first corner.
3. Move the pointer up and to the left, so that the rectangle opens out. It lies flat on the
   ground.
4. Type `4,3` and press `Enter`.

![The rectangle's outline lying on the ground, opened up and to the left of the first corner. The
measurements box at the bottom right reads "Size 4,3", not yet entered.](./images/getting-started-rectangle.png)

You now have a face 4 m by 3 m. You did not need to click in the measurements box: typing a number
goes there by itself.

## 2. Pull it up

1. Press `P` for **Push/Pull**.
2. Move the pointer over your rectangle. The face turns orange.
3. Click it, then move the pointer up. The face follows, and the walls appear.
4. Type `2.5` and press `Enter`.

![The face being pulled up into a low box. The measurements box at the bottom right reads "Distance
2.5", not yet entered.](./images/getting-started-push-pull.png)

That is a box 4 m long, 3 m wide and 2.5 m high. It is bigger than the starting view: press `Shift+Z`
to see all of it.

![The finished box, seen whole from above one of its corners.](./images/getting-started-box.png)

## 3. Type exact sizes

Sizes are in metres unless you choose another unit under **Units** at the top right. You can also
name the unit as you type: `250mm`, `25cm` and `2.5m` always mean what they say. Use a dot for
decimals: a comma separates two sizes.

Not the size you wanted? Right after pushing or pulling, type another number and press `Enter`: it
replaces the last one.

## 4. Look around

- **Turn the view:** hold the middle mouse button and drag. The view turns around the point under
  the pointer.
- **Move sideways:** hold `Shift` and drag with the middle button.
- **Zoom:** turn the wheel. It zooms towards the pointer.
- **See everything:** press `Shift+Z`.
- **Look from a side:** click a face, an edge or a corner of the cube at the top right.

Without a middle button, press `O` (Orbit) or `H` (Pan) and drag with the left button. Press
`Space` to get back to **Select**.

## 5. Undo and redo

Press `Ctrl+Z` to take back the last step, and `Ctrl+Y` to bring it back. The two arrows at the top
left do the same.

## 6. Save your box

Press `Ctrl+S`, or choose **File → Save**. In browsers that let a page save files, you choose a
name and a folder; in others, such as Firefox, the file is downloaded (see [Files](./files.md#new-open-and-save)).
Either way you get a file ending in `.boxe`.
To open it again, use **File → Open…**.

## Where next

- [The basics](./basics.md): edges and faces, snapping and selecting.
- [Draw tools](./tools/draw.md) and [modify tools](./tools/modify.md).
- [Groups and components](./organising.md), to keep parts apart.
- [Files](./files.md): saving, autosave, import and export.

## Getting help

**Help → User Guide** opens this guide. **Help → About Boxelino** shows the version you are using and
links to the website, [boxelino.com](https://boxelino.com), to the support address,
[support@boxelino.com](mailto:support@boxelino.com), and to
[GitHub Issues](https://github.com/ivanpankov/boxelino/issues), where you can report a bug or suggest
an idea.
