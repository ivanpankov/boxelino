# Changelog

Boxelino follows [Semantic Versioning](https://semver.org/): a major version for changes that break
saved `.boxe` files or how people work, a minor version for new features, a patch version for fixes.
The version lives in `package.json` and is shown in Help → About. Newest first.

## 2.1.0 - 2027-01-02

Adds the Loop Cut tool and attachments for the assistant, and fixes several drawing problems.

- **Loop Cut**, a new tool in the Modify group (key `U`). It cuts all the way round a solid in one
  step, from face to face across their opposite sides, also across rounded and beveled edges. Type a
  number before you click for that many even cuts, or click and place one cut with the pointer, with
  the middle marked. You can also type a distance, `3x` for three even cuts or `/4` for four equal
  parts, and with one edge selected type it without the pointer. The guide's Modify tools page
  explains where a cut stops. The assistant and Claude Code can cut loops too.
- **Attach pictures and PDFs to an assistant message.** Show Claude a photo, a sketch, a floor plan
  or a screenshot. Press **Attach** beside **Send**, paste a picture into the message box, or drop
  files on the pane. They wait above the message box with their names and sizes, each with a button
  named "Remove" and the file's name, and a message can be only files. PNG, JPEG and WebP images (up to
  20 MB and 16,384 px a side) and PDF files (up to 20 MB, not locked with a password) are taken; any
  other file is refused with a message. A message holds at most 10 files and a conversation about 20 MB
  of attachments, checked when you attach, and **New chat** makes room. Images are scaled down to what
  Claude reads and sent as JPEG; a PDF is sent as it is. A sent message shows its pictures and PDFs
  above its text. If Anthropic cannot read a file, the message and its files go back in the message
  box so you can remove the file and send again. Attachments live only for the chat: they are not saved
  in documents, autosaves or the browser. The guide's AI assistant and Privacy pages explain it.
- **`Ctrl+K` works while you type in the assistant's message box.** It closes the pane, and again
  opens it. Before, the key did nothing there, and a browser took it for its address bar.
- **A line stays visible when you round the edge it crosses.** A line drawn across an edge, from one
  face to the other, is now drawn over the rounded or chamfered part as well. Before, it disappeared
  there. A line that only reaches the edge still ends where it did.
- The desktop app's update check uses a newer `semver` (7.8.6), which fixes a slow pattern in how it
  reads version ranges.
- **Drawing a shape over existing edges gives it a face.** A rectangle, circle, polygon or closed
  chain of lines drawn where all its edges already were, such as across the top of an open box, made
  nothing before. It now makes the face, if nothing inside the shape has one.
- **A rectangle from corner to opposite corner reaches the corner.** Started on a corner or an edge,
  the Rectangle tool could choose an upright plane from the view and flatten a rectangle meant to go
  across, such as the top of a box. The plane now turns to hold both corners.

## 2.0.0 - 2026-12-23

The built-in texture library is replaced by a list of textures, **Textures**, that you shape yourself.
That changes how you find textures, which is why this is a new major version. Your models and `.boxe`
files are not changed: a file saved with a built-in texture still opens and shows it.

- **One list of Textures.** Under the Materials panel's swatches, **Textures** is now a single list
  instead of a built-in library of 26 textures. A new list starts with eight textures, **Oak**, **Pine**,
  **Red brick**, **Ceramic tile**, **Granite**, **Concrete**, **Brushed steel** and **Fabric**. Remove
  any of them with **Remove Textures…**, and they do not come back. The textures sit in groups (Wood,
  Masonry, Tile, Stone, Surfaces, Metal, Fabric, your own groups, and **Other**), and **Group** above
  the thumbnails shows one group. A thumbnail is named with its group, such as "Oak, Wood".
- **Groups.** A textured material's **Properties** have a **Group** field that suggests the groups
  you have; type a new one to make it, and leave it empty for none. Capital letters and spaces at the
  ends do not make a new group. **Save to Textures** keeps the group.
  A file can carry groups, and an older version opens it and ignores them.
