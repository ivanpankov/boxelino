// Serves one update test build's folder as the update address the test builds look at:
//   node scripts/serve-update-test.mjs 1.2.0-test.2
// (builds made by `node scripts/build-update-test.mjs`). It answers only GET for the files in the
// folder, on localhost, and says what was asked for.
import { createServer } from 'node:http';
import { createReadStream, readdirSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PORT = 8923;

/** Serves the files directly in `folder` (no sub-folders) until the returned server is closed. */
export function serveFolder(folder, port = PORT, log = console.log) {
  const files = new Map(readdirSync(folder).map((name) => [name, join(folder, name)]));
  const server = createServer((request, response) => {
    const name = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname.slice(1));
    const file = request.method === 'GET' && name === basename(name) ? files.get(name) : undefined;
    log(`${request.method} /${name} ${file ? 200 : 404}`);
    if (!file || !statSync(file).isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'Content-Length': statSync(file).size });
    createReadStream(file).pipe(response);
  });
  server.listen(port, '127.0.0.1');
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const version = process.argv[2];
  if (!version) throw new Error('Say which build to serve: node scripts/serve-update-test.mjs 1.2.0-test.2');
  const folder = join('release', 'update-test', version);
  serveFolder(folder);
  console.log(`Serving ${folder} on http://localhost:${PORT}/ (Ctrl+C to stop)`);
}
