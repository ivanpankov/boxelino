# Desktop app

Boxelino also runs as a desktop app. [Download an installer](#download), or
[build it](#build-it) from a copy of the source.

Compared with the app in the browser, the desktop app:

- saves straight to the file with `Ctrl+S` (`Cmd+S` on macOS);
- opens `.boxe` files from your file manager;
- has the system's own menu bar;
- asks before closing with unsaved changes;
- keeps autosaved work in its own data folder;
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

The installers are not signed. If Windows says "Windows protected your PC", choose **More info**,
then **Run anyway**. Linux does not warn. There is no automatic updating yet.

::: warning Upgrading from 1.0.0 on Windows
Uninstall Boxelino 1.0.0 (**Settings → Apps**) before you install a newer version: Windows sees the
newer one as a different app. Uninstalling keeps your settings and autosaved work.
:::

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
- **Windows:** `release\Boxelino Setup <version>.exe`. Build on Windows itself.
- **macOS:** a `.dmg`. Configured, but never tried. On macOS, Gatekeeper refuses an app that is not
  signed: open it from Finder with right-click → **Open**, or allow it in **System Settings →
  Privacy & Security**.

An installer you built yourself is not marked as downloaded, so Windows does not warn about it.

If you use WSL, see the note in the project's
[Readme](https://github.com/ivanpankov/boxelino#desktop-app).