- **Get Textures…** shows packs of textures published on the internet, one for each group, with the
  size of each download. Choose a pack, tick the textures you want in a list by group, and add them.
  Only the pack you choose is downloaded, only when you press the button, and nothing about you or
  your models is sent. If the internet cannot be reached the dialog says so and offers **Try again**.
- **Import from .boxe…** adds the textures of any Boxelino file on your computer, a model or a pack,
  after you tick which ones. Plain colours and textures this version cannot use are left out, and
  the dialog says how many. Send a `.boxe` file with textures to share them.
- **Import Image…** now also adds the picture to Textures, and its dialog asks for a **Group** and
  the real size, **Width** and **Height**, which follow each other in proportion. A size of zero is
  refused. If storage refuses, the model keeps its material and a message says so. Afterwards the focus
  is back on **Import Image…**.
- The group boxes of the removal and adding lists tick or clear a whole group, with a mixed state when
  only some are ticked.
- Claude (the assistant and Claude Code) reads and uses your Textures list: `list_textures` gives its
  textures with their groups, and `create_material` takes one by its id or by its name. It uses only
  what is in your list, and with an empty list it tells you to add some. The materials list shows each
  material's group.
- The desktop app may now connect to the texture packs' repository, and only to it, besides the
  Anthropic API.

- **Oak is now one sheet of crown-cut oak veneer** instead of planks: light honey-coloured wood with
  soft fine grain, pale flecks and long cathedral arches, and no joints. It repeats every 1200 × 600 mm
  without a visible edge. An Oak already in your Textures list keeps its old picture; the new one is in
  the Wood pack of **Get Textures…**. A file from before 2.0 that uses the built-in Oak shows the new
  look.

- **Walnut is now one sheet of walnut veneer** instead of planks: mid brown, with soft wavy bands and
  long flames, and no joints. It repeats every 1200 × 600 mm without a visible edge, and a Walnut
  already in your Textures list keeps its old picture, as with Oak.

- **Pine is now one sheet of pale pine** instead of planks: wide, soft growth bands that flow round
  a knot, and no joints. It repeats every 1200 × 600 mm without a visible edge, and a Pine already in
  your Textures list keeps its old picture, as with Oak.

- **Cherry is now one sheet of straight-grained cherry** instead of planks: a warm red-brown with fine
  fibres, short pale dashes and a soft mottle, and no joints. It repeats every 1200 × 600 mm without a
  visible edge, and a Cherry already in your Textures list keeps its old picture, as with Oak.

- **Birch is now one sheet of whitewashed birch** instead of planks: very pale, with faint fine grain
  and a few small knots, and no joints. It repeats every 1200 × 600 mm without a visible edge, and a
  Birch already in your Textures list keeps its old picture, as with Oak.

- **Plywood now looks like rotary-cut plywood:** pale, with broad soft bands that loop into long
  islands, and no joint around the sheet. It repeats every 2440 × 1220 mm without a visible edge, and a
  Plywood already in your Textures list keeps its old picture, as with Oak.

- **Dark planks is now Dark wood**, one sheet instead of planks: deep brown, with fine pores and a
  few long, wandering veins, and no joints. It repeats every 1200 × 600 mm without a visible edge. A
  Dark planks already in your Textures list keeps its old picture and name, as with Oak.

- **A colour you choose now shows while the picker is open.** In a material's **Properties**, the model
  and the swatch follow the colour as you move through the colour picker, for plain and textured
  materials. Closing the picker keeps the last colour as one undo step, and `Esc` brings back the old
  colour and adds no step. The field for a textured material is now named **Tint**, since the colour
  multiplies the texture: white leaves it as it is, and a tint can darken or shift it but not lighten
  it. Fixed: a swatch kept its old colour after you changed the colour, the opacity or the name.
