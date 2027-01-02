import { mkdir, access, readFile, writeFile, copyFile, readdir, realpath, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { spawnNpm } from './spawn-npm.js';
import { projectError } from './errors.js';
import { webcrypto } from 'node:crypto';
// Rollup + plugins are optional peer dependencies (keeps `npm i getonekit`
// light); they are loaded lazily only for library builds.
async function loadBuildTools() {
  try {
    const [rollupMod, resolveMod, commonjsMod, tsMod] = await Promise.all([
      import('rollup'),
      import('@rollup/plugin-node-resolve'),
      import('@rollup/plugin-commonjs'),
      import('@rollup/plugin-typescript'),
    ]);
    return { rollup: rollupMod.rollup, nodeResolve: resolveMod.nodeResolve, commonjs: commonjsMod.default, typescript: tsMod.default };
  } catch {
    throw projectError(
      'Library build needs Rollup and TypeScript, which are optional peer dependencies of getonekit.',
      'Install them: npm i -D rollup typescript @rollup/plugin-commonjs @rollup/plugin-node-resolve @rollup/plugin-terser @rollup/plugin-typescript',
      'build',
    );
  }
}

const exists = async target => {
  try { await access(target); return true; } catch { return false; }
};
const runProjectBuild = (cwd, outputDir) => new Promise((resolve, reject) => {
  const args = ['run', 'build'];
  if (outputDir) args.push('--', '--outDir', outputDir);
  const child = spawnNpm(args, { cwd, stdio: 'inherit' });
  child.once('error', () => reject(Object.assign(new Error('Unable to start the project build script.'), { exitCode: 1 })));
  child.once('exit', (code, signal) => {
    if (signal) return reject(Object.assign(new Error(`Project build stopped by ${signal}.`), { exitCode: 1 }));
    if ((code ?? 1) !== 0) return reject(Object.assign(new Error(`Project build failed with exit code ${code ?? 1}.`), { exitCode: code ?? 1 }));
    resolve();
  });
});

const VITE_CONFIGS = [
  'vite.config.ts', 'vite.config.js', 'vite.config.mts', 'vite.config.mjs',
  'vite.config.cts', 'vite.config.cjs',
];

// A Vite app may legitimately contain src/index.ts (a barrel, a re-export
// entry for tests, ...). Its presence alone must not turn `onekit build`
// into a library build that silently skips the app's own build script.
// An explicit "source" field is the documented library opt-in and always
// wins over these heuristics.
async function viteAppSignals(cwd, pkg) {
  const buildScript = typeof pkg.scripts?.build === 'string' ? pkg.scripts.build : '';
  const hasViteConfig = (await Promise.all(
    VITE_CONFIGS.map(name => exists(path.join(cwd, name))),
  )).some(Boolean);
  const hasIndexHtml = await exists(path.join(cwd, 'index.html'));
  const dependsOnVite = Boolean(pkg.dependencies?.vite || pkg.devDependencies?.vite);
  // Delegate when the build script runs Vite, or when an HTML app entry
  // plus Vite tooling shows this is an app whose own script (whatever it
  // wraps) owns the build. A lone vite.config with a non-Vite build script
  // (e.g. a library using Vite only for docs) stays a library build.
  const isViteApp = /\bvite\s+build\b/.test(buildScript)
    || (hasIndexHtml && (hasViteConfig || dependsOnVite));
  return { buildScript, hasViteConfig, hasIndexHtml, isViteApp };
}

const isInside = (parent, target) => {
  const relative = path.relative(parent, target);
  return relative !== '' && relative !== '..'
    && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

const GENERATED_SUFFIXES = [
  '.esm.js', '.esm.js.map', '.cjs', '.cjs.map', '.js', '.js.map',
  '.esm.min.js', '.esm.min.js.map', '.min.js', '.min.js.map',
];

// Remove stale artifacts from a previous build so they cannot survive into
// a published tarball (renamed package, --no-minify after a minified build,
// deleted modules' declarations, a README that no longer exists, ...).
//
// Safety: the output directory is only emptied wholesale when it lives
// strictly inside the project (the same rule Vite applies to emptyOutDir).
// An output directory outside the project keeps unknown files; only this
// build's own known generated names are removed there. Building into the
// project root, an ancestor of it, or a directory containing the entry
// point is refused outright instead of overwriting/deleting project files.
async function resolveOutputDir(outputDir, cwd, entryPath) {
  await mkdir(outputDir, { recursive: true });
  const [realOutput, realCwd, realEntry] = await Promise.all([
    realpath(outputDir), realpath(cwd), realpath(entryPath),
  ]);
  if (realOutput === realCwd || isInside(realOutput, realCwd) || isInside(realOutput, realEntry)) {
    throw new Error(
      `Refusing to build into "${outputDir}": it is the project root or contains project files. `
      + 'Choose a separate output directory, e.g. --out-dir dist.',
    );
  }
  return { realOutput, realCwd };
}

async function cleanOutputDir(outputDir, cwd, entryPath, bases) {
  const { realOutput, realCwd } = await resolveOutputDir(outputDir, cwd, entryPath);
  if (isInside(realCwd, realOutput)) {
    for (const name of await readdir(realOutput)) {
      await rm(path.join(realOutput, name), { recursive: true, force: true });
    }
    return;
  }
  console.warn(
    `Output directory "${outputDir}" is outside the project; `
    + 'only known generated files will be cleaned, other files are left untouched.',
  );
  const known = [
    ...bases.flatMap(base => GENERATED_SUFFIXES.map(suffix => `${base}${suffix}`)),
    'package.json', 'README.md',
  ];
  for (const name of known) {
    await rm(path.join(realOutput, name), { force: true });
  }
}

// Emit .d.ts declarations for the library entries (the root entry plus any
// exports subpath entries, and the local modules they pull in) with the
// bundled TypeScript compiler, so the published package actually carries
// types. Returns a map from entry path to its declaration path relative to
// the output directory; entries with no emitted declaration are absent. A
// declaration problem warns instead of failing an otherwise good build,
// matching the bundler's noEmitOnError behaviour.
async function emitDeclarations(entryPaths, outputDir) {
  const declarations = new Map();
  try {
    const { default: ts } = await import('typescript');
    const program = ts.createProgram(entryPaths, {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      declaration: true,
      emitDeclarationOnly: true,
      declarationDir: outputDir,
      allowJs: true,
      checkJs: false,
      skipLibCheck: true,
      esModuleInterop: true,
      forceConsistentCasingInFileNames: true,
      jsx: ts.JsxEmit.ReactJSX,
      noEmitOnError: false,
    });
    program.emit();
    const commonDir = program.getCommonSourceDirectory();
    const missing = [];
    for (const entryPath of entryPaths) {
      const relativeEntry = path.relative(commonDir, entryPath)
        .replace(/\.(?:[cm]?[tj]sx?)$/, '.d.ts');
      const declarationPath = path.join(outputDir, relativeEntry);
      if (await exists(declarationPath)) {
        declarations.set(
          entryPath,
          path.relative(outputDir, declarationPath).split(path.sep).join('/'),
        );
      } else {
        missing.push(path.basename(entryPath));
      }
    }
    if (missing.length) {
      const diagnostics = ts.getPreEmitDiagnostics(program)
        .slice(0, 3)
        .map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '));
      console.warn(
        `Warning: could not emit type declarations for: ${missing.join(', ')}.`
        + (diagnostics.length ? ` ${diagnostics.join(' ')}` : ''),
      );
    }
    return declarations;
  } catch (error) {
    console.warn(`Warning: could not emit type declarations: ${error?.message ?? error}`);
    return declarations;
  }
}

// --- exports map rewriting -------------------------------------------------
//
// The output directory is the published package root: its package.json
// already points main/module/browser/types at files inside it. Spreading
// the source package.json used to copy the source "exports" map unchanged,
// so a source map pointing at ./src/... shipped in dist/package.json and
// every consumer import (root and subpaths alike) failed with
// ERR_MODULE_NOT_FOUND because dist/ contains no src/. Instead, each
// concrete exports entry is planned against what this build actually
// emits and rewritten to a path relative to the output root:
//
//   "." and "./sub" runtime entries are bundled (root as before, subpaths
//   as additional <sub>.esm.js / <sub>.cjs bundles from the source file
//   their targets point at), "types" leaves point at the emitted .d.ts
//   (a .d.cts/.d.mts leaf keeps its suffix via a copy), "require" leaves
//   point at the .cjs bundle, and import/default/browser/module/other
//   conditions point at the .esm.js bundle (the browser condition is a
//   bundler module condition, matching this repo's own exports map; the
//   top-level "browser" field still points at the IIFE script). Asset
//   targets (css/json/...) are copied into the output. Condition nesting,
//   fallback arrays, null (blocked) entries and "./package.json" are
//   preserved. Pattern ("*") subpaths are expanded against the source
//   files their target pattern matches, and each match is then planned
//   exactly like an explicitly listed subpath (bundle, types, or asset),
//   so the output map lists the concrete subpaths this build emitted.
//   Entries that cannot be honoured — patterns matching no source file,
//   targets with no source file in the project (including targets that
//   only point into the output directory, which this build cleans) — are
//   dropped with a warning instead of shipping a path that cannot resolve.

const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const ASSET_EXTENSIONS = new Set([
  '.css', '.scss', '.sass', '.less', '.json', '.svg', '.png', '.jpg', '.jpeg',
  '.gif', '.webp', '.avif', '.ico', '.txt', '.md', '.html', '.wasm', '.node',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
]);

const isFile = async target => {
  try { return (await stat(target)).isFile(); } catch { return false; }
};

// Resolve an exports target to a real source file. Targets are written for
// consumers, so they may omit the extension, point at a directory index, or
// use the TypeScript convention of naming the emitted .js file for a .ts
// source.
async function resolveExportSource(cwd, leaf) {
  if (typeof leaf !== 'string' || !(leaf.startsWith('./') || leaf.startsWith('../'))) {
    return undefined;
  }
  if (leaf.includes('*')) return undefined;
  const candidate = path.resolve(cwd, leaf);
  const tries = [candidate];
  const swapped = candidate
    .replace(/\.mjs$/, '.mts').replace(/\.cjs$/, '.cts').replace(/\.js$/, '.ts');
  if (swapped !== candidate) tries.push(swapped, swapped.replace(/\.ts$/, '.tsx'));
  for (const extension of SOURCE_EXTENSIONS) tries.push(`${candidate}${extension}`);
  for (const extension of SOURCE_EXTENSIONS) tries.push(path.join(candidate, `index${extension}`));
  for (const target of tries) {
    if (await isFile(target)) return target;
  }
  return undefined;
}

function collectExportLeaves(value, conditions = [], leaves = []) {
  if (typeof value === 'string') {
    leaves.push({ leaf: value, conditions });
  } else if (Array.isArray(value)) {
    for (const item of value) collectExportLeaves(item, conditions, leaves);
  } else if (value && typeof value === 'object') {
    for (const [condition, nested] of Object.entries(value)) {
      collectExportLeaves(nested, [...conditions, condition], leaves);
    }
  }
  return leaves;
}

const CONDITION_PREFERENCE = { import: 0, default: 1, module: 1, browser: 2, node: 3, require: 4 };
const leafPreference = conditions => Math.min(
  5,
  ...conditions.map(condition => CONDITION_PREFERENCE[condition] ?? 5),
);

const sanitizeSegment = segment => segment.replace(/[^a-zA-Z0-9._-]/g, '-');

function deriveEntryName(key) {
  const segments = key.slice(2).split('/').map(sanitizeSegment).filter(Boolean);
  if (segments.length) {
    segments[segments.length - 1] = segments[segments.length - 1]
      .replace(/\.(?:[cm]?[tj]sx?)$/, '').replace(/\.+$/, '');
  }
  return segments.filter(Boolean).join('/');
}

// Scan the directory a pattern target points into and return the capture
// for every file matching "<prefix>*<suffix>" (captures may span
// directories, matching Node's pattern substitution). Declaration files
// are not runtime sources for a .ts pattern, source maps are never
// entries, and the output directory / dependency trees are never scanned.
async function scanPatternCaptures(cwd, outputDir, leaf) {
  const [prefix, suffix] = leaf.split('*');
  const slash = prefix.lastIndexOf('/');
  const dirPart = slash >= 0 ? prefix.slice(0, slash + 1) : './';
  const namePrefix = slash >= 0 ? prefix.slice(slash + 1) : prefix;
  const scanRoot = path.resolve(cwd, dirPart);
  const skipDirs = new Set(['node_modules', '.git']);
  const captures = [];
  const stack = [scanRoot];
  let visited = 0;
  while (stack.length && visited < 10_000) {
    const directory = stack.pop();
    if (directory === outputDir || isInside(outputDir, directory)) continue;
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      visited += 1;
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name) && !entry.name.startsWith('.')) stack.push(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      const relative = path.relative(scanRoot, fullPath).split(path.sep).join('/');
      if (!relative.startsWith(namePrefix) || !relative.endsWith(suffix)) continue;
      const capture = relative.slice(
        namePrefix.length,
        suffix ? relative.length - suffix.length : undefined,
      );
      if (!capture || capture.split('/').some(segment => segment.startsWith('.'))) continue;
      if (/\.(?:d\.ts|d\.mts|d\.cts)$/.test(relative) && !suffix.startsWith('.d.')) continue;
      if (relative.endsWith('.map') && suffix !== '.map') continue;
      captures.push(capture);
    }
  }
  return captures.sort();
}

