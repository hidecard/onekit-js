import typescript from '@rollup/plugin-typescript';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import terser from '@rollup/plugin-terser';
import { webcrypto } from 'node:crypto';
import { readdirSync } from 'node:fs';
import path from 'node:path';

// Node 18 does not expose Web Crypto as a global in every CI image.
if (!globalThis.crypto) globalThis.crypto = webcrypto;

// serialize-javascript used by terser requires a global Web Crypto API on
// Node 18. Keep CI portable by skipping only minification on Node 18; release
// builds on Node 20+ still emit the optimized artifacts.
const canMinify = Number(process.versions.node.split('.')[0]) >= 20;
const minify = canMinify ? [terser()] : [];

// Two builds from the same entry:
// 1. Single-file bundles (UMD/min/ESM/CJS) for script tags, CDN use and
//    CommonJS consumers. These cannot tree-shake below the whole library.
// 2. Per-module ESM under dist/esm/ (preserveModules), which is what the
//    package "import"/"module" entries resolve to. Combined with the
//    "sideEffects" allowlist in package.json, bundlers can drop every
//    module a consumer does not use instead of retaining the top-level
//    registrations of the whole library (measured: importing only
//    { reactive, effect } from the single-file ESM bundle retained
//    51.0 KiB min / 15.7 KiB gzip under Rollup+Terser).
export default [
  {
    input: 'src/index.ts',
    output: [
      {
        file: 'dist/onekit.js',
        format: 'umd',
        name: 'OneKit',
        sourcemap: true
      },
      {
        file: 'dist/onekit.min.js',
        format: 'umd',
        name: 'OneKit',
        sourcemap: true,
        plugins: minify
      },
      {
        file: 'dist/onekit.esm.js',
        format: 'es',
        sourcemap: true
      },
      {
        file: 'dist/onekit.esm.min.js',
        format: 'es',
        sourcemap: true,
        plugins: minify
      },
      {
        file: 'dist/onekit.cjs',
        format: 'cjs',
        sourcemap: true
      }
    ],
    plugins: [
      nodeResolve(),
      commonjs(),
      typescript()
    ]
  },
  {
    // Every src module is an entry so each dist/esm file keeps its full
    // export surface (a single root entry lets Rollup drop re-exports it
    // flattened into the root, e.g. core/index's devtools/scope surface,
    // which the ./core subpath declares). The Vite plugin is built
    // separately into dist/vite.* and stays out of the browser graph.
    input: Object.fromEntries(
      readdirSync('src', { recursive: true })
        .filter((file) => file.endsWith('.ts') && file !== 'vite.ts' && file !== 'vite-plugin.ts')
        .sort()
        .map((file) => [
          file.replace(/\.ts$/, '').split(path.sep).join('/'),
          `src/${file.split(path.sep).join('/')}`
        ])
    ),
    output: {
      dir: 'dist/esm',
      format: 'es',
      sourcemap: true,
      preserveModules: true,
      preserveModulesRoot: 'src',
      entryFileNames: '[name].js'
    },
    plugins: [
      nodeResolve(),
      commonjs(),
      // Declarations come from the single-file build above; this pass only
      // emits per-module JavaScript. outDir must sit inside the Rollup dir
      // or @rollup/plugin-typescript refuses the configuration.
      typescript({
        declaration: false,
        declarationMap: false,
        compilerOptions: { outDir: 'dist/esm', declarationDir: undefined }
      })
    ]
  }
];