- **Textures are kept for use in any model.** A textured material's **Properties** have **Save to
  Textures**, which keeps a copy with its group, size, turn, colour and opacity; nothing is kept unless
  you press it. Saving under a name already used asks whether to **Replace** it, **Keep both** or
  cancel. **Remove Textures…** lists the list's textures with checkboxes and **Select all**, and asks
  before removing. A model keeps its own copy of a texture it uses, so a saved file looks the same where
  the list is empty. They are kept on your computer only: the browser keeps them for this site's
  address, so clearing the site's data erases them, and the desktop app keeps its own.
- **Import Image…** now opens an **Import Image** dialog with a preview of the picture repeated three
  by three, and **Make seamless** to turn a photograph of stone, concrete, plaster, wood, fabric,
  grass or sand into a tile that repeats without a visible edge. **Even out lighting** removes slow
  changes of brightness that would show as a band at every repeat, and **Seam width** (5 % to 25 %)
  sets how much of the picture is used to join the edges. The preview follows each setting, and
  **Import** adds the material as before. Make seamless is off at first, so a plain import is
  unchanged; the tile is smaller than the picture by the seam width and is made on your computer, the
  same every time. **Cancel**, `Esc` and a click outside add nothing. A picture under 64 pixels
  cannot be made seamless. Files saved with such textures still open in 1.6.
- **Import Image…** in the Materials panel's Textures makes a texture from your own PNG, JPEG
  or WebP picture (up to 20 MB). It becomes a material named after the file, white so the picture
  shows as it is, with its properties open. Pictures are
  drawn on faces, groups and components like the other textures, tinted by the material's colour,
  upright and never mirrored from the side they are painted on. The picture is kept inside the `.boxe`
  file, scaled to at most 1024 pixels and saved as JPEG (transparent parts become white and metadata
  such as where a photo was taken is dropped). Export gives a picture's average colour; Claude's
  materials list shows it as `image`. Files saved with picture textures still open in 1.6.
- Textures now run unbroken round a rounded edge. On a fillet, or any rounded surface, the pattern used
  to swirl and stretch, and more so the further the model was from the origin; now each rounded
  surface is laid out flat as one piece, so bricks, boards and pictures follow the curve. Flat faces
  are placed as before.
- **Shift** and click with the Paint Bucket on a group paints the group and removes the paint of
  everything inside it, so every face and every group in it shows the new material (one undo brings the
  old paint back). A plain click still leaves faces that were painted before grouping as they were. A
  component is painted as before, since every copy shares its faces. The status text tells you which
  you will get, the touch bar's **Replace** button does the same as Shift, and Claude's paint tool has an
  optional `repaint_contents` for it.
- The Materials panel has a **Properties** button under the swatches that shows and hides the chosen
  material's name, colour, opacity and texture size. While they show, choosing another material shows
  its properties. Double-clicking a swatch still opens them; the **Done** button is gone.
- With a mouse or trackpad as the main pointer, the modifier bar no longer repeats the view bar's Undo
  and Redo buttons. On a touchscreen the bar keeps them, within reach of your thumbs, and they appear
  or go as the pointer changes.
- The scene strip no longer offers to move a scene left or right when there is only one scene, and
  greys out Move left on the first scene and Move right on the last.
- **A window while an update installs.** The Windows app installs an update with Boxelino closed, and
  nothing showed on screen until the new version appeared. The installer now shows a small window with
  the new version for as long as it works: **Updating Boxelino** after **Restart now**, and
  **Installing Boxelino** when the update installs as you quit. It closes by itself.

## 1.6.0 - 2026-12-15

Drawing and moving the view with your fingers or a pen on a touchscreen or tablet, and using the web app
offline. The deprecated tool name `follow_me` is removed, as 1.5.0 announced.

