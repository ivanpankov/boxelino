---
description: "Describe what to build and let Claude draw it in Boxelino with your own Anthropic API key. Untested with a real key, so read the notice first."
---

# AI assistant

::: danger Untested
The assistant has **never been tried with a real Anthropic API key**. It may fail or behave
unexpectedly. The requests it sends are **billed to your key**.
:::

The assistant is a pane in the app where you describe what to build or change, and Claude does it
with the app's own tools. It talks to Anthropic's API straight from your browser.

## Add your key

1. Choose **View → Assistant** (`Ctrl+K`).
2. Choose **Add a key in Preferences…** and paste your Anthropic API key.

The key is kept in this browser only (or by the desktop app), never in your files. **Remove** deletes
it. In the published app it is [stored in your browser](./files.md#where-your-data-is-kept) for this
site's address, so do not enter it on a computer you share.

Under the same heading in Preferences you can choose the **Model** and the **Effort**.

## Use it

Type what you want and press `Enter` (`Shift+Enter` for a new line). Your message goes with what you
have selected, the group you are editing and your display unit, so "make this 20 cm taller" can
work. To answer, Claude also reads the model.

- It can use the textures in your [Textures](./tools/materials.md#textures) list too: "make the floor
  oak and the back wall red brick, with bricks 430 × 130 mm". It uses only what is in your list, so
  add textures first with **Get Textures…**, **Import from .boxe…** or **Import Image…**; with an
  empty list it will tell you.
- It can round and bevel edges and the corners of flat faces: "round the top edges of the table by
  1.5 cm".
- Its edits appear in the model as it makes them. Each step is a row that you can open to see the
  exact values, and **Thinking** rows summarise its reasoning.
- While it works you can look around and select, but your own edits and undo wait. **Stop** ends the
  reply and keeps what was done.
- **Undo this turn**, or one `Ctrl+Z`, takes back a whole reply.
- If a request fails, **Retry** sends it again.
- **New chat** starts over without touching the model. Opening or starting a document also starts a
  new chat. Conversations are not saved.
