---
description: "Draw and move the view with your fingers or a pen in Boxelino on a tablet or touch laptop, with a loupe, a number keypad and offline use."
---

# Touch and pen

Boxelino works on a tablet or a touchscreen laptop, with fingers or a pen, and no mouse or
keyboard. This page is about what is different. The tools, and what they do, are the ones in the
[tool pages](./tools/basic.md).

::: warning Not tried on real tablets yet
Touch and pen were built and checked with a simulated touchscreen in Chrome. They have not been
tried on an iPad or an Android tablet, in Safari, or with a real pen, so expect rough edges.
:::

## Aim, then lift

A mouse has a pointer you can see before you click. A finger covers the spot it touches, so
Boxelino splits the click in two: **touch and slide to aim, lift to place.**

- While your finger is down on the 3D view, the tool shows its preview and snaps just as it does
  under the mouse pointer: the endpoint, midpoint and axis markers, and the lengths.
- Lifting the finger clicks where you lifted. So to draw a line you touch the first point, slide
  until the marker is where you want it, and lift; then touch, slide and lift for the second.
- To click nothing, slide off the 3D view before you lift.
- With the Select tool, a finger drags a selection box, and with the Eraser it swipes across edges,
  as the mouse does.

### The loupe

While you aim, a round magnifier appears beside your finger. It shows what is under the fingertip at
twice the size, with the snap marker, so you can see exactly the point you are about to place.

## Moving the view

Use two fingers, whatever the tool:

- **Drag** to pan.
- **Pinch** to zoom.
- **Twist** to turn the model about the vertical axis.

Dragging the [view cube](./basics.md#looking-around) with one finger orbits. With Orbit, Pan or
Zoom chosen, one finger works the camera. Moving the view keeps what you are doing: a line you are
drawing goes on from its last point.

A quick tap with two fingers undoes, and with three fingers redoes, on systems that pass such a tap
on to the page (Windows does). The modifier bar below has Undo and Redo buttons for the others.
With a mouse or trackpad as the main pointer the bar leaves them out, because the view bar above
has them.

## The modifier bar

Without a keyboard there is no `Shift`, `Ctrl` or `Esc`. The **modifier bar** carries them. It sits
under the view bar and shows when you use a tablet, or as soon as a finger or pen has been used.
**View → Modifier Bar** shows or hides it.

- It has the active tool's switches: Copy, From center, Uniform, Inscribed, Lock inference,
  Place freely, Flip, the Eraser's Hide, Soften and Unsoften, the Paint Bucket's Sample, Fill and
  Replace, and the red, green and blue locks.
- It always has Finish, Cancel, Delete, Select All and Deselect. On a touchscreen it also has Undo
  and Redo.
- With Select it adds **Add**, **Toggle** and **Subtract**: tap one, and the next tap adds to the
  selection, toggles in or removes, instead of replacing it.

## Typing a size

Touch the measurements box and a **keypad** opens above it, with the digits, the decimal point,
minus, the units (`mm`, `cm`, `m`), `x` for width by depth, `/`, brackets, Backspace and Enter. The
system keyboard stays shut. Press Enter to apply the size, and `Esc` or a tap elsewhere to close
the keypad. From a keyboard, `Tab` to the box and press Enter or Space.

## A menu for what you press

In the Select tool, **press and hold** a finger on something. A menu opens for it: Select
connected, Group, Erase and Entity Info. Pressing selects what is under your finger, unless it is
selected already, so a press on part of a selection keeps the selection. A tap elsewhere or `Esc`
closes the menu, and the arrow keys move through it. Pressing on nothing opens no menu.

## The tablet layout

When a touchscreen is the main pointer, the screen is laid out for fingers:

- The tools sit in a bar along the bottom, with the modifier bar above it, and the measurements
  box and status bar between that and the view.
- The panels (Outliner, Materials and the others) are out of the way. The **Panels** button in the
  view bar slides them over the view, from the right, or from the bottom when the screen is
  upright. Its **Close** button, or `Esc`, closes them.
- Buttons are at least 44 pixels across.

A touch laptop with a trackpad keeps the [desktop layout](./basics.md).

## Pen

A pen that hovers drives the tools as a mouse does: previews and snapping follow the tip before it
touches, and both click–move–click and press–drag–release work. A pen that does not report hover
aims and places on lift, as a finger does.

The first time the pen touches the view, **pen mode** turns on:

- Fingers then only move the view: one finger orbits, two pan, and pinch and twist work as above.
- A palm resting beside the pen is ignored while the pen is down and for half a second after.
- The **Pen** button on the modifier bar shows the mode and turns it on or off. Boxelino remembers
  your choice.

## Install it, and use it offline

The web app can be installed: on an iPad choose **Share → Add to Home Screen**, on an Android
tablet or in Chrome and Edge use the browser's **Install** command. It then opens like an app,
without the browser's bars.

After the first visit it also works **offline**: the page, its scripts and its icons are kept on
the device, so opening, editing and saving [files](./files.md) need no network. A new version
takes over the next time you start the app, never in the middle of a session. The
[desktop app](./desktop-app.md) does not need this.

## What does not work yet

- There are no hover cues with a finger: the preview appears while it touches the view.
- A key held down, such as `Shift` or `Ctrl`, is a button on the modifier bar instead.