- On a touchscreen, a finger aims: while it touches the 3D view, the tool shows its preview and snaps
  as it does under the mouse pointer, and lifting the finger clicks where it lifted. So each point of
  a line, a rectangle, a push or a move is placed by touching, sliding onto the point and lifting.
  Slide off the 3D view before lifting to click nothing.
- While a finger aims, a round magnifier beside it shows what is under the fingertip at twice the
  size, with the snap marker, so you can see the point you are about to place.
- With Select (window and crossing selection) and the Eraser (swiping across edges), a finger presses,
  drags and releases as the mouse does.
- Two fingers move the view: drag to pan, pinch to zoom, twist to turn the model about the vertical
  axis. Dragging the view cube with one finger orbits, and with Orbit, Pan or Zoom chosen one finger
  works the camera.
- Moving the view with two fingers keeps what you are doing: a line goes on from its last point.
- A quick tap with two fingers undoes and with three fingers redoes, where the system passes such a
  tap on (Windows does).
- A modifier bar for touch and pen, under the view bar: the active tool's switches (Copy, From center,
  Uniform, Inscribed, Lock inference, Place freely, Flip, the Eraser's Hide, Soften and Unsoften, the
  Paint Bucket's Sample, Fill and Replace, the red, green and blue locks and Parallel), and always
  Undo, Redo, Finish, Cancel, Delete, Select All and Deselect. With Select it offers Add, Toggle and
  Subtract, so a tap adds to the selection, toggles in or removes instead of replacing it. It shows on
  a tablet and as soon as a finger or pen has been used; View → Modifier Bar shows or hides it.
- A number keypad for the measurements box: touch or pen the box and a keypad opens above it with the
  digits, the decimal point, comma, minus, mm, cm and m, `s`, `x`, `/` and the brackets, Backspace and
  Enter, so a value can be typed without the system keyboard. Esc or a tap elsewhere closes it. From the
  keyboard, Tab to the box and press Enter or Space.
- A long-press with a finger in the Select tool opens a menu for what is under it: Select connected,
  Group, Erase and Entity Info. It selects what you pressed unless that is selected already, so a press
  on part of a selection keeps the selection. Esc or a tap elsewhere closes it, and the arrow keys move
  through it. A long-press on nothing opens no menu.
- A tablet layout, for a touch screen as the main pointer (a tablet, or a touch laptop with its keyboard
  off): the tools sit in a bar along the bottom with the modifier bar above it, and the measurements box
  and status bar between that and the view. The panels slide over the view as a sheet, from the right,
  or from the bottom when the screen is upright; a Panels button in the view bar opens it, and its
  Close button or Esc closes it. Hit targets are at least 44 px. A touch laptop with a trackpad keeps
  the desktop layout.
- Pen mode. A pen that hovers drives the tools as a mouse does: previews and snapping under the tip, click–move–click and press–drag–release both work. A pen that gives no hover aims and commits on lift, as a finger does. The first pen contact turns pen mode on: fingers then only move the view (one finger orbits, two pan, pinch and twist), and a palm resting beside the pen is ignored while it is down and for half a second after. The Pen button on the modifier bar shows the mode and turns it off or on, and the choice is remembered.
- The web app can be installed (added to the home screen on an iPad or Android tablet, or installed from the browser) and works offline after the first visit: the page, its scripts and its icons are kept by a small service worker, so opening, editing and saving files need no network. A new version takes over the next time the app is started, never in the middle of a session. The desktop app does not use it.
- A new guide page, Touch and pen, covers all of this, and the guide's notice about what Boxelino needs now says
  that touch and pen work but have only been tried with a simulated touchscreen, not on a real tablet.
- A Deselect command (Ctrl+Shift+A): clears the selection, and with nothing selected leaves the group
  being edited.
- For Claude Code and the in-app assistant, the tool `follow_me` is gone. Use `sweep`, which takes the
  same input and gives the same result. A call to `follow_me` now fails like a call to any unknown tool,
  and permissions you gave to `follow_me` no longer apply.
