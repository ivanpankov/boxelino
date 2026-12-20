---
description: "Open, save, autosave, export and import models in Boxelino: the .boxe format, export to STL, OBJ and glTF, import of other formats, and where your data is kept."
---

# Files

## New, open and save

| | |
| --- | --- |
| **File → New** (`Ctrl+N`) | Start an empty model |
| **File → Open…** (`Ctrl+O`) | Open a `.boxe` file |
| **File → Recent** | Open a file you used recently |
| **File → Save** (`Ctrl+S`) | Save |
| **File → Save As…** (`Ctrl+Shift+S`) | Save under another name |

In browsers that let a page open and save files directly (Chrome and Edge), **Save** writes back to
the same file, and **Save As…** lets you choose the name and folder.

Other browsers, such as Firefox, do not allow that. There, each **Save** or **Save As…** downloads a
new copy, and the status bar tells you so for a few seconds: “Downloaded “house.boxe” (this browser
cannot save in place)”. The browser decides where the file goes, and a second save makes a second
copy (`house (1).boxe`), so keep the newest. To be asked where each file goes, turn on “Always ask
you where to save files” in Firefox's settings under General → Downloads. There is no list of recent
files either. The [desktop app](./desktop-app.md) saves in place.

A file ends in `.boxe`. It keeps the model, the display unit, the camera, the style, the sun and the
scenes. It does not keep the undo history.

## Unsaved changes

A dot in the page's title shows that there are unsaved changes. Before **New** or **Open** replaces
them, you are asked whether to save. Closing or reloading the page makes the browser warn you.

## Autosave

A few seconds after each change, Boxelino keeps a copy of your unsaved work. The next time you open
the app, it offers to restore it. The delay can be changed in
[Preferences](./preferences.md#preferences).

::: warning Autosave is not saving
The copy is kept in this browser only. Clearing the site's data removes it. It is not a substitute
for saving a file.
:::

## Export

**File → Export…** writes a copy for other programs:

| Format | For | Units |
| --- | --- | --- |
| STL | 3D printing | millimetres |
| OBJ with materials (`.obj` and `.mtl`) | other 3D programs | metres, Y up |
| glTF binary (`.glb`) | viewers, games, the web | metres, Y up |

Export the whole model or only the selection. For STL, you are warned when what you export is not a
closed solid, which a 3D printer needs. Only the materials on the front of faces are exported, and a textured material
is exported as one colour (see [Textures](./tools/materials.md#textures)).

## Import

**File → Import…** brings another file's geometry into your model as a new group.

| Format | Notes |
| --- | --- |
| glTF and GLB | A `.gltf` file must carry its data inside it |
| OBJ | You are offered its `.mtl` file for the materials; read as metres, Y up |
| STL | read as millimetres, Z up |
| DXF | ASCII only; reads 3D faces, meshes, and polyface or polygon meshes; uses the drawing's units, or millimetres when it names none |
| 3DS | has no units: one unit is read as one centimetre |
| FBX | version 7.0 or later, binary or ASCII; uses its own units and up axis, and places each model by its transforms |

Triangles that lie flat are joined back into faces, and shallow folds are made smooth. A large
import shows its progress and can be cancelled. If the size comes out wrong, **Scale** the group.

DWG files cannot be read, because the format is closed: the Import dialog offers DWG only to tell
you so. Export the drawing as DXF from the program that made it.

## Where your data is kept

The published app has no server of its own to keep your work. These stay **in your browser, for
this site's address only**:

- your preferences, including changed shortcuts and the toolbar;
- the autosaved copy of unsaved work;
- the list of recent files;
- your list of [Textures](./tools/materials.md#textures), including the ones you added and any you removed;
- an Anthropic API key, if you enter one.

Clearing the site's data in your browser removes all of them. A texture you used in a saved `.boxe`
file stays in that file. Another browser, another computer or
a copy of Boxelino at another address does not see them. Your saved `.boxe` files are ordinary files
wherever you put them.

The [desktop app](./desktop-app.md) keeps its own, the list of textures included, apart from the browser's.

::: warning The site moved to boxelino.com
Before the move the app was at `ivanpankov.github.io`. At **boxelino.com** it starts without the
preferences, autosaved work, recent files and API key kept for the old address, because a browser
keeps them for one address only. The old address now leads to the new one, so what it kept can no
longer be reached. Work you saved as a `.boxe` file opens as before; work that was never saved as a
file is left behind.
:::
