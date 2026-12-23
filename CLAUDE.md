# Boxelino: working rules

## UI, UX and accessibility

- Follow good design and UI/UX practice: consistent layout, spacing and wording; clear feedback for every action; familiar conventions over novel ones.
- Every UI change must be accessible: full keyboard operation, visible focus, accessible names and roles, sufficient contrast, and respect for reduced-motion settings.
- Check UI changes in a real browser, not only in unit tests.
- Run `npm run check:a11y` only when the user explicitly asks for it, never as a routine step after a code change. When asked, run `npm run build` first; to check one area pass its section (`npm run check:a11y -- toolbar`; `-- --list` lists them).
- When you add new UI, extend the checks in `scripts/a11y-*.mjs`. Wait for a condition (`waitFor`, `settle`, `steady` in `a11y-cdp.mjs`), never a fixed `sleep`, which makes the whole suite slow.

## Programming practice

- Loose coupling, strong cohesion, separation of concerns: each module has one clear job and talks to others through small, explicit interfaces.
- In object-oriented code, prefer composition over inheritance.
- Keep changes typed, linted and tested: `npm run typecheck`, `npm run lint`, `npm test`.

## Versioning

- Boxelino uses Semantic Versioning, from 1.0.0. `package.json` holds the version (and `package-lock.json` its two copies); the build shows it in Help → About.
- Add every user-visible change to `CHANGELOG.md` under the next version, newest first. Breaking changes (including to the `.boxe` format) bump the major version, new features the minor, fixes the patch.
- When the user asks for a release: on a release branch, bump the version, finish the changelog entry, run typecheck, lint, tests and build, commit, and open a pull request. Once it is merged, tag the merge commit on `main` as `vX.Y.Z`. Push the tag only if asked.

## Branches

- `main` is protected: it takes no direct pushes, only pull requests whose CI checks (`build` and `guide`) pass. Make every change on a feature branch and open a pull request for it.
