# Changelog

Boxelino follows [Semantic Versioning](https://semver.org/): a major version for changes that break
saved `.boxe` files or how people work, a minor version for new features, a patch version for fixes.
The version lives in `package.json` and is shown in Help → About. Newest first.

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