- The browser tab and the MCP bridge must be updated together: their tool lists differ from 1.5.0's, so
  a 1.5.0 tab and a 1.6.0 bridge (or the other way round) refuse each other. Reload the tab and restart
  Claude Code after updating.

## 1.5.0 - 2026-12-13

Follow Me is now called Sweep, and the guide's front page cards are named for screen readers.

- The tool that sweeps a face along a path is now called **Sweep**, in the tool palette, the Tools
  menu, Customize Toolbar, both keyboard shortcut lists, the status hints and the undo history. It
  works as before and keeps its key, `W`. Keys you have changed and buttons you have hidden carry
  over.
- For Claude Code and the in-app assistant, the tool `sweep` replaces `follow_me`. `follow_me` still
  works in this version, says in its description that it is deprecated, and is removed in the next
  release. Claude Code asks once for permission to use `sweep`, even if you had allowed `follow_me`.
- The guide's Tools section and shortcut list use the new name.
- The three cards on the guide's front page are now announced by a screen reader with their text; before,
  each was a link with no name.
- Earlier entries below keep the name the tool had then.

## 1.4.0 - 2026-12-13

Boxelino moves to its own address, boxelino.com.

- The guide and the app are now at **https://boxelino.com/** (the app at https://boxelino.com/app/).
  The old addresses at `ivanpankov.github.io/boxelino/` lead to the same pages with a permanent
  redirect, so links to them keep working. Help → User Guide, the README and the docs use the new
  address.
- **Your browser data does not move with the app.** A browser keeps preferences, autosaved work,
  recent files and an entered API key for one address only, so the app at boxelino.com starts without
  them, and the old address now only redirects, so what it kept can no longer be reached. Work saved
  as a `.boxe` file opens as before; work that was never saved as a file is left behind. The guide
  says so where it explains where data is kept.
- The notice the app showed at the old address before the move is gone.
- The desktop app is not affected, apart from Help → User Guide opening the new address.

## 1.3.0 - 2026-12-13

The guide becomes a fuller website, easier to find and to share.

- A new slogan: “Free 3D software for hobby enthusiasts.” It appears in Help → About, the README
  and the guide's front page.
- The front page says what Boxelino is and who it is for, shows the app, and offers Open
  Boxelino, the Windows download and Getting started.
- A Tutorials section with two projects built from an empty model, with the sizes to type: a
  bookshelf (groups, copies and a wood texture) and a small box for 3D printing (round corners, thin
  walls and an STL export).
- A Videos page lists the published tutorial videos by playlist, as plain links with their lengths
  and the guide section each belongs to. It says so while there are none, and loads nothing from
  YouTube.
- Search engines and link previews: every page has its own description, a canonical address and
  preview tags with a picture of the app; the site has a sitemap and a `robots.txt`; the front page
  describes Boxelino as free software for search engines. The app page has a title and description
  of its own, and its viewport no longer forbids zooming the page.
- A Privacy page in the guide: Boxelino collects no personal information, what stays in your browser
  or on your computer, and what the optional AI assistant and the update check send to Anthropic and
  GitHub.
- The guide's download section explains both Windows warnings about the unsigned installer: Edge's
  "Keep anyway" and Windows' "Run anyway", and how to check the file against its checksum.
- Pages of the guide have addresses without `.html`; the old ones still work.
- At its old address, `ivanpankov.github.io`, the app shows a notice once about its move to
  boxelino.com: the browser keeps preferences, autosaved work, recent files and an API key for one
  address only, so the app at the new address starts without them. Save your work as a file first.

## 1.2.1 - 2026-12-13

The scene strip gets icons and can be deselected.

- In the scene strip, the Update and Rename buttons are now icons (a circular arrow and a pencil),
  like the other buttons beside them. They keep their tooltips and are named “Update scene” and
  “Rename scene” for screen readers.
- A scene can now be deselected: click the current scene's tab again (or press Enter or Space on
  it). The view stays as it is and the Update, Rename, Move and Delete buttons go away until you
  pick a scene.

