// Starts the desktop app from the built files (`npm run desktop`). Arguments after `--` go to
// Electron: files to open, or Chromium switches.
//
// Under WSL, Linux windows draw in software unless Mesa uses the D3D12 driver, and Chromium then
// also needs its GPU blocklist ignored. Those settings are for development here only: installers
// never set them.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const electron = createRequire(import.meta.url)('electron'); // the binary's path, in Node

const wsl = (() => {
  try {
    return /microsoft/i.test(readFileSync('/proc/version', 'utf8'));
  } catch {
    return false;
  }
})();

const env = { ...process.env };
// VS Code's terminals set this, and Electron would then run as plain Node.
delete env.ELECTRON_RUN_AS_NODE;
const gpu = [];
if (wsl) {
  env.GALLIUM_DRIVER ??= 'd3d12';
  gpu.push('--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl');
}

const child = spawn(electron, [...gpu, root, ...process.argv.slice(2)], { env, stdio: 'inherit' });
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 0)));
// Ctrl+C or a stop of this launcher stops Electron too.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal));
