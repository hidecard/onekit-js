// App-level benchmark: install footprint, subpath bundle size, and DOM
// update cost, compared against the numbers the docs publish
// (README "Install footprint", docs-site Installation "Bundle size").
//
//   npm run benchmark:app            # build, then measure and print
//   node scripts/benchmark-app.mjs --write   # also write benchmark-results/app.json
//
// Sizes are measured from the built dist/ plus `npm pack --dry-run`;
// the DOM workload renders a 100-row ok-for todo list in jsdom and
// toggles/adds/removes rows through the same directives the docs teach.
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';

const run = promisify(execFile);
const kb = (bytes) => Math.round((bytes / 1024) * 10) / 10;
const mb = (bytes) => Math.round((bytes / 1024 / 1024) * 10) / 10;

// Documented numbers (keep in sync with README/docs-site when they move).
const DOCUMENTED = {
  installPackages: 2,
  installNodeModulesMb: 12,
  reactiveMinKb: 4.0,
  reactiveGzipKb: 1.7,
  fullMinKb: 188,
  fullGzipKb: 58,
};

async function bundleReactiveOnly() {
  const { rollup } = await import('rollup');
  const terser = (await import('@rollup/plugin-terser')).default;
  // Measure what the docs claim: importing only { reactive, effect }
  // tree-shakes to ~4 KB. A virtual entry keeps unused exports out.
  const reactiveModule = new URL('../dist/esm/modules/reactive.js', import.meta.url).pathname;
  const virtualEntry = {
    name: 'benchmark-entry',
    resolveId: (id) => (id === 'benchmark-entry' ? id : null),
    load: (id) => (id === 'benchmark-entry'
      ? `import { reactive, effect } from ${JSON.stringify(reactiveModule)};\n`
        + 'const state = reactive({ count: 0 });\n'
        + 'effect(() => console.log(state.count));\n'
      : null),
  };
  const bundle = await rollup({
    input: 'benchmark-entry',
    plugins: [virtualEntry],
    treeshake: { moduleSideEffects: false },
    onwarn: () => {},
  });
  try {
    const { output } = await bundle.generate({
      format: 'es',
      plugins: [terser()],
    });
    const code = output[0].code;
    return { minBytes: Buffer.byteLength(code), gzipBytes: gzipSync(code).length };
  } finally {
    await bundle.close();
  }
}

async function packFootprint() {
  const { stdout } = await run(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['pack', '--dry-run', '--json'],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  const [pack] = JSON.parse(stdout);
  return {
    tarballBytes: pack.size,
    unpackedBytes: pack.unpackedSize,
    fileCount: pack.entryCount,
  };
}

async function domWorkload() {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><body><div id="app"></div></body>');
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.Node = dom.window.Node;
  globalThis.NodeFilter = dom.window.NodeFilter;
  globalThis.Event = dom.window.Event;

  const { compileTemplate, reactive } = await import('../dist/onekit.esm.js');
  const rows = Number(process.env.ONEKIT_BENCH_ROWS ?? 100);
  const state = reactive({
    items: Array.from({ length: rows }, (_, i) => ({
      id: i + 1,
      title: `Task ${i + 1}`,
      done: false,
    })),
    remove(id) {
      state.items = state.items.filter((item) => item.id !== id);
    },
  });

  const renderStart = performance.now();
  const element = compileTemplate(
    '<ul><li ok-for="todo in items">'
      + '<input type="checkbox" ok-model="todo.done">'
      + '<span>{{todo.title}}</span>'
      + '<button type="button" ok-on.click="remove(todo.id)">Remove</button>'
      + '</li></ul>',
    state,
  );
  document.querySelector('#app').appendChild(element);
  const renderMs = performance.now() - renderStart;
  if (element.querySelectorAll('li').length !== rows) {
    throw new Error('DOM benchmark: row count mismatch after render');
  }

  // Toggle every checkbox through the real ok-model binding.
  const boxes = element.querySelectorAll('input[type="checkbox"]');
  const toggleStart = performance.now();
  boxes.forEach((box) => {
    box.checked = true;
    box.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  });
  const toggleMs = performance.now() - toggleStart;
  if (!state.items.every((item) => item.done)) {
    throw new Error('DOM benchmark: ok-model toggle did not reach state');
  }

  // Remove every row through the real per-row ok-on.click handler.
  const removeStart = performance.now();
  let button = element.querySelector('li button');
  while (button) {
    button.click();
    button = element.querySelector('li button');
  }
  const removeMs = performance.now() - removeStart;
  if (state.items.length !== 0 || element.querySelectorAll('li').length !== 0) {
    throw new Error('DOM benchmark: row removal did not drain the list');
  }

  return {
    rows,
    renderMs: Math.round(renderMs * 10) / 10,
    toggleAllMs: Math.round(toggleMs * 10) / 10,
    removeAllMs: Math.round(removeMs * 10) / 10,
  };
}

const fullMin = await readFile(new URL('../dist/onekit.esm.min.js', import.meta.url));
const reactiveBundle = await bundleReactiveOnly();
const pack = await packFootprint();
const dom = await domWorkload();

const report = {
  generatedAt: new Date().toISOString(),
  node: process.version,
  documented: DOCUMENTED,
  measured: {
    install: {
      tarballMb: mb(pack.tarballBytes),
      unpackedMb: mb(pack.unpackedBytes),
      fileCount: pack.fileCount,
      note: 'unpacked tarball ≈ installed package size; + tslib ≈ documented node_modules total',
    },
    reactiveOnlyBundle: {
      minKb: kb(reactiveBundle.minBytes),
      gzipKb: kb(reactiveBundle.gzipBytes),
    },
    fullBundle: {
      minKb: kb(fullMin.length),
      gzipKb: kb(gzipSync(fullMin).length),
    },
    dom,
  },
};

const drift = (label, measured, documented) => {
  const ratio = measured / documented;
  const flag = ratio > 1.2 ? '  <-- >20% over documented, update docs or shrink' : '';
  console.log(`${label}: ${measured} (documented ~${documented})${flag}`);
};

console.log('OneKit app-level benchmark');
drift('install unpacked MB', report.measured.install.unpackedMb, DOCUMENTED.installNodeModulesMb);
console.log(`install tarball MB: ${report.measured.install.tarballMb} (${pack.fileCount} files)`);
drift('reactive-only min KB', report.measured.reactiveOnlyBundle.minKb, DOCUMENTED.reactiveMinKb);
drift('reactive-only gzip KB', report.measured.reactiveOnlyBundle.gzipKb, DOCUMENTED.reactiveGzipKb);
drift('full bundle min KB', report.measured.fullBundle.minKb, DOCUMENTED.fullMinKb);
drift('full bundle gzip KB', report.measured.fullBundle.gzipKb, DOCUMENTED.fullGzipKb);
console.log(
  `DOM ${dom.rows} rows: render ${dom.renderMs}ms, toggle-all ${dom.toggleAllMs}ms, remove-all ${dom.removeAllMs}ms`,
);

if (process.argv.includes('--write')) {
  await mkdir(new URL('../benchmark-results/', import.meta.url), { recursive: true });
  await writeFile(
    new URL('../benchmark-results/app.json', import.meta.url),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log('wrote benchmark-results/app.json');
}
