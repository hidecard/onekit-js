import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

// These tests spawn real node/npm subprocesses; the default 5s Jest timeout
// flakes on slow runners even though every delegated command succeeds.
jest.setTimeout(60_000);

const cli = path.resolve('bin/onekit.js');

async function writePackage(directory: string, packageJson: Record<string, unknown>) {
  await writeFile(path.join(directory, 'package.json'), JSON.stringify(packageJson, null, 2));
}

async function writeViteApp(root: string, packageJson: Record<string, unknown>) {
  await writePackage(root, packageJson);
  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(path.join(root, 'index.html'), '<script type="module" src="/src/main.ts"></script>');
  await writeFile(path.join(root, 'vite.config.ts'), 'export default {};\n');
  await writeFile(path.join(root, 'src', 'main.ts'), 'export const main = 1;\n');
  // A barrel/entry that must not turn the app build into a library build.
  await writeFile(path.join(root, 'src', 'index.ts'), 'export const lib = 2;\n');
}

describe('CLI mediums (PRODUCTION_AUDIT item 4)', () => {
  it('delegates to the project build script for a Vite app that has src/index.ts', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-cli-vite-hijack-'));
    try {
      await writeViteApp(root, {
        name: 'vite-app',
        type: 'module',
        scripts: { build: 'node -e "require(\'node:fs\').writeFileSync(\'vite-marker.txt\', \'delegated\')"' },
        devDependencies: { vite: '^7.2.6' },
      });
      await run(process.execPath, [cli, 'build'], { cwd: root });
      await expect(readFile(path.join(root, 'vite-marker.txt'), 'utf8')).resolves.toBe('delegated');
      // No library bundle was produced instead of the app build.
      await expect(readdir(path.join(root, 'dist'))).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('fails clearly for a Vite app with no build script instead of library-building it', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-cli-vite-noscript-'));
    try {
      await writeViteApp(root, { name: 'vite-app', type: 'module', devDependencies: { vite: '^7.2.6' } });
      await expect(run(process.execPath, [cli, 'build'], { cwd: root })).rejects.toMatchObject({
        code: 1,
        stderr: expect.stringContaining('no "build" script'),
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('library-builds when "source" is explicit, even with Vite app signals', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-cli-source-'));
    try {
      await writeViteApp(root, {
        name: 'dual-package',
        type: 'module',
        source: 'src/index.ts',
        scripts: { build: 'vite build' },
        devDependencies: { vite: '^7.2.6' },
      });
      await run(process.execPath, [cli, 'build', '--no-minify'], { cwd: root });
      await expect(readFile(path.join(root, 'dist', 'dual-package.esm.js'), 'utf8')).resolves.toContain('lib');
      await expect(readFile(path.join(root, 'dist', 'index.d.ts'), 'utf8')).resolves.toContain('lib');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('does not recurse when the build script itself calls onekit build', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-cli-self-'));
    try {
      await writeViteApp(root, {
        name: 'self-package',
        type: 'module',
        scripts: { build: 'onekit build' },
        devDependencies: { vite: '^7.2.6' },
      });
      await run(process.execPath, [cli, 'build', '--no-minify'], { cwd: root });
      await expect(readFile(path.join(root, 'dist', 'self-package.esm.js'), 'utf8')).resolves.toContain('lib');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('emits type declarations and removes stale dist artifacts', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-cli-types-stale-'));
    try {
      await writePackage(root, {
        name: 'my-lib',
        version: '1.0.0',
        type: 'module',
        types: 'dist/stale.d.ts',
      });
      await mkdir(path.join(root, 'src'), { recursive: true });
      await writeFile(path.join(root, 'src', 'index.ts'), [
        "import { helper } from './util';",
        'export interface Opts { name: string }',
        'export function greet(o: Opts): string { return helper(o.name); }',
        '',
      ].join('\n'));
      await writeFile(path.join(root, 'src', 'util.ts'), 'export const helper = (n: string): string => `hi ${n}`;\n');
      // Stale artifacts from earlier builds: a renamed package, a minified
      // bundle from before --no-minify, an unknown file and a stale tree.
      await mkdir(path.join(root, 'dist', 'old-dir'), { recursive: true });
      await writeFile(path.join(root, 'dist', 'old-name.esm.js'), 'stale');
      await writeFile(path.join(root, 'dist', 'my-lib.min.js'), 'stale');
      await writeFile(path.join(root, 'dist', 'leftover.txt'), 'stale');
      await writeFile(path.join(root, 'dist', 'old-dir', 'x.js'), 'stale');
      await writeFile(path.join(root, 'dist', 'README.md'), 'stale');

      await run(process.execPath, [cli, 'build', '--no-minify'], { cwd: root });

      const distFiles = (await readdir(path.join(root, 'dist'))).sort();
      expect(distFiles).toEqual([
        'index.d.ts',
        'my-lib.cjs',
        'my-lib.cjs.map',
        'my-lib.esm.js',
        'my-lib.esm.js.map',
        'my-lib.js',
        'my-lib.js.map',
        'package.json',
        'util.d.ts',
      ]);
      const declarations = await readFile(path.join(root, 'dist', 'index.d.ts'), 'utf8');
      expect(declarations).toContain('interface Opts');
      expect(declarations).toContain('declare function greet');
      const outputPackage = JSON.parse(await readFile(path.join(root, 'dist', 'package.json'), 'utf8'));
      expect(outputPackage.types).toBe('index.d.ts');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('emits type declarations for a JavaScript entry from JSDoc', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-cli-js-types-'));
    try {
      await writePackage(root, { name: 'js-lib', version: '1.0.0', type: 'module' });
      await mkdir(path.join(root, 'src'), { recursive: true });
      await writeFile(path.join(root, 'src', 'index.js'), [
        '/** @param {string} name @returns {string} */',
        "export function greet(name) { return 'hi ' + name; }",
        '',
      ].join('\n'));
      await run(process.execPath, [cli, 'build', '--no-minify'], { cwd: root });
      await expect(readFile(path.join(root, 'dist', 'index.d.ts'), 'utf8'))
        .resolves.toContain('greet(name: string): string');
      const outputPackage = JSON.parse(await readFile(path.join(root, 'dist', 'package.json'), 'utf8'));
      expect(outputPackage.types).toBe('index.d.ts');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses to build into the project root or the source directory', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-cli-outdir-guard-'));
    try {
      await writePackage(root, { name: 'guard-lib', version: '1.0.0', type: 'module' });
      await mkdir(path.join(root, 'src'), { recursive: true });
      await writeFile(path.join(root, 'src', 'index.ts'), 'export const value = 1;\n');
      for (const outDir of ['.', 'src']) {
        await expect(run(process.execPath, [cli, 'build', '--out-dir', outDir], { cwd: root }))
          .rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('Refusing to build into') });
      }
      // Project files are untouched.
      await expect(readFile(path.join(root, 'src', 'index.ts'), 'utf8')).resolves.toContain('value');
      const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
      expect(packageJson.main).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('only cleans known generated files when the output directory is outside the project', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-cli-external-out-'));
    try {
      const project = path.join(root, 'project');
      const output = path.join(root, 'external-dist');
      await mkdir(path.join(project, 'src'), { recursive: true });
      await mkdir(output, { recursive: true });
      await writePackage(project, { name: 'external-lib', version: '1.0.0', type: 'module' });
      await writeFile(path.join(project, 'src', 'index.ts'), 'export const value = 1;\n');
      await writeFile(path.join(output, 'keep.txt'), 'user file');
      await writeFile(path.join(output, 'external-lib.min.js'), 'stale');

      await run(process.execPath, [cli, 'build', '--no-minify', '--out-dir', output], { cwd: project });

      await expect(readFile(path.join(output, 'keep.txt'), 'utf8')).resolves.toBe('user file');
      await expect(readFile(path.join(output, 'external-lib.min.js'), 'utf8')).rejects.toThrow();
      await expect(readFile(path.join(output, 'index.d.ts'), 'utf8')).resolves.toContain('value');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('repo build-library script starts from an empty dist so stale artifacts cannot ship', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-build-library-'));
    try {
      // Exercise the real script against a minimal fixture repo: stub
      // rollup config + package-entries step, real rollup via node_modules.
      await mkdir(path.join(root, 'scripts'), { recursive: true });
      await mkdir(path.join(root, 'src'), { recursive: true });
      await mkdir(path.join(root, 'dist', 'types'), { recursive: true });
      await copyFile(path.resolve('scripts/build-library.mjs'), path.join(root, 'scripts', 'build-library.mjs'));
      // Mirror the real repo's "type": "module": without it Node 18 treats
      // the ESM rollup.config.js as CommonJS and dies on `export`
      // (Node 20.19+/22 mask this via ESM syntax detection).
      await writeFile(path.join(root, 'package.json'), JSON.stringify({ type: 'module' }));
      await writeFile(path.join(root, 'src', 'index.js'), 'export const value = 1;\n');
      await writeFile(path.join(root, 'rollup.config.js'), [
        'export default {',
        "  input: 'src/index.js',",
        "  output: [{ file: 'dist/onekit.esm.js', format: 'es' }],",
        '};',
        '',
      ].join('\n'));
      await writeFile(
        path.join(root, 'scripts', 'build-package-entries.mjs'),
        "import { writeFileSync } from 'node:fs';\nwriteFileSync(new URL('../dist/entries-marker.txt', import.meta.url), 'ok');\n",
      );
      await symlink(path.resolve('node_modules'), path.join(root, 'node_modules'), 'junction');
      await writeFile(path.join(root, 'dist', 'stale-artifact.js'), 'stale');
      await writeFile(path.join(root, 'dist', 'types', 'removed-module.d.ts'), 'stale');
      await writeFile(path.join(root, 'dist', 'vite.mjs'), 'stale');

      await run(process.execPath, [path.join(root, 'scripts', 'build-library.mjs')], { cwd: root });

      expect((await readdir(path.join(root, 'dist'))).sort()).toEqual(['entries-marker.txt', 'onekit.esm.js']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
