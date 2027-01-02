import { webcrypto } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// serialize-javascript is loaded while Rollup config modules are evaluated.
// Install the Web Crypto global before importing Rollup/config so Node 18 CI
// behaves like newer Node versions.
if (!globalThis.crypto) globalThis.crypto = webcrypto;

// Start from an empty dist/ so stale artifacts from earlier builds (renamed
// or removed entries, old declaration trees) cannot survive into the
// published tarball ("files" includes dist). dist/ is fully generated:
// this script rebuilds the bundles, entries and types, and
// `npm run build` runs build-vite-plugin.mjs right after to regenerate
// dist/vite.*. The path is pinned to <repo>/dist and verified before the
// recursive delete so nothing outside the generated directory is touched.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(repo, 'dist');
if (path.basename(distDir) !== 'dist' || path.dirname(distDir) !== repo) {
  throw new Error(`Refusing to clean unexpected output directory: ${distDir}`);
}
await rm(distDir, { recursive: true, force: true });
await mkdir(distDir, { recursive: true });

const { rollup } = await import('rollup');
const configs = (await import('../rollup.config.js')).default;
for (const config of Array.isArray(configs) ? configs : [configs]) {
  const bundle = await rollup(config);
  try {
    for (const output of Array.isArray(config.output) ? config.output : [config.output]) {
      await bundle.write(output);
    }
  } finally {
    await bundle.close();
  }
}

// Per-subpath runtime entries + NodeNext-ready declarations (.d.ts/.d.cts).
await import('./build-package-entries.mjs');