function substituteCapture(value, capture) {
  if (typeof value === 'string') return value.replaceAll('*', capture);
  if (Array.isArray(value)) return value.map(item => substituteCapture(item, capture));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([condition, nested]) => [condition, substituteCapture(nested, capture)]),
    );
  }
  return value;
}

// Expand pattern ("*") exports entries into the concrete subpaths their
// target pattern matches on disk. An explicitly listed subpath wins over
// a pattern match for the same key. Patterns that cannot be expanded
// (no "*" in any runtime target, multiple "*", no matching files) are
// dropped with a warning, as before.
async function expandPatternEntries(map, { cwd, outputDir }) {
  const expanded = {};
  const explicitKeys = new Set(Object.keys(map).filter(key => !key.includes('*')));
  for (const [key, value] of Object.entries(map)) {
    if (!key.includes('*')) {
      expanded[key] = value;
      continue;
    }
    if (key.split('*').length !== 2) {
      console.warn(`Warning: dropping exports entry "${key}": pattern subpaths may contain only one "*".`);
      continue;
    }
    const runtimeLeaves = collectExportLeaves(value)
      .filter(({ conditions }) => !conditions.includes('types'));
    const patternLeaves = runtimeLeaves
      .filter(({ leaf }) => leaf.includes('*'))
      .sort((a, b) => leafPreference(a.conditions) - leafPreference(b.conditions));
    if (!patternLeaves.length) {
      console.warn(
        `Warning: dropping exports entry "${key}": its target has no "*" to expand against source files.`,
      );
      continue;
    }
    const { leaf } = patternLeaves[0];
    if (leaf.split('*').length !== 2 || !(leaf.startsWith('./') || leaf.startsWith('../'))) {
      console.warn(
        `Warning: dropping exports entry "${key}": pattern target "${leaf}" must be a relative path with one "*".`,
      );
      continue;
    }
    const captures = await scanPatternCaptures(cwd, outputDir, leaf);
    if (!captures.length) {
      console.warn(
        `Warning: dropping exports entry "${key}": no source files match "${leaf}".`,
      );
      continue;
    }
    for (const capture of captures) {
      const concreteKey = key.replace('*', capture);
      if (explicitKeys.has(concreteKey) || concreteKey in expanded) {
        console.warn(
          `Warning: ignoring pattern match "${concreteKey}" from exports "${key}": `
          + 'that subpath is already listed explicitly.',
        );
        continue;
      }
      expanded[concreteKey] = substituteCapture(value, capture);
    }
  }
  return expanded;
}