## 1.2.0 - 2026-12-12

The Windows desktop app can update itself.

- Help → Check for Updates… (Windows app installed from its installer only) says whether a newer
  version exists. If one does, it offers to download it, shows the progress in a box that does not
  block you, and asks whether to restart now or later. Restarting asks the same save-or-discard
  question as closing the window, and the update is installed when you next quit if you choose later.
  An update is installed only if its checksum matches the release's.
- Preferences has an Updates section with “Check for updates when Boxelino starts”, off until you
  tick it. Boxelino contacts GitHub only when you choose Check for Updates… or turn that on.
- The Windows installer is now named `Boxelino-Setup-<version>.exe`, as on the releases page. Installs
  of 1.1.0 and older cannot update themselves: install 1.2.0 by hand once.

## 1.1.0 - 2026-12-12

Placing without snapping, pushing through a solid, and fixes.

- With the Select tool, a face no longer lights up as the pointer passes over it; it is tinted once
  you click it. Edges still light up under the pointer.
- In browsers that cannot save over a file, such as Firefox, saving now says so: the status bar
  shows “Downloaded “name.boxe” (this browser cannot save in place)” for a few seconds. The guide
  now lists Firefox as working, and explains how its saving differs.
- Rotate now turns by the angle its preview shows. Clicking near the protractor used to apply the
  exact angle under the pointer (for example 30.96°) while the preview and the status line showed the
  15° step (30.0°).
- Hold `Alt` to place points without snapping, for fine adjustments. In every tool that snaps, the
  point goes exactly where the pointer is, on the face under it or else on the ground or the tool's
  plane, instead of jumping to a nearby corner, edge, axis or guide; a small grey dot labelled "Free"
  shows it, and snapping returns when you let go. Locks you set with the arrow keys or `Shift` still
  hold the point to their line, and the arrow keys still work with `Alt` held. Push/Pull follows the
  pointer past the far face, and Rotate and Protractor give any angle instead of steps of 15°. The
  status line of each snapping tool mentions it. Using `Alt` with the pointer no longer opens the
  menu bar when you let go of it; a tap on its own still does.
- Help → About links to the website, [boxelino.com](https://boxelino.com), to the support address,
  support@boxelino.com, and to the issue tracker.
- The desktop installers and packages name Boxelino as the publisher, with the same website and
  support address.
- Windows desktop app: it has a new app ID, so uninstall 1.0.0 before installing this version. Your
  settings and autosaved work stay.
- Push/Pull: a push into a solid no longer stops at its far side. It snaps there ("Far Face"), where
  it cuts an opening as before; pushed past it, it cuts the opening and makes the rest of the
  distance into a block beyond the far side, in a group of its own. A distance typed right after a
  push follows the same rule (before, it could run past the far side and leave a blind, inverted
  hole). Claude's `push_pull` follows it too, instead of refusing a push past the far side.
- Push/Pull: pushing a rectangle on the corner or edge of a solid through to the other side, or
  the floor of such a notch, left a blind hole: duplicate edges, spurs in the walls and a loose
  sheet where the notch should be open, and the saved file could not be opened again. The notch
  now opens cleanly, and a wall it cuts in two becomes two faces.

## 1.0.0 - 2026-12-09

The first stable release.

- Drawing: lines, rectangles, circles, polygons and arcs, with inference and typed measurements.
- Modelling: Push/Pull, Offset, Follow Me, Move, Rotate, Scale, Align and the new Fillet tool, which
  rounds or bevels edges and the corners of flat faces.
- Organising: groups, components, tags, scenes and section planes.
- Materials: colours and a library of generated textures.
- Files: `.boxe` documents with autosave, and import and export of common 3D formats.
- Claude: an in-app assistant, and Claude Code through the MCP bridge, using the same agent tools,
  including `fillet`.
- A desktop app in Electron.
