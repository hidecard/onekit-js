import { mkdir, access, readFile, writeFile, copyFile, readdir, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { spawnNpm } from './spawn-npm.js';
import { projectError } from './errors.js';
import { webcrypto } from 'node:crypto';
import { rollup } from 'rollup';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import typescript from '@rollup/plugin-typescript';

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

async function cleanOutputDir(outputDir, cwd, entryPath, base) {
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
    ...GENERATED_SUFFIXES.map(suffix => `${base}${suffix}`),
    'package.json', 'README.md',
  ];
  for (const name of known) {
    await rm(path.join(realOutput, name), { force: true });
  }
}

// Emit .d.ts declarations for the library entry (and the local modules it
// pulls in) with the bundled TypeScript compiler, so the published package
// actually carries types. Returns the entry declaration path relative to
// the output directory, or undefined when nothing could be emitted; a
// declaration problem warns instead of failing an otherwise good build,
// matching the bundler's noEmitOnError behaviour.
async function emitDeclarations(entryPath, outputDir) {
  try {
    const { default: ts } = await import('typescript');
    const program = ts.createProgram([entryPath], {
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
    const relativeEntry = path.relative(commonDir, entryPath)
      .replace(/\.(?:[cm]?[tj]sx?)$/, '.d.ts');
    const declarationPath = path.join(outputDir, relativeEntry);
    if (await exists(declarationPath)) {
      return path.relative(outputDir, declarationPath).split(path.sep).join('/');
    }
    const diagnostics = ts.getPreEmitDiagnostics(program)
      .slice(0, 3)
      .map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '));
    console.warn(
      'Warning: could not emit type declarations for the library entry.'
      + (diagnostics.length ? ` ${diagnostics.join(' ')}` : ''),
    );
    return undefined;
  } catch (error) {
    console.warn(`Warning: could not emit type declarations: ${error?.message ?? error}`);
    return undefined;
  }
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

  // Fail fast on an unsafe output directory instead of after bundling.
  await resolveOutputDir(outputDir, cwd, entryPath);
  // @rollup/plugin-typescript fails with TS18003 ("No inputs were found")
  // in a JavaScript-only project, so only load it when the project actually
  // contains TypeScript sources for it to transform.
  const plugins = [nodeResolve({ browser: true }), commonjs()];
  if (await hasTypeScriptSources(cwd)) {
    plugins.push(typescript({ tsconfig: false, exclude: ['tests/**', 'examples/**', 'dist/**'], compilerOptions: { target: 'ES2020', module: 'ESNext', sourceMap: true, declaration: false, declarationMap: false, noEmitOnError: false } }));
  }
  const bundle = await rollup({ input: entryPath, plugins });
  const base = pkg.name.replace(/[^a-zA-Z0-9_-]/g, '-');
  const outputs = [
    { file: path.join(outputDir, `${base}.esm.js`), format: 'es', sourcemap: true },
    { file: path.join(outputDir, `${base}.cjs`), format: 'cjs', sourcemap: true },
    { file: path.join(outputDir, `${base}.js`), format: 'iife', name: 'OneKitApp', sourcemap: true }
  ];
  if (minify) {
    // @rollup/plugin-terser loads serialize-javascript, which reads the Web
    // Crypto global at module evaluation. Node 18 has no global crypto, so
    // install it and import the plugin lazily (same pattern as
    // scripts/build-library.mjs).
    if (!globalThis.crypto) globalThis.crypto = webcrypto;
    const { default: terser } = await import('@rollup/plugin-terser');
    outputs.push(
      { file: path.join(outputDir, `${base}.esm.min.js`), format: 'es', sourcemap: true, plugins: [terser()] },
      { file: path.join(outputDir, `${base}.min.js`), format: 'iife', name: 'OneKitApp', sourcemap: true, plugins: [terser()] }
    );
  }
  try {
    // Clean only after the bundle compiled, so a failed build does not
    // destroy the previous output.
    await cleanOutputDir(outputDir, cwd, entryPath, base);
    for (const outputOptions of outputs) await bundle.write(outputOptions);
  } finally {
    await bundle.close();
  }
  const typesPath = await emitDeclarations(entryPath, outputDir);
  await writeFile(path.join(outputDir, 'package.json'), JSON.stringify({
    ...pkg,
    main: `${base}.cjs`,
    module: `${base}.esm.js`,
    browser: `${base}.js`,
    // Point at the declarations this build emitted; never carry over a
    // stale "types" path from the source package.json.
    types: typesPath,
    scripts: undefined,
    devDependencies: undefined,
  }, null, 2) + '\n');
  if (await exists(path.join(cwd, 'README.md'))) await copyFile(path.join(cwd, 'README.md'), path.join(outputDir, 'README.md'));
  console.log(`Build completed successfully: ${outputDir}`);
}