async function planExports(pkg, { cwd, outputDir, entryPath, base }) {
  if (pkg.exports === undefined) return undefined;
  let shape;
  let map;
  if (typeof pkg.exports === 'string' || Array.isArray(pkg.exports)) {
    shape = 'root-value';
    map = { '.': pkg.exports };
  } else if (pkg.exports && typeof pkg.exports === 'object') {
    const keys = Object.keys(pkg.exports);
    if (!keys.length) return { shape: 'empty', entries: [] };
    if (keys.every(key => !key.startsWith('.'))) {
      shape = 'root-conditions';
      map = { '.': pkg.exports };
    } else {
      shape = 'map';
      map = {};
      for (const key of keys) {
        if (key.startsWith('.')) {
          map[key] = pkg.exports[key];
        } else {
          console.warn(
            `Warning: ignoring exports key "${key}": subpath keys and condition keys cannot be mixed.`,
          );
        }
      }
    }
  } else {
    console.warn('Warning: ignoring invalid "exports" in package.json: expected a string, array, or object.');
    return { shape: 'invalid', entries: [] };
  }

  if (shape === 'map') {
    map = await expandPatternEntries(map, { cwd, outputDir });
  }

  const entries = [];
  // The root bundle always occupies <base>.* in the output, even when the
  // exports map has no "." entry, so that name is never reused.
  const usedNames = new Set([base]);
  const reservedFiles = new Set([
    'package.json', 'README.md',
    ...GENERATED_SUFFIXES.map(suffix => `${base}${suffix}`),
  ]);

  for (const [key, value] of Object.entries(map)) {
    if (value === null) {
      entries.push({ key, value, kind: 'blocked' });
      continue;
    }
    if (key === './package.json') {
      entries.push({ key, value, kind: 'package-json' });
      continue;
    }
    if (key !== '.' && !key.startsWith('./')) {
      console.warn(`Warning: dropping exports entry "${key}": subpath keys must start with "./".`);
      continue;
    }
    if (key.includes('*')) {
      // expandPatternEntries already turned patterns into concrete keys;
      // this is a safety net for shapes that bypass expansion.
      console.warn(`Warning: dropping exports entry "${key}": pattern subpath was not expanded.`);
      continue;
    }
    const leaves = collectExportLeaves(value);
    const runtimeLeaves = leaves.filter(({ conditions }) => !conditions.includes('types'));
    const candidates = [];
    for (const { leaf, conditions } of runtimeLeaves) {
      const resolved = await resolveExportSource(cwd, leaf);
      // A target inside the output directory names a previous build's
      // artifact, which this build cleans; it is not a source to bundle.
      if (resolved && resolved !== outputDir && !isInside(outputDir, resolved)) {
        candidates.push({ leaf, conditions, resolved });
      }
    }
    const isAsset = candidate => ASSET_EXTENSIONS.has(path.extname(candidate.resolved).toLowerCase());
    const sourceCandidates = candidates.filter(candidate => !isAsset(candidate))
      .sort((a, b) => leafPreference(a.conditions) - leafPreference(b.conditions));
    const assetCandidates = candidates.filter(isAsset).filter(candidate => {
      // Asset leaves on a bundle entry are copied by basename; never let
      // one overwrite a generated bundle or the output package.json.
      const destName = sanitizeSegment(path.basename(candidate.resolved));
      if (reservedFiles.has(destName) || usedNames.has(destName.replace(/\.(?:esm\.js|cjs|js)$/, ''))) {
        console.warn(
          `Warning: ignoring asset target "${candidate.leaf}" of exports "${key}": `
          + `"${destName}" collides with a generated file.`,
        );
        return false;
      }
      return true;
    });

    if (key === '.') {
      const others = [...new Set(sourceCandidates.map(candidate => candidate.resolved))]
        .filter(resolved => resolved !== entryPath);
      if (others.length) {
        console.warn(
          `Warning: exports "." points at ${others.map(other => path.relative(cwd, other)).join(', ')} `
          + `but the library entry is ${path.relative(cwd, entryPath)}; `
          + 'the output exports point at the bundle built from the library entry.',
        );
      }
      entries.push({
        key, value, kind: 'bundle', name: base, sourcePath: entryPath, assets: assetCandidates,
      });
      continue;
    }
    if (sourceCandidates.length) {
      const [chosen, ...rest] = sourceCandidates;
      const others = [...new Set(rest.map(candidate => candidate.resolved))]
        .filter(resolved => resolved !== chosen.resolved);
      if (others.length) {
        console.warn(
          `Warning: exports "${key}" points at multiple source files; bundling `
          + `${path.relative(cwd, chosen.resolved)} for every condition.`,
        );
      }
      let name = deriveEntryName(key);
      if (!name) {
        console.warn(`Warning: dropping exports entry "${key}": cannot derive an output file name.`);
        continue;
      }
      if (usedNames.has(name)) {
        let suffix = '-entry';
        let counter = 2;
        while (usedNames.has(`${name}${suffix}`)) {
          suffix = `-entry-${counter}`;
          counter += 1;
        }
        name = `${name}${suffix}`;
      }
      usedNames.add(name);
      entries.push({
        key, value, kind: 'bundle', name, sourcePath: chosen.resolved, assets: assetCandidates,
      });
      continue;
    }
    if (assetCandidates.length) {
      let destName = key.slice(2).split('/').map(sanitizeSegment).filter(Boolean).join('/');
      // A pattern capture (or extensionless key) loses the asset's
      // extension; keep it so the emitted file is still recognisable
      // (e.g. "./assets/*" -> "./assets/theme.css", not "./assets/theme").
      const sourceExtension = path.extname(assetCandidates[0].resolved).toLowerCase();
      if (sourceExtension && !destName.toLowerCase().endsWith(sourceExtension)) {
        destName += sourceExtension;
      }
      if (!destName || reservedFiles.has(destName)) {
        console.warn(`Warning: dropping exports entry "${key}": its output name collides with a generated file.`);
        continue;
      }
      reservedFiles.add(destName);
      entries.push({
        key, value, kind: 'asset', sourcePath: assetCandidates[0].resolved, destName, assets: [],
      });
      continue;
    }
    const targets = runtimeLeaves.map(({ leaf }) => leaf).join(', ') || '(no runtime target)';
    console.warn(
      `Warning: dropping exports entry "${key}": no source file found for ${targets}. `
      + 'Point it at a file in the project so it can be built into the output.',
    );
  }
  return { shape, entries };
}

