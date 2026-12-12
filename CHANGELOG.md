# Changelog

Boxelino follows [Semantic Versioning](https://semver.org/): a major version for changes that break
saved `.boxe` files or how people work, a minor version for new features, a patch version for fixes.
The version lives in `package.json` and is shown in Help → About. Newest first.

## 1.1.0 (unreleased)

- Help → About links to the website, [boxelino.com](https://boxelino.com), to the support address,
  support@boxelino.com, and to the issue tracker.
- The desktop installers and packages name Boxelino as the publisher, with the same website and
  support address.
- Windows desktop app: it has a new app ID, so uninstall 1.0.0 before installing this version. Your
  settings and autosaved work stay.
- Push/Pull: a distance typed right after a push, replacing it, now stops where the push cuts
  through the solid, like a distance dragged or typed during the push. Before, it could run past
  the far side and leave a blind, inverted hole.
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
