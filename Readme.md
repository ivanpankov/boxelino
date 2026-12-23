<img src="src/assets/app-icon.svg" alt="Boxelino logo: a box with its top pulled up" width="160">

# Boxelino

**Free 3D software for hobby enthusiasts.**

A browser-based push/pull 3D modeller built with three.js.

- **[Open Boxelino](https://boxelino.com/app/)** in your browser, with nothing to
  install. It needs a mouse and a keyboard.
- **[User guide](https://boxelino.com/):** from a first box to every tool and
  keyboard shortcut. Its pages are in [guide/](guide/index.md).

## Develop

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (kernel, shape tools, tools, inference, picking, camera, input, units)
npm run typecheck
npm run lint        # oxlint (correctness and suspicious rules, exceptions in `.oxlintrc.json`; `lint:fix` applies the safe fixes)
npm run format     # Prettier (`format:check` only reports), then the linter's fixes
npm run build      # static build in dist/
npm run check:a11y # accessibility checks on the built app and user guide in headless Chromium (run
                   # build first, here and in guide/);
                   # `-- toolbar` runs only matching sections, `-- --list` lists them, `--theme=dark`, `--jobs=N`;
                   # `-- --browser=firefox` runs them in headless Firefox instead: the sections that need the
                   # accessibility tree or touch (names, roles, submenu, toolbar, modifierbar, keypad, contextmenu,
                   # sheet) are Chromium-only and print SKIPPED; `--list` shows which browser runs which;
                   # CHROME_PATH / FIREFOX_PATH pick the browser, else the installed Firefox or Playwright's cache;
                   # A11Y_SHOTS=<folder> keeps screenshots
npm run guide:screenshots  # redraws the user guide's pictures in guide/images/ from the built app (run
                   # build first) in headless Chromium; `-- scale` draws only matching scenes; look at them before committing
npm run bench      # benchmark at 10k, 100k and 500k faces (`-- --max 100000 --check` as in CI)
                   # in the browser: `npm run preview`, then open /?bench=100000; results in bench/RESULTS.md
```

CI runs the lint, the format check, the type check, the tests, the build and the benchmark, and builds the user guide, on every push and pull request; CodeQL and Dependabot also watch the repository.

The AI assistant calls the Claude API straight from the browser, so it needs no server. Its code and the Claude SDK load only when the first message is sent, and it has not yet been tried with a real API key. The tools Claude uses live in `src/agent/` and run without a browser; see "Agent tools" in [docs/architecture.md](docs/architecture.md). Using the assistant is described in the guide's [AI assistant](guide/ai-assistant.md) page.

Claude Code can build in the open tab through the same tools, over the MCP server in `mcp-bridge/` that `.mcp.json` names. To set it up, follow the guide's [Claude Code](guide/claude-code.md) page; how it works is under "MCP bridge" in [docs/architecture.md](docs/architecture.md).

## Desktop app

The same build also runs as a desktop app in Electron, with Windows and Linux installers on the [releases page](https://github.com/ivanpankov/boxelino/releases/latest). What it does differently, and what to expect from its unsigned installers, is in the guide's [Desktop app](guide/desktop-app.md) page.

```sh
npm run desktop        # builds the app and opens it in a window
npm run desktop:build  # installers for the system it runs on, in release/
```

- **Linux:** `release/boxelino_<version>_amd64.deb` and `release/Boxelino-<version>.AppImage`. Install the `.deb` with `sudo apt install ./release/boxelino_<version>_amd64.deb`; it registers `.boxe` files with Boxelino. The AppImage runs without installing (`chmod +x`, then start it) and registers nothing. It needs FUSE 2 (`libfuse2`); without it, start it with `APPIMAGE_EXTRACT_AND_RUN=1`.
- **Windows:** build on Windows itself, from a clone, with Node only: `npm install`, then `npm run desktop:build`. It makes `release\Boxelino-Setup-<version>.exe`, an installer that registers `.boxe` files; it suggests installing for you only (into `%LOCALAPPDATA%\Programs\Boxelino`) and lets you choose otherwise. Newer npm versions warn that the install scripts of `esbuild` and `electron-winstaller` were not approved; the build does not need them.
- **macOS:** a `.dmg` is configured but has not been tried.

The Windows app installed from its installer can update itself (Help → Check for Updates…, and an option, off at first, to check at start-up); the Linux packages cannot. It looks only at this project's GitHub releases, and asks before it downloads.

The steps of a release, and the files it must carry, are in [docs/releasing.md](docs/releasing.md).

**In WSL:** WSLg draws with software unless it is told to use the GPU. `npm run desktop` sets `GALLIUM_DRIVER=d3d12` and Chromium's `--ignore-gpu-blocklist --use-gl=angle --use-angle=gl` for you. An installed app or the AppImage started without them still works, but draws with software, more slowly. Also, `xdg-open` in WSL hands files to Windows rather than to Linux apps.

## Contact

- Website: [boxelino.com](https://boxelino.com)
- Questions and help: [support@boxelino.com](mailto:support@boxelino.com)
- Bugs and ideas: [GitHub Issues](https://github.com/ivanpankov/boxelino/issues)

## License

Boxelino is licensed under the [Apache License 2.0](LICENSE).
