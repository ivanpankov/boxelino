// Builds two copies of the Windows app for trying the update by hand, in release/update-test/<version>/:
//   node scripts/build-update-test.mjs            builds 1.2.0-test.1 and 1.2.0-test.2
//   node scripts/build-update-test.mjs 1.2.0-test.3  builds only the versions given
// They are named BoxelinoUpdateTest, with their own app ID, package name (so their own update cache)
// and no file associations, and look for
// updates on http://localhost:8923/ (`node scripts/serve-update-test.mjs`), so installing one leaves a
// real Boxelino alone. Run `npm run build && npm run desktop:shell` first.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const versions = process.argv.length > 2 ? process.argv.slice(2) : ['1.2.0-test.1', '1.2.0-test.2'];
if (!existsSync('dist/index.html') || !existsSync('electron/dist/main.cjs'))
  throw new Error('Run `npm run build` and `npm run desktop:shell` first');

for (const version of versions) {
  console.log(`\nBuilding ${version}`);
  const run = spawnSync(
    'npx',
    [
      'electron-builder',
      '--win',
      '--config',
      'scripts/update-test.yml',
      `-c.extraMetadata.version=${version}`,
      // The package name also names the updater's download cache, which a real install must not share.
      '-c.extraMetadata.name=boxelinoupdatetest',
      `-c.directories.output=release/update-test/${version}`,
    ],
    { stdio: 'inherit', shell: true },
  );
  if (run.status !== 0) throw new Error(`electron-builder failed for ${version}`);
}