const DROP_LEAF = Symbol('drop-leaf');

function rewriteExports(plan, typesBySource) {
  if (plan.shape === 'empty') return { value: {}, typeCopies: [], assetCopies: [] };
  if (plan.shape === 'invalid') return { value: undefined, typeCopies: [], assetCopies: [] };
  const typeCopies = [];
  const assetCopies = [];
  const warnedTypes = new Set();

  const rewriteValue = (entry, value, conditions) => {
    if (value === null) return null;
    if (typeof value === 'string') {
      if (entry.kind === 'package-json') return './package.json';
      if (conditions.includes('types')) {
        const typesPath = entry.kind === 'bundle' ? typesBySource.get(entry.sourcePath) : undefined;
        if (!typesPath) {
          if (!warnedTypes.has(entry.key)) {
            warnedTypes.add(entry.key);
            console.warn(
              `Warning: dropping the "types" condition of exports "${entry.key}": `
              + 'no type declarations were emitted for it.',
            );
          }
          return DROP_LEAF;
        }
        const variant = value.endsWith('.d.cts') ? '.d.cts'
          : value.endsWith('.d.mts') ? '.d.mts' : '.d.ts';
        const variantPath = typesPath.replace(/\.d\.ts$/, variant);
        if (variantPath !== typesPath) typeCopies.push({ from: typesPath, to: variantPath });
        return `./${variantPath}`;
      }
      if (entry.kind === 'asset') return `./${entry.destName}`;
      const asset = entry.assets.find(candidate => candidate.leaf === value);
      if (asset) {
        const destName = sanitizeSegment(path.basename(asset.resolved));
        assetCopies.push({ sourcePath: asset.resolved, destName });
        return `./${destName}`;
      }
      if (conditions.includes('require')) return `./${entry.name}.cjs`;
      return `./${entry.name}.esm.js`;
    }
    if (Array.isArray(value)) {
      const rewritten = value
        .map(item => rewriteValue(entry, item, conditions))
        .filter(item => item !== DROP_LEAF);
      return rewritten.length ? rewritten : DROP_LEAF;
    }
    if (value && typeof value === 'object') {
      const rewritten = {};
      for (const [condition, nested] of Object.entries(value)) {
        const result = rewriteValue(entry, nested, [...conditions, condition]);
        if (result !== DROP_LEAF) rewritten[condition] = result;
      }
      return Object.keys(rewritten).length ? rewritten : DROP_LEAF;
    }
    return DROP_LEAF;
  };

  if (plan.shape === 'root-value' || plan.shape === 'root-conditions') {
    const [entry] = plan.entries;
    if (!entry) return { value: undefined, typeCopies, assetCopies };
    const rewritten = rewriteValue(entry, entry.value, []);
    return { value: rewritten === DROP_LEAF ? undefined : rewritten, typeCopies, assetCopies };
  }
  const value = {};
  for (const entry of plan.entries) {
    if (entry.kind === 'blocked') {
      value[entry.key] = null;
      continue;
    }
    const rewritten = rewriteValue(entry, entry.value, []);
    if (rewritten !== DROP_LEAF) value[entry.key] = rewritten;
  }
  return { value, typeCopies, assetCopies };
}

