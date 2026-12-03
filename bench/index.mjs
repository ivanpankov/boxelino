// Plain-JS bootstrap: loads the TypeScript benchmark through Vite's own module graph
// (the same resolution the app and tests use), so `npm run bench` needs no extra
// TypeScript-running dependency.
//
// Each target face count runs in its own child process, so a 500k-face run starts
// from a clean heap instead of piling onto whatever an earlier, smaller run left
// allocated.
import { spawnSync } from 'node:child_process';
import { createServer } from 'vite';

const TARGETS = [10_000, 100_000, 500_000];

async function loadTs(path, use) {
  const server = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true },
    logLevel: 'warn',
  });
  try {
    return use(await server.ssrLoadModule(path));
  } finally {
    await server.close();
  }
}

const runOne = (target) => loadTs('/bench/run.ts', (mod) => mod.benchAt(target));

function printTable(rows) {
  const header = [
    'Faces',
    'Build',
    'Commit',
    'Undo',
    'Redo',
    'Pick+infer',
    'Hover',
    'Open',
    'Prepare',
    'Save',
    'Heap',
    'Buffers',
    'Commit+section',
  ];
  const fmt = (r) => [
    r.faces.toLocaleString(),
    `${r.buildMs.toFixed(0)}ms`,
    `${r.commitMs.toFixed(1)}ms`,
    `${r.undoMs.toFixed(1)}ms`,
    `${r.redoMs.toFixed(1)}ms`,
    `${r.pickMs.toFixed(2)}ms`,
    `${r.hoverMs.toFixed(2)}ms`,
    `${r.openMs.toFixed(0)}ms`,
    `${r.prepareMs.toFixed(0)}ms`,
    `${r.saveMs.toFixed(0)}ms`,
    `${r.heapMb.toFixed(0)}MB`,
    `${r.buffersMb.toFixed(0)}MB`,
    `${r.sectionCommitMs.toFixed(1)}ms`,
  ];
  const table = [header, ...rows.map(fmt)];
  const widths = header.map((_, i) => Math.max(...table.map((row) => row[i].length)));
  for (const row of table) console.log(row.map((cell, i) => cell.padEnd(widths[i])).join('  '));
  // Opening phase by phase.
  for (const r of rows)
    if (r.openPhases)
      console.log(
        `Open at ${r.faces.toLocaleString('en')}: ${r.openPhases.map((p) => `${p.name} ${p.ms.toFixed(0)}ms`).join(', ')}`,
      );
}

const args = process.argv.slice(2);
const workerIndex = args.indexOf('--worker');

if (workerIndex >= 0) {
  // Child mode: benchmark exactly one size and print it as a single JSON line.
  const target = Number(args[workerIndex + 1]);
  const row = await runOne(target);
  console.log(`ROW ${JSON.stringify(row)}`);
} else {
  const maxIndex = args.indexOf('--max');
  const max = maxIndex >= 0 ? Number(args[maxIndex + 1]) : Infinity;
  const targets = TARGETS.filter((t) => t <= max);

  const rows = [];
  for (const target of targets) {
    console.log(`Building ${target.toLocaleString()}-face scene...`);
    const result = spawnSync(
      process.execPath,
      ['--max-old-space-size=4096', '--expose-gc', 'bench/index.mjs', '--worker', String(target)],
      {
        encoding: 'utf8',
        cwd: process.cwd(),
      },
    );
    if (result.status !== 0) {
      process.stderr.write(result.stderr ?? '');
      process.exitCode = result.status ?? 1;
      process.exit(process.exitCode);
    }
    const line = result.stdout.split('\n').find((l) => l.startsWith('ROW '));
    if (!line) {
      process.stderr.write(result.stdout);
      throw new Error(`No result line from the ${target}-face worker`);
    }
    rows.push(JSON.parse(line.slice(4)));
  }
  printTable(rows);

  // `--check`: fail when a 100k value is over its threshold, naming each metric.
  if (args.includes('--check')) {
    const problems = await loadTs('/bench/thresholds.ts', (mod) => mod.exceeded(rows));
    if (!rows.some((r) => r.faces >= 90_000 && r.faces <= 150_000))
      problems.push('No 100k-face row to check: run with --max 100000 or more');
    for (const p of problems) console.error(`Benchmark threshold exceeded: ${p}`);
    if (problems.length) process.exit(1);
    console.log('Benchmark thresholds: all 100k values are within their limits.');
  }
}
