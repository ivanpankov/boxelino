---
description: "Let Claude Code build in an open Boxelino tab through the desktop app or a copy run from source, with no API key needed."
---

# Claude Code

[Claude Code](https://claude.com/claude-code), signed in with your claude.ai account, can build in an
open Boxelino tab. It needs no API key; its use counts against your Claude subscription.

::: warning Not with the published app
Claude Code works only with a copy of Boxelino that you **run from source**, or with the
**[desktop app](./desktop-app.md)**. It cannot connect to the app published on this site.
:::

## Set it up

You need [Node.js](https://nodejs.org/), Claude Code and a copy of the
[source code](https://github.com/ivanpankov/boxelino).

1. In the source folder, run `npm install`.
2. Open that folder in Claude Code (in VS Code or a terminal) and approve the `boxelino` MCP server
   that it finds in `.mcp.json`. `/mcp` shows whether it is running.
3. Run `npm run dev` and open `http://localhost:5173`. (With the desktop app, use its window
   instead.)
4. In **Edit → Preferences… → Claude Code**, turn on **Let Claude Code control this tab**. The status
   bar shows **Claude Code connected**.
5. Ask Claude Code, for example: "In Boxelino, build a 1.8 × 0.9 m table, 75 cm high, with four 5 cm
   square legs".

To use textures, ask for them by name, for example: "In Boxelino, make an oak floor 4 × 3 m and a red
brick wall along one side". Claude Code looks up your [Textures](./tools/materials.md#textures) list,
makes the materials and paints them. It uses only what is in the list (Boxelino starts you with
eight), and tells you when a texture is not there: add it with **Get Textures…**, **Import from
.boxe…** or **Import Image…** in the Materials panel.

To round or bevel edges, ask for it, for example: "In Boxelino, round the four top edges of the
tabletop by 15 mm, and chamfer the legs' vertical edges by 3 mm".

Claude Code can also cut loops around solids, as [Loop Cut](./tools/modify.md#loop-cut) does, for
example: "In Boxelino, divide the cabinet's front and sides with three even cuts".

## While it works

- Each change Claude Code makes is one undo step, named "Claude Code: …".
- Claude Code asks your permission for each tool. To allow all of Boxelino's, add `"mcp__boxelino"`
  under `permissions.allow` in `.claude/settings.local.json`.
- One tab can be connected at a time.
- While the in-app assistant is replying, Claude Code's requests are refused.

## If it does not connect

The status bar says what is happening:

| Status bar | What to do |
| --- | --- |
| Waiting for Claude Code | Check in `/mcp` that the `boxelino` server is running |
| Another Boxelino tab is connected to Claude Code | Close the other tab, or turn the setting off there |
| A message about different versions | Reload the tab, or restart the server from `/mcp` |

The two talk over port 47321 on your own computer only, and only the desktop app and pages served
from `localhost` or `127.0.0.1` are let in. To use another port, set it in Preferences and in the
`boxelino` entry of `.mcp.json`, as `"env": {"BOXELINO_BRIDGE_PORT": "48000"}`.
