---
description: "Download the Boxelino desktop app for Windows or Linux, how it updates itself, and how to build it from the source code."
---

# Desktop app

Boxelino also runs as a desktop app. [Download an installer](#download), or
[build it](#build-it) from a copy of the source.

Compared with the app in the browser, the desktop app:

- saves straight to the file with `Ctrl+S` (`Cmd+S` on macOS);
- opens `.boxe` files from your file manager;
- has the system's own menu bar;
- asks before closing with unsaved changes;
- keeps autosaved work and your list of [Textures](./tools/materials.md#textures) in its own data
  folder (the textures in a `textures` folder, one file each), apart from the browser's, and they
  stay when you update;
- can be [controlled by Claude Code](./claude-code.md).

The [theme](./preferences.md#preferences) chosen in Preferences also colours the native menus, the
title bar where the system draws it, and the window before the page appears; with **System** they
follow your operating system. (If you chose the theme your system is not in, that first moment uses
the system's.)

## Download

Installers for Windows and Linux are on the
[latest release](https://github.com/ivanpankov/boxelino/releases/latest) page, under **Assets**,
with a `SHA256SUMS.txt` file to check them against.

- **Windows:** `Boxelino-Setup-<version>.exe`. Run it. It suggests installing for you only, and lets
  you choose otherwise and pick the folder. It registers `.boxe` files with Boxelino.
- **Linux:** `boxelino_<version>_amd64.deb` installs with
  `sudo apt install ./boxelino_<version>_amd64.deb` and registers `.boxe` files with Boxelino.
  `Boxelino-<version>.AppImage` runs without installing (`chmod +x` it first) and registers nothing;
  it needs `libfuse2`, or start it with `APPIMAGE_EXTRACT_AND_RUN=1`.
- **macOS:** there is no download yet.

The Windows installer is not signed, so Windows shows its publisher as "Unknown" and warns twice,
because few people have downloaded it yet. Linux does not warn. The Windows app can
[update itself](#updates); the Linux packages cannot.

::: tip Windows warns that the installer isn't commonly downloaded
1. **In the browser.** Edge says "Make sure you trust Boxelino-Setup-…exe before you open it". Open
   the download's **…** menu, choose **Keep**, then **Show more** and **Keep anyway**. Other browsers
   have a similar **Keep** choice.
2. **When you run it.** If Windows says "Windows protected your PC", choose **More info**, then
   **Run anyway**.

To be sure the file is the one that was published, compare its checksum with `SHA256SUMS.txt` on the
release page: in PowerShell, `Get-FileHash .\Boxelino-Setup-<version>.exe`.
:::

::: warning Upgrading from 1.0.0 on Windows
Uninstall Boxelino 1.0.0 (**Settings → Apps**) before you install a newer version: Windows sees the
newer one as a different app. Uninstalling keeps your settings and autosaved work.
:::

## Updates

The Windows app installed from its installer can find and install a newer version. Choose **Help →
Check for Updates…**:

- It says whether the version you have is the newest. If a newer one exists, it names it, says which
  one you have, and links to what is new. Nothing is downloaded until you choose **Download**;
  **Not now** (or `Esc`) closes it and changes nothing.
- The download shows its progress in a box in the corner, and you can keep working while it runs.
  **Hide** puts the box away, and **Check for Updates…** brings it back. **Cancel download** stops it
  and leaves your version as it is.
- When the download is complete you are asked to **Restart now** or **Later**. Restart now first asks
  the question you get when closing the window, if there is unsaved work: save, don't save or cancel.
  Cancel there keeps Boxelino open. Later, and a cancel at that question, install the update when you
  next quit Boxelino. Your settings and autosaved work are kept.
- While an update installs, Boxelino is closed and a small window says what is happening. It has
  nothing to press and closes by itself. After **Restart now** it says **Updating Boxelino**, and
  Boxelino opens again when it is done. When the update installs as you quit, it says **Installing
  Boxelino**: wait for the window to close before you open Boxelino again.
- An update that is damaged, or does not match its checksum, is deleted and not installed, and your
  version keeps working. If a download is interrupted, you can try again.

Boxelino never looks for updates by itself unless you ask it to. In **Edit → Preferences…**, the
**Updates** section has **Check for updates when Boxelino starts**, which is off until you tick it.
When it is on, Boxelino checks once as it starts and shows a message only if a newer version exists:
no news, and no network, say nothing.

**What is contacted.** Only GitHub, over HTTPS, and only the files of this project's releases: the
description of the newest release, and then, if you agree, its installer. Nothing from your models,
files or settings is sent, and there is no identifier of you; GitHub sees an ordinary request from
your internet address, as it does for any download.

**How it is checked.** The installer is installed only if its checksum matches the one in the
release's description. The installers are not signed, so there is no publisher signature to check as
well, and an update does not show Windows' "protected your PC" screen, because a file the app
downloads is not marked as coming from the internet. If you installed for all users, Windows asks
for permission when the update is installed.

The first version that can update itself is 1.2.0. If you have 1.1.0 or older, install 1.2.0 from the
[releases page](https://github.com/ivanpankov/boxelino/releases/latest) once, as under
[Download](#download). On Linux and macOS, and in the browser version, there is no **Check for
Updates…**: install a newer package from the releases page. The browser version is always the latest.

## Build it

You need [Node.js](https://nodejs.org/) and a copy of the
[source code](https://github.com/ivanpankov/boxelino). In its folder:

```sh
npm install
npm run desktop        # builds the app and opens it in a window
npm run desktop:build  # makes installers for your system, in release/
```

What you get depends on the system you build on:

- **Linux:** `release/boxelino_<version>_amd64.deb` and `release/Boxelino-<version>.AppImage`.
- **Windows:** `release\Boxelino-Setup-<version>.exe`. Build on Windows itself.
- **macOS:** a `.dmg`. Configured, but never tried. On macOS, Gatekeeper refuses an app that is not
  signed: open it from Finder with right-click → **Open**, or allow it in **System Settings →
  Privacy & Security**.

An installer you built yourself is not marked as downloaded, so Windows does not warn about it.

If you use WSL, see the note in the project's
[Readme](https://github.com/ivanpankov/boxelino#desktop-app).
