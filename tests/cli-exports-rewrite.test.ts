import { execFile } from 'node:child_process';
import { access, cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

// These tests spawn real CLI builds; the default 5s Jest timeout flakes on
// slow runners even though every build succeeds.
jest.setTimeout(120_000);

const cli = path.resolve('bin/onekit.js');

async function writePackage(directory: string, packageJson: Record<string, unknown>) {
  await writeFile(path.join(directory, 'package.json'), JSON.stringify(packageJson, null, 2));
}

async function readOutputPackage(root: string) {
  return JSON.parse(await readFile(path.join(root, 'dist', 'package.json'), 'utf8'));
}

function exportLeaves(value: unknown, leaves: string[] = []): string[] {
  if (typeof value === 'string') leaves.push(value);
  else if (Array.isArray(value)) value.forEach(item => exportLeaves(item, leaves));
  else if (value && typeof value === 'object') {
    Object.values(value).forEach(item => exportLeaves(item, leaves));
  }
  return leaves;
}

// Regression: library-mode output used to spread the source package.json
// into dist/package.json, copying the source "exports" map unchanged. A
// source map pointing at ./src/... therefore shipped in the published
// package root, and every consumer import failed with
// ERR_MODULE_NOT_FOUND because dist/ contains no src/ tree.
describe('CLI library-mode exports rewriting', () => {
  it('rewrites root and subpath exports to emitted files a consumer can import', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-cli-exports-'));
    let consumer: string | undefined;
    try {
      await writePackage(root, {
        name: 'my-lib',
        version: '1.0.0',
        type: 'module',
        source: 'src/index.ts',
        main: 'src/index.ts',
        types: 'src/index.ts',
        exports: {
          '.': {
            browser: './src/index.ts',
            import: { types: './src/index.d.ts', default: './src/index.ts' },
            require: { types: './src/index.d.cts', default: './src/index.ts' },
          },
          // Extensionless and .js-for-.ts targets resolve to the same source.
          './util': {
            types: './src/util.ts',
            import: './src/util',
            require: './src/util.js',
            default: './src/util.ts',
          },
          './style.css': './src/style.css',
          './internal': null,
          './features/*': './src/features/*.ts',
          './missing': './src/missing.ts',
          './package.json': './package.json',
        },
      });
      await mkdir(path.join(root, 'src'), { recursive: true });
      await writeFile(path.join(root, 'src', 'index.ts'), [
        "import { helper } from './util';",
        'export const greet = (name: string): string => helper(name);',
        'export { helper };',
        '',
      ].join('\n'));
      await writeFile(path.join(root, 'src', 'util.ts'), "export const helper = (name: string): string => 'hi ' + name;\n");
      await writeFile(path.join(root, 'src', 'style.css'), '.my-lib { color: red; }\n');
      await mkdir(path.join(root, 'src', 'features'), { recursive: true });
      await writeFile(path.join(root, 'src', 'features', 'alpha.ts'), "export const alpha = 'A';\n");
      await writeFile(path.join(root, 'src', 'features', 'beta.ts'), "export const beta = 'B';\n");

      const { stderr } = await run(process.execPath, [cli, 'build', '--no-minify'], { cwd: root });
      // Entries that cannot be honoured are dropped loudly, not shipped broken.
      expect(stderr).toContain('dropping exports entry "./missing"');
      expect(stderr).not.toContain('pattern');

      const outputPackage = await readOutputPackage(root);
      expect(outputPackage.source).toBeUndefined();
      expect(outputPackage.types).toBe('index.d.ts');
      expect(outputPackage.exports).toEqual({
        '.': {
          browser: './my-lib.esm.js',
          import: { types: './index.d.ts', default: './my-lib.esm.js' },
          require: { types: './index.d.cts', default: './my-lib.cjs' },
        },
        './util': {
          types: './util.d.ts',
          import: './util.esm.js',
          require: './util.cjs',
          default: './util.esm.js',
        },
        './style.css': './style.css',
        './internal': null,
        // The "./features/*" pattern expands to the concrete subpaths
        // whose source files exist.
        './features/alpha': './features/alpha.esm.js',
        './features/beta': './features/beta.esm.js',
        './package.json': './package.json',
      });
      // Every advertised target exists inside the output package root.
      for (const leaf of exportLeaves(outputPackage.exports)) {
        await expect(access(path.join(root, 'dist', leaf))).resolves.toBeUndefined();
      }
      await expect(readFile(path.join(root, 'dist', 'style.css'), 'utf8'))
        .resolves.toContain('.my-lib');

      // A consumer installing the output directory as the package can import
      // the root and the subpath through both ESM and CJS resolution, and
      // the subpath exposes its own module surface, not the root bundle's.
      // Outside the fixture root: inside it, Node self-referencing would
      // resolve "my-lib" through the source package.json instead.
      const consumerDir = await mkdtemp(path.join(os.tmpdir(), 'onekit-cli-exports-consumer-'));
      consumer = consumerDir;
      await mkdir(path.join(consumerDir, 'node_modules'), { recursive: true });
      await cp(path.join(root, 'dist'), path.join(consumerDir, 'node_modules', 'my-lib'), { recursive: true });
      const esm = await run(process.execPath, [
        '--input-type=module', '-e',
        "const root = await import('my-lib');"
        + "const util = await import('my-lib/util');"
        + "const alpha = await import('my-lib/features/alpha');"
        + "const pkg = await import('my-lib/package.json', { with: { type: 'json' } });"
        + "console.log(root.greet('a'), util.helper('b'), 'greet' in util, alpha.alpha, pkg.default.name);",
      ], { cwd: consumerDir });
      expect(esm.stdout.trim()).toBe('hi a hi b false A my-lib');
      const cjs = await run(process.execPath, [
        '-e',
        "const root = require('my-lib'); const util = require('my-lib/util');"
        + "console.log(root.greet('a'), util.helper('b'), 'greet' in util);",
      ], { cwd: consumerDir });
      expect(cjs.stdout.trim()).toBe('hi a hi b false');
    } finally {
      await rm(root, { recursive: true, force: true });
      if (consumer) await rm(consumer, { recursive: true, force: true });
    }
  });

  it('preserves string and condition-object exports shapes and fixes dist-pointing targets', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-cli-exports-shapes-'));
    try {
      await mkdir(path.join(root, 'src'), { recursive: true });
      await writeFile(path.join(root, 'src', 'index.js'), [
        '/** @param {string} name @returns {string} */',
        "export function greet(name) { return 'hi ' + name; }",
        '',
      ].join('\n'));
      const buildWithExports = async (exportsField: unknown) => {
        await writePackage(root, {
          name: 'shape-lib', version: '1.0.0', type: 'module', exports: exportsField,
        });
        const result = await run(process.execPath, [cli, 'build', '--no-minify'], { cwd: root });
        return { ...result, outputPackage: await readOutputPackage(root) };
      };

      const stringShape = await buildWithExports('./src/index.js');
      expect(stringShape.outputPackage.exports).toBe('./shape-lib.esm.js');

      const conditionShape = await buildWithExports({
        types: './src/index.js',
        import: './src/index.js',
        require: './src/index.js',
        browser: './src/index.js',
        default: './src/index.js',
      });
      expect(conditionShape.outputPackage.exports).toEqual({
        types: './index.d.ts',
        import: './shape-lib.esm.js',
        require: './shape-lib.cjs',
        browser: './shape-lib.esm.js',
        default: './shape-lib.esm.js',
      });

      // A source map already written for publishing from the project root
      // (./dist/...) must not become dist/dist/... in the output root, and
      // a subpath that only names a previous build artifact is dropped.
      const distShape = await buildWithExports({
        '.': {
          types: './dist/index.d.ts',
          import: './dist/shape-lib.esm.js',
          require: './dist/shape-lib.cjs',
        },
        './util': './dist/util.js',
      });
      expect(distShape.outputPackage.exports).toEqual({
        '.': {
          types: './index.d.ts',
          import: './shape-lib.esm.js',
          require: './shape-lib.cjs',
        },
      });
      expect(distShape.stderr).toContain('dropping exports entry "./util"');

      // No source exports map: none is synthesized, so deep imports through
      // main/module/browser keep working as before.
      await writePackage(root, { name: 'shape-lib', version: '1.0.0', type: 'module' });
      await run(process.execPath, [cli, 'build', '--no-minify'], { cwd: root });
      const noExports = await readOutputPackage(root);
      expect(noExports.exports).toBeUndefined();
      expect(noExports.main).toBe('shape-lib.cjs');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('bundles nested subpaths and avoids output name collisions with the root bundle', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-cli-exports-nested-'));
    try {
      await writePackage(root, {
        name: 'my-lib',
        version: '1.0.0',
        type: 'module',
        exports: {
          '.': './src/index.ts',
          './foo/bar': { types: './src/foo/bar.ts', import: './src/foo/bar.ts', require: './src/foo/bar.ts' },
          // Would collide with the root bundle files (my-lib.esm.js/.cjs).
          './my-lib': './src/extra.ts',
        },
      });
      await mkdir(path.join(root, 'src', 'foo'), { recursive: true });
      await writeFile(path.join(root, 'src', 'index.ts'), 'export const root = 1;\n');
      await writeFile(path.join(root, 'src', 'foo', 'bar.ts'), 'export const bar = 2;\n');
      await writeFile(path.join(root, 'src', 'extra.ts'), 'export const extra = 3;\n');

      await run(process.execPath, [cli, 'build', '--no-minify'], { cwd: root });

      const outputPackage = await readOutputPackage(root);
      expect(outputPackage.exports).toEqual({
        '.': './my-lib.esm.js',
        './foo/bar': {
          types: './foo/bar.d.ts',
          import: './foo/bar.esm.js',
          require: './foo/bar.cjs',
        },
        './my-lib': './my-lib-entry.esm.js',
      });
      for (const leaf of exportLeaves(outputPackage.exports)) {
        await expect(access(path.join(root, 'dist', leaf))).resolves.toBeUndefined();
      }
      await expect(readFile(path.join(root, 'dist', 'my-lib-entry.esm.js'), 'utf8'))
        .resolves.toContain('extra');
      await expect(readFile(path.join(root, 'dist', 'my-lib.esm.js'), 'utf8'))
        .resolves.toContain('root');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('expands pattern subpaths with conditions, nested captures, assets, and explicit wins', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-cli-exports-pattern-'));
    try {
      await writePackage(root, {
        name: 'pat-lib',
        version: '1.0.0',
        type: 'module',
        exports: {
          '.': './src/index.ts',
          './features/*': {
            types: './src/features/*.ts',
            import: './src/features/*.ts',
            require: './src/features/*.ts',
          },
          // Explicit listing wins over the pattern match for the same key.
          './features/alpha': './src/features/alpha.ts',
          './assets/*': './src/assets/*.css',
          './missing/*': './src/nope/*.ts',
          './fixed/*': './src/index.ts',
        },
      });
      await mkdir(path.join(root, 'src', 'features', 'deep'), { recursive: true });
      await mkdir(path.join(root, 'src', 'assets'), { recursive: true });
      await writeFile(path.join(root, 'src', 'index.ts'), 'export const root = 1;\n');
      await writeFile(path.join(root, 'src', 'features', 'alpha.ts'), "export const alpha = 'A';\n");
      await writeFile(path.join(root, 'src', 'features', 'beta.ts'), "export const beta = 'B';\n");
      await writeFile(path.join(root, 'src', 'features', 'deep', 'gamma.ts'), "export const gamma = 'G';\n");
      // Declaration-only files are not runtime pattern matches.
      await writeFile(path.join(root, 'src', 'features', 'types-only.d.ts'), 'export type Only = string;\n');
      await writeFile(path.join(root, 'src', 'assets', 'theme.css'), '.theme { color: blue; }\n');

      const { stderr } = await run(process.execPath, [cli, 'build', '--no-minify'], { cwd: root });
      expect(stderr).toContain('already listed explicitly');
      expect(stderr).toContain('dropping exports entry "./missing/*": no source files match');
      expect(stderr).toContain('dropping exports entry "./fixed/*"');

      const outputPackage = await readOutputPackage(root);
      expect(outputPackage.exports).toEqual({
        '.': './pat-lib.esm.js',
        './features/beta': {
          types: './features/beta.d.ts',
          import: './features/beta.esm.js',
          require: './features/beta.cjs',
        },
        './features/deep/gamma': {
          types: './features/deep/gamma.d.ts',
          import: './features/deep/gamma.esm.js',
          require: './features/deep/gamma.cjs',
        },
        './features/alpha': './features/alpha.esm.js',
        './assets/theme': './assets/theme.css',
      });
      for (const leaf of exportLeaves(outputPackage.exports)) {
        await expect(access(path.join(root, 'dist', leaf))).resolves.toBeUndefined();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('builds with --cwd from another directory without scanning the caller tree', async () => {
    const project = await mkdtemp(path.join(os.tmpdir(), 'onekit-cli-cwd-project-'));
    const caller = await mkdtemp(path.join(os.tmpdir(), 'onekit-cli-cwd-caller-'));
    try {
      await writePackage(project, { name: 'cwd-lib', version: '1.0.0', type: 'module' });
      await mkdir(path.join(project, 'src'), { recursive: true });
      await writeFile(path.join(project, 'src', 'index.ts'), [
        'interface Greeter { greet(name: string): string }',
        'export const greeter: Greeter = { greet: (name: string): string => "hi " + name };',
        '',
      ].join('\n'));
      // A broken TypeScript file in the caller's tree must not leak into
      // the build: @rollup/plugin-typescript scans process.cwd() unless
      // the build runs from the project directory.
      await mkdir(path.join(caller, 'nested'), { recursive: true });
      await writeFile(path.join(caller, 'package.json'), '{"name":"caller","version":"1.0.0"}');
      await writeFile(
        path.join(caller, 'nested', 'bad.ts'),
        'export const broken: number = "not a number";\nconst x: Missing = 1;\n',
      );

      const { stdout, stderr } = await run(
        process.execPath,
        [cli, 'build', '--cwd', project, '--no-minify'],
        { cwd: caller },
      );
      expect(stdout).toContain('Build completed successfully');
      expect(stderr).not.toContain('bad.ts');
      const bundle = await readFile(path.join(project, 'dist', 'cwd-lib.esm.js'), 'utf8');
      expect(bundle).toContain('hi ');
      expect(bundle).not.toContain('interface Greeter');
    } finally {
      await rm(project, { recursive: true, force: true });
      await rm(caller, { recursive: true, force: true });
    }
  });
});