// Bounded scan for TypeScript sources, skipping generated/dependency trees.
async function hasTypeScriptSources(cwd) {
  const skip = new Set(['node_modules', 'dist', '.git', 'coverage']);
  const stack = [cwd];
  let visited = 0;
  while (stack.length && visited < 10_000) {
    const directory = stack.pop();
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      visited += 1;
      if (entry.isDirectory()) {
        if (!skip.has(entry.name)) stack.push(path.join(directory, entry.name));
      } else if (/\.(?:[cm]?ts|tsx)$/.test(entry.name)) {
        return true;
      }
    }
  }
  return false;
}

// The library build itself. Runs with the process working directory set
// to the project directory (see build()): @rollup/plugin-typescript
// derives its tsconfig base path, include scan, and include/exclude
// filter root from process.cwd(), so building with --cwd from elsewhere
// would otherwise scan the caller's tree (surfacing its diagnostics)
// and fail to transform the project's own TypeScript entry.
async function buildLibrary({ pkg, cwd, outputDir, entryPath, minify }) {
  // Fail fast on an unsafe output directory instead of after bundling.
  await resolveOutputDir(outputDir, cwd, entryPath);
  // @rollup/plugin-typescript fails with TS18003 ("No inputs were found")
  // in a JavaScript-only project, so only load it when the project actually
  // contains TypeScript sources for it to transform.
  const { rollup, nodeResolve, commonjs, typescript } = await loadBuildTools();
  const plugins = [nodeResolve({ browser: true }), commonjs()];
  if (await hasTypeScriptSources(cwd)) {
    plugins.push(typescript({ tsconfig: false, filterRoot: cwd, exclude: ['tests/**', 'examples/**', 'dist/**'], compilerOptions: { target: 'ES2020', module: 'ESNext', sourceMap: true, declaration: false, declarationMap: false, noEmitOnError: false } }));
  }
  const base = pkg.name.replace(/[^a-zA-Z0-9_-]/g, '-');
  // Plan the exports map before bundling: concrete subpath entries become
  // additional bundles, so they must compile (or fail) with the root entry.
  const exportsPlan = await planExports(pkg, { cwd, outputDir, entryPath, base });
  const subpathEntries = (exportsPlan?.entries ?? [])
    .filter(entry => entry.kind === 'bundle' && entry.key !== '.');
  const assetEntries = (exportsPlan?.entries ?? []).filter(entry => entry.kind === 'asset');

  let terser;
  if (minify) {
    // @rollup/plugin-terser loads serialize-javascript, which reads the Web
    // Crypto global at module evaluation. Node 18 has no global crypto, so
    // install it and import the plugin lazily (same pattern as
    // scripts/build-library.mjs).
    if (!globalThis.crypto) globalThis.crypto = webcrypto;
    terser = (await import('@rollup/plugin-terser')).default;
  }
  const outputs = [
    { file: path.join(outputDir, `${base}.esm.js`), format: 'es', sourcemap: true },
    { file: path.join(outputDir, `${base}.cjs`), format: 'cjs', sourcemap: true },
    { file: path.join(outputDir, `${base}.js`), format: 'iife', name: 'OneKitApp', sourcemap: true }
  ];
  if (minify) {
    outputs.push(
      { file: path.join(outputDir, `${base}.esm.min.js`), format: 'es', sourcemap: true, plugins: [terser()] },
      { file: path.join(outputDir, `${base}.min.js`), format: 'iife', name: 'OneKitApp', sourcemap: true, plugins: [terser()] }
    );
  }
  const subpathOutputs = entry => {
    const entryOutputs = [
      { file: path.join(outputDir, `${entry.name}.esm.js`), format: 'es', sourcemap: true },
      { file: path.join(outputDir, `${entry.name}.cjs`), format: 'cjs', sourcemap: true },
    ];
    if (minify) {
      entryOutputs.push({
        file: path.join(outputDir, `${entry.name}.esm.min.js`),
        format: 'es', sourcemap: true, plugins: [terser()],
      });
    }
    return entryOutputs;
  };

  const bundle = await rollup({ input: entryPath, plugins });
  const subpathBundles = [];
  try {
    for (const entry of subpathEntries) {
      subpathBundles.push({ entry, bundle: await rollup({ input: entry.sourcePath, plugins }) });
    }
    // Clean only after every bundle compiled, so a failed build does not
    // destroy the previous output.
    await cleanOutputDir(
      outputDir, cwd, entryPath,
      [base, ...subpathEntries.map(entry => entry.name)],
    );
    for (const outputOptions of outputs) await bundle.write(outputOptions);
    for (const { entry, bundle: subpathBundle } of subpathBundles) {
      for (const outputOptions of subpathOutputs(entry)) await subpathBundle.write(outputOptions);
    }
    for (const entry of assetEntries) {
      const destination = path.join(outputDir, entry.destName);
      await mkdir(path.dirname(destination), { recursive: true });
      await copyFile(entry.sourcePath, destination);
    }
  } finally {
    await bundle.close();
    for (const { bundle: subpathBundle } of subpathBundles) await subpathBundle.close();
  }
  const declarationSources = [...new Set([entryPath, ...subpathEntries.map(entry => entry.sourcePath)])];
  const typesBySource = await emitDeclarations(declarationSources, outputDir);
  const typesPath = typesBySource.get(entryPath);
  const rewrittenExports = exportsPlan ? rewriteExports(exportsPlan, typesBySource) : undefined;
  if (rewrittenExports) {
    for (const copy of rewrittenExports.typeCopies) {
      const destination = path.join(outputDir, copy.to);
      await mkdir(path.dirname(destination), { recursive: true });
      await copyFile(path.join(outputDir, copy.from), destination);
    }
    // Asset leaves hanging off a bundle entry (e.g. a browser CSS target)
    // are copied next to the bundles their condition now points at.
    const copiedAssets = new Set();
    for (const copy of rewrittenExports.assetCopies) {
      if (copiedAssets.has(copy.destName)) continue;
      copiedAssets.add(copy.destName);
      await copyFile(copy.sourcePath, path.join(outputDir, copy.destName));
    }
  }
  await writeFile(path.join(outputDir, 'package.json'), JSON.stringify({
    ...pkg,
    main: `${base}.cjs`,
    module: `${base}.esm.js`,
    browser: `${base}.js`,
    // Point at the declarations this build emitted; never carry over a
    // stale "types" path from the source package.json.
    types: typesPath,
    // Rewritten to the files this build emitted (see planExports); never
    // copy the source exports map, whose ./src/... targets do not exist
    // in the output. Without a source exports map none is synthesized, so
    // deep imports keep working through main/module/browser.
    exports: rewrittenExports?.value,
    // "source" names the unbuilt entry for bundlers; the output has no
    // source tree, so carrying it over would point at a missing file.
    source: undefined,
    scripts: undefined,
    devDependencies: undefined,
  }, null, 2) + '\n');
  if (await exists(path.join(cwd, 'README.md'))) await copyFile(path.join(cwd, 'README.md'), path.join(outputDir, 'README.md'));
  console.log(`Build completed successfully: ${outputDir}`);
}


