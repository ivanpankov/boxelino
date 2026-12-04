# Desktop app

Boxelino also runs as a desktop app. There is no download yet: you build it from a copy of the
source.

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
  Install the `.deb` with `sudo apt install ./release/boxelino_<version>_amd64.deb`; it registers
  `.boxe` files with Boxelino. The AppImage runs without installing (`chmod +x` it first) and
  registers nothing; it needs `libfuse2`, or start it with `APPIMAGE_EXTRACT_AND_RUN=1`.
- **Windows:** `release\Boxelino Setup <version>.exe`. Build on Windows itself. The installer
  suggests installing for you only, and lets you choose otherwise and pick the folder. It registers
  `.boxe` files with Boxelino.
- **macOS:** a `.dmg`. Configured, but never tried.

The installers are not signed. If Windows says "Windows protected your PC" for a downloaded
installer, choose **More info**, then **Run anyway**; for an installer you built yourself it does
not ask, as that one is not marked as downloaded. On macOS, Gatekeeper refuses the app: open it from
Finder with right-click → **Open**, or allow it in **System Settings → Privacy & Security**. Linux
does not warn. There is no automatic updating yet.

If you use WSL, see the note in the project's
[Readme](https://github.com/ivanpankov/boxelino#desktop-app).
