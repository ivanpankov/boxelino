# Boxelino — Releasing

The steps for a release, in order. Releases are made by hand: nothing builds the installers in CI, and the web app is published by the Pages workflow when the release commit reaches `main`. How the Windows app finds a newer release is in "Files and platform" in [architecture.md](architecture.md); this page is what must be on the release for that to work.

`X.Y.Z` stands for the new version, `vX.Y.Z` for its tag.

## 1. Prepare

1. Bump the version: `npm version X.Y.Z --no-git-tag-version`. It changes `package.json` and the two copies in `package-lock.json`; the build shows it in Help → About.
2. Finish the `CHANGELOG.md` entry: the heading is `## X.Y.Z - YYYY-MM-DD`, with a one-line summary under it. Bump the major version for a breaking change (the `.boxe` format included), the minor version for a feature, the patch version for a fix.
3. Update the guide and the README for what changed.
4. Run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`. All must pass.
5. Commit ("Release X.Y.Z") and tag it: `git tag -a vX.Y.Z -m "Boxelino X.Y.Z"`.
6. Push the commit and the tag: `git push` and `git push origin vX.Y.Z`.

## 2. Build the installers

Build from a clean checkout of the tag, so the installers hold exactly what was released.

- **Windows**, on Windows: `npm ci`, then `npm run desktop:build`. It makes, in `release\`:
  - `Boxelino-Setup-X.Y.Z.exe`, the installer;
  - `Boxelino-Setup-X.Y.Z.exe.blockmap`, which lets an update download only what changed;
  - `latest.yml`, which says which version is newest and the installer's checksum.
- **Linux**, on Linux or in WSL: `npm ci`, then `npm run desktop:build`. It makes `boxelino_X.Y.Z_amd64.deb` and `Boxelino-X.Y.Z.AppImage`, and also `latest-linux.yml`.

The installer's file name has no spaces on purpose: GitHub stores a name with spaces with dots instead, and `latest.yml` would then name a file that does not exist.

## 3. Check the checksums

Put the installer, the `.deb` and the AppImage in one folder and make the list of their checksums, in that folder:

```
sha256sum Boxelino-Setup-X.Y.Z.exe boxelino_X.Y.Z_amd64.deb Boxelino-X.Y.Z.AppImage > SHA256SUMS.txt
```

The guide tells people to check their download against this file, so it is made from the files as they are uploaded; after uploading, download them again and run `sha256sum -c SHA256SUMS.txt`.

## 4. Publish the release

Create the release for the tag, with the changelog entry as its notes, and attach these files, all under the names above:

| File | What it is for |
|------|----------------|
| `Boxelino-Setup-X.Y.Z.exe` | The Windows installer |
| `Boxelino-Setup-X.Y.Z.exe.blockmap` | The Windows app's updates download only the changed parts |
| `latest.yml` | The Windows app's update check reads it |
| `boxelino_X.Y.Z_amd64.deb` | The Debian and Ubuntu package |
| `Boxelino-X.Y.Z.AppImage` | The Linux app that needs no installing |
| `SHA256SUMS.txt` | Checksums of the installer, the `.deb` and the AppImage |

Do not attach `latest-linux.yml`, `builder-debug.yml` or the `win-unpacked` folder: the Linux packages do not update themselves.

**A release without `latest.yml` breaks updating.** The installed Windows app reports "the check could not be made" instead of finding the new version. `latest.yml` and the installer must come from the same build: the file name and the checksum in it are those of that one installer. The release must be published, not a draft and not marked a pre-release, which the updater ignores.

With the GitHub CLI: `gh release create vX.Y.Z --title "Boxelino X.Y.Z" --notes-file notes.md` followed by the files.

## 5. After the release

- Open the release page and check that the six files are there, the release is marked Latest, and the links in the guide work.
- From the second release that has an updater onwards, install the previous version and try Help → Check for Updates… against the new release. Installs of 1.1.0 and older have no updater and install the first updating version by hand.

## The texture packs

Get Textures… in the app reads packs from the public repository `ivanpankov/boxelino-textures`, folder `v1/`, on the `main` branch: an `index.json` and one `.boxe` file for each group. The app and the repository change separately, so a new pack needs no release of the app, and a release does not touch the packs.

To make or remake them, from this repository:

1. `npm run texture-packs -- <folder>` writes `index.json` and a pack for each group of the built-in textures into `<folder>`, from the app's own code in headless Chromium (set `CHROME_PATH` to use another Chromium). It also rewrites `src/textures/starter.boxe`, the eight textures a new list starts with, from the same pictures, so commit that file with the code.
2. Copy the folder's files to `v1/` of the textures repository, commit and push. The next time someone presses Get Textures… they see the change. A pack's file name must match `^[a-z0-9-]+\.boxe$` and stay in `index.json` with its texture count and size in bytes, which the script writes.
3. Check the real thing: in the built app, press Get Textures…, choose a pack and add a texture. The desktop app's connection rules allow only that repository's folder (`electron/security.ts`), so a new location needs a new build.

A change that is not backward compatible with the pack format (`index.json` version 1) goes in a new folder, `v2/`, with an app that reads it; old apps keep reading `v1/`.

## The website's address

The site is published on its own domain, **boxelino.com**, by the Pages workflow. Two things keep it there:

- the repository's **Settings → Pages → Custom domain** must stay `boxelino.com` with **Enforce HTTPS** on, and `guide/public/CNAME` must not be removed, or each deploy would forget the domain;
- while that domain is set, GitHub redirects the old `ivanpankov.github.io/boxelino/` addresses to the same page on boxelino.com with a permanent (301) redirect, so old links keep working.

The domain's DNS is at Cloudflare: the apex `A` and `AAAA` records and a `www` `CNAME` point at GitHub Pages, set to **DNS only** (grey cloud), and the mail records for support@boxelino.com are separate and must not be touched. The address is written once for the guide and the checks, in `guide/.vitepress/site.ts`, and once for the app's Help → User Guide, in `src/app/guide.ts`; a test checks that they agree.

## Trying an update without a release

To see a real update on Windows before releasing, build two copies of the app that cannot touch a real Boxelino, and serve the newer one from your own computer:

1. `npm run build`, `npm run desktop:shell`, then `node scripts/build-update-test.mjs`. It makes `BoxelinoUpdateTest-Setup-1.2.0-test.1.exe` and `...test.2.exe` in `release/update-test/<version>/`. The copies are named BoxelinoUpdateTest, with their own app ID, data folder and update cache, no `.boxe` association, and an update address of `http://localhost:8923/`.
2. Install the `test.1` copy, then run `node scripts/serve-update-test.mjs 1.2.0-test.2` and, in the installed copy, choose Help → Check for Updates….
3. Uninstall BoxelinoUpdateTest from **Settings → Apps** when done.
