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

Type what you want and press `Enter` (`Shift+Enter` for a new line). `Ctrl+K` closes the pane, also
while you type in the message box. Your message goes with what you
have selected, the group you are editing and your display unit, so "make this 20 cm taller" can
work. To answer, Claude also reads the model.

- It can use the textures in your [Textures](./tools/materials.md#textures) list too: "make the floor
  oak and the back wall red brick, with bricks 430 × 130 mm". It uses only what is in your list, so
  add textures first with **Get Textures…**, **Import from .boxe…** or **Import Image…**; with an
  empty list it will tell you.
- It can round and bevel edges and the corners of flat faces: "round the top edges of the table by
  1.5 cm".
- It can cut loops around solids, as [Loop Cut](./tools/modify.md#loop-cut) does: "cut the cabinet
  all round 10 cm above the floor".
- Its edits appear in the model as it makes them. Each step is a row that you can open to see the
  exact values, and **Thinking** rows summarise its reasoning.
- While it works you can look around and select, but your own edits and undo wait. **Stop** ends the
  reply and keeps what was done.
- **Undo this turn**, or one `Ctrl+Z`, takes back a whole reply.
- If a request fails, **Retry** sends it again.
- **New chat** starts over without touching the model. Opening or starting a document also starts a
  new chat. Conversations are not saved.

## Attach pictures and PDFs

Show Claude what you mean: a photo of the chair to build, a sketch with sizes, a floor plan, or a
screenshot of what went wrong. There are three ways to attach a file:

- Press **Attach**, beside **Send**, and choose a file. Press it again for the next one.
- Paste a picture into the message box with `Ctrl+V`, such as a screenshot you just copied. Pasting
  text works as always.
- Drop files on the assistant pane. It is highlighted while the files are over it.

Attached files wait above the message box with their names and sizes until you send. The **×** beside
a file, named "Remove" and the file's name, takes it away. You can send a message with only files and
no text, and you can attach while Claude is working.

**What it takes.** PNG, JPEG and WebP images, up to 20 MB and 16,384 pixels on a side, and PDF files
up to 20 MB that are not locked with a password. Anything else, such as a HEIC photo from a phone, an
SVG or a Word file, is refused with a message saying so; save it as one of these first.

**Limits.** A message holds at most 10 files, and one conversation about 20 MB of attachments in
all. A file that would go over a limit is refused when you attach it, with a message saying which.
When the conversation is full, **New chat** makes room: the files waiting in the message box stay.

**What is sent.** An image is scaled down to the size Claude reads and sent as a JPEG, so a large
photo takes much less room than its file. A PDF is sent as it is, and Claude reads its text and its
pages as pictures. The whole chat goes to Claude with every message, attachments included, so a
large PDF makes every later reply slower and costs more on your key. Attach only the pages you need.

An attachment is for Claude to look at. It is not placed in your model, and it is not saved in your
files. If Anthropic cannot read a file, the message says so and your text and files are back in the
message box: remove the file that failed and send again. See [Privacy](./privacy.md) for where
attachments go.