export async function build(options = {}) {
  const { output = 'dist', minify = true } = options;
  // Parity with dev/preview/test: --cwd selects the project, and a relative
  // --out-dir is resolved inside that project, not the caller's directory.
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const outputDir = path.resolve(cwd, output);
  const packagePath = path.join(cwd, 'package.json');
  if (!await exists(packagePath)) {
    throw projectError(
      `package.json not found in ${cwd}.`,
      'Run this command from a project directory or pass --cwd <dir>.',
      'build',
    );
  }
  let pkg;
  try {
    pkg = JSON.parse(await readFile(packagePath, 'utf8'));
  } catch {
    throw projectError(`Invalid JSON in ${packagePath}.`, 'Fix package.json syntax and run the command again.', 'build');
  }
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
    throw projectError(`Invalid package.json in ${cwd}: expected a JSON object.`, 'Fix package.json and run the command again.', 'build');
  }
  const explicitSource = typeof pkg.source === 'string' && pkg.source ? pkg.source : undefined;
  const entryPoint = explicitSource
    || (await exists(path.resolve(cwd, 'src/index.ts')) ? 'src/index.ts' : 'src/index.js');
  const entryPath = path.resolve(cwd, entryPoint);
  const entryExists = await exists(entryPath);
  const { buildScript, hasViteConfig, hasIndexHtml, isViteApp } = await viteAppSignals(cwd, pkg);
  // A build script that itself calls `onekit build` must not be delegated
  // to, or the CLI would recurse into itself.
  const delegatesToSelf = /\bonekit(?:\.js)?\s+build\b/.test(buildScript);

  if (!explicitSource && isViteApp && buildScript && !delegatesToSelf) {
    console.log('Vite app detected; delegating to the project build script.');
    await runProjectBuild(cwd, output === 'dist' ? undefined : outputDir);
    return;
  }
  if (!entryExists) {
    if (buildScript && !delegatesToSelf) {
      console.log('No library entrypoint found; delegating to the project build script.');
      await runProjectBuild(cwd, output === 'dist' ? undefined : outputDir);
      return;
    }
    throw projectError(
      `Entry point "${entryPoint}" not found in ${cwd}.`,
      'Create src/index.ts (or src/index.js), set "source" in package.json, or add a "build" script.',
      'build',
    );
  }
  if (!explicitSource && hasViteConfig && hasIndexHtml && !buildScript) {
    throw projectError(
      'This looks like a Vite app (vite.config + index.html) but package.json has no "build" script.',
      'Add "build": "vite build", or set "source" in package.json to build it as a library.',
      'build',
    );
  }
  if (typeof pkg.name !== 'string' || !pkg.name.trim()) {
    throw projectError(
      'package.json has no "name"; the library bundle file names are derived from it.',
      'Add a "name" field to package.json, e.g. "name": "my-library".',
      'build',
    );
  }

  // --cwd means "build as if run from the project directory". The
  // TypeScript plugin scans/filters relative to process.cwd(), so run
  // the library build from the project directory and restore the
  // caller's directory afterwards (also on failure).
  const callerCwd = process.cwd();
  process.chdir(cwd);
  try {
    await buildLibrary({ pkg, cwd, outputDir, entryPath, minify });
  } finally {
    process.chdir(callerCwd);
  }
}
