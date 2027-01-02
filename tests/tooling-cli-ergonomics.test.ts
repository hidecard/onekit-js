import { execFile } from 'node:child_process';
import { cp, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

// These tests spawn real node/npm/tsc/vite subprocesses; the default 5s Jest
// timeout flakes on slow runners even though every command succeeds.
jest.setTimeout(180_000);

const cli = path.resolve('bin/onekit.js');

async function expectCliFailure(args: string[], cwd = process.cwd()) {
  try {
    await run(process.execPath, [cli, ...args], { cwd });
  } catch (error: any) {
    expect(error.code).toBe(1);
    return String(error.stderr ?? '');
  }
  throw new Error(`Expected onekit ${args.join(' ')} to fail`);
}

async function writePackage(directory: string, packageJson: Record<string, unknown>) {
  await writeFile(path.join(directory, 'package.json'), JSON.stringify(packageJson, null, 2));
}

// Link the repo's installed toolchain into a scaffolded/example project so
// tsc/vite resolve the same @zepalang/onekit-js build a user would install, without a
// network install in tests.
async function linkToolchain(appPath: string) {
  await mkdir(path.join(appPath, 'node_modules', '@types'), { recursive: true });
  await mkdir(path.join(appPath, 'node_modules', '@zepalang'), { recursive: true });
  await symlink(process.cwd(), path.join(appPath, 'node_modules', '@zepalang', 'onekit-js'), 'junction');
  await symlink(path.resolve('node_modules/vite'), path.join(appPath, 'node_modules', 'vite'), 'junction');
  await symlink(path.resolve('node_modules/typescript'), path.join(appPath, 'node_modules', 'typescript'), 'junction');
  await symlink(
    path.resolve('node_modules/@types/node'),
    path.join(appPath, 'node_modules', '@types', 'node'),
    'junction',
  );
}

describe('CLI diagnostics and strict option parsing', () => {
  it('suggests the intended command and options for typos', async () => {
    expect(await expectCliFailure(['creat', 'foo'])).toContain('Did you mean "create"?');
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-tooling-typo-'));
    try {
      expect(await expectCliFailure(['create', path.join(root, 'app'), '--templat', 'js']))
        .toContain('Did you mean "--template"?');
      expect(await expectCliFailure(['dev', '--cwdd', root])).toContain('Did you mean "--cwd"?');
      expect(await expectCliFailure(['build', '--outdir', 'out'])).toContain('Did you mean "--out-dir"?');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects unknown options and stray arguments instead of silently ignoring them', async () => {
    const cases: Array<[string[], string]> = [
      [['dev', '--port', '3000'], 'go after "--"'],
      [['test', '--bogus'], '[INVALID_OPTION] Unknown option: --bogus.'],
      [['preview', '--outdir', 'dist'], 'Did you mean "--out-dir"?'],
      [['build', 'extra-positional'], 'Unexpected argument: extra-positional.'],
      [['dev', '--cwd', 'a', '--cwd', 'b'], 'provided more than once'],
      [['create', 'app', '--ts', '--js'], 'Conflicting template options'],
      [['build', '--minify', '--no-minify'], 'Conflicting options'],
      [['help', 'wat'], '[UNKNOWN_COMMAND] Unknown command: wat.'],
      [['--version', 'extra'], 'Unexpected argument: extra.'],
      [['dev', '--help', 'extra'], '--help cannot be combined'],
    ];
    for (const [args, expected] of cases) {
      expect(await expectCliFailure(args)).toContain(expected);
    }
  });

  it('build --cwd builds that project and resolves --out-dir inside it', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-tooling-build-cwd-'));
    try {
      const project = path.join(root, 'project');
      await mkdir(path.join(project, 'src'), { recursive: true });
      await writePackage(project, { name: 'cwd-lib', version: '1.0.0', type: 'module' });
      await writeFile(path.join(project, 'src', 'index.ts'), 'export const value = 1;\n');

      await run(process.execPath, [cli, 'build', '--cwd', project, '--out-dir', 'custom-out', '--no-minify'], { cwd: root });

      await expect(readFile(path.join(project, 'custom-out', 'cwd-lib.esm.js'), 'utf8'))
        .resolves.toContain('value');
      // The relative output directory must not land in the caller's cwd.
      await expect(readdir(path.join(root, 'custom-out'))).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reports actionable project diagnostics instead of raw runtime errors', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-tooling-diag-'));
    try {
      await writeFile(path.join(root, 'package.json'), '{bad json');
      expect(await expectCliFailure(['build'], root)).toContain('[INVALID_PROJECT] Invalid JSON');

      await writePackage(root, { version: '1.0.0', type: 'module' });
      await mkdir(path.join(root, 'src'), { recursive: true });
      await writeFile(path.join(root, 'src', 'index.js'), 'export const value = 1;\n');
      expect(await expectCliFailure(['build', '--no-minify'], root)).toContain('has no "name"');

      await writeFile(path.join(root, 'package.json'), 'null');
      expect(await expectCliFailure(['test'], root)).toContain('expected a JSON object');

      await writePackage(root, { name: 'preview-fixture', scripts: { preview: 'vite preview' } });
      const previewStderr = await expectCliFailure(['preview'], root);
      expect(previewStderr).toContain('[INVALID_PROJECT] Preview output "dist" was not found');
      expect(previewStderr).toContain('onekit build');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('create scaffolding safety and editor ergonomics', () => {
  it('rejects non-portable application names without creating anything', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-tooling-names-'));
    try {
      for (const name of ['con', 'nul.txt', 'trailing.', 'a'.repeat(215)]) {
        const stderr = await expectCliFailure(['create', path.join(root, name)]);
        expect(stderr).toContain('Invalid application name');
      }
      // No target directories and no staging leftovers.
      expect(await readdir(root)).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('never overwrites an existing target and leaves no staging directory', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-tooling-existing-'));
    try {
      const existing = path.join(root, 'existing-app');
      await mkdir(existing, { recursive: true });
      await writeFile(path.join(existing, 'keep.txt'), 'user file');
      expect(await expectCliFailure(['create', existing])).toContain('already exists');
      await expect(readFile(path.join(existing, 'keep.txt'), 'utf8')).resolves.toBe('user file');

      const created = path.join(root, 'created-app');
      await run(process.execPath, [cli, 'create', created]);
      const entries = await readdir(root);
      expect(entries.sort()).toEqual(['created-app', 'existing-app']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('fails with a hint when the parent path is not a directory', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-tooling-parent-'));
    try {
      const fileParent = path.join(root, 'afile');
      await writeFile(fileParent, 'not a directory');
      const stderr = await expectCliFailure(['create', path.join(fileParent, 'app')]);
      expect(stderr).toContain('[INVALID_PROJECT]');
      expect(stderr).toContain('writable directory');
      expect((await readdir(root)).sort()).toEqual(['afile']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('scaffolds a JavaScript app with JS config, jsconfig, and a real smoke test', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-tooling-js-'));
    try {
      const appPath = path.join(root, 'js-app');
      await run(process.execPath, [cli, 'create', appPath, '--javascript']);

      const viteConfig = await readFile(path.join(appPath, 'vite.config.js'), 'utf8');
      expect(viteConfig).toContain('oneKitVitePlugin()');
      expect(viteConfig).not.toContain('as any');
      await expect(readFile(path.join(appPath, 'vite.config.ts'), 'utf8')).rejects.toThrow();

      const jsconfig = JSON.parse(await readFile(path.join(appPath, 'jsconfig.json'), 'utf8'));
      expect(jsconfig.compilerOptions.lib).toContain('DOM');
      expect(jsconfig.include).toContain('vite.config.js');
      await expect(readFile(path.join(appPath, 'src', 'okjs.d.ts'), 'utf8'))
        .resolves.toContain("declare module '*.okjs'");
      await expect(readFile(path.join(appPath, '.editorconfig'), 'utf8')).resolves.toContain('indent_size = 2');
      const settings = JSON.parse(await readFile(path.join(appPath, '.vscode', 'settings.json'), 'utf8'));
      expect(settings['editor.tabSize']).toBe(2);

      const smoke = await readFile(path.join(appPath, 'tests', 'smoke.test.js'), 'utf8');
      expect(smoke).toContain('readFile');
      expect(smoke).not.toMatch(/assert\.equal\("js", "js"\)/);
      // The generated test workflow passes on the generated project.
      await run(process.execPath, ['--test'], { cwd: appPath });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('scaffolds a TypeScript app that type-checks including its Vite config', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-tooling-ts-'));
    try {
      const appPath = path.join(root, 'ts-app');
      await run(process.execPath, [cli, 'create', appPath, '--full-stack']);

      const packageJson = JSON.parse(await readFile(path.join(appPath, 'package.json'), 'utf8'));
      expect(packageJson.engines.node).toBe('^20.19.0 || >=22.12.0');
      expect(packageJson.scripts.build).toBe('tsc --noEmit && vite build');
      expect(packageJson.scripts['type-check']).toBe('tsc --noEmit');
      expect(packageJson.devDependencies['@types/node']).toBe('^20.19.0 || >=22.12.0');

      const tsconfig = JSON.parse(await readFile(path.join(appPath, 'tsconfig.json'), 'utf8'));
      expect(tsconfig.compilerOptions.lib).toContain('DOM');
      expect(tsconfig.include).toEqual(expect.arrayContaining(['src', 'vite.config.ts', 'server.mjs']));

      const settings = JSON.parse(await readFile(path.join(appPath, '.vscode', 'settings.json'), 'utf8'));
      expect(settings['typescript.tsdk']).toBe('node_modules/typescript/lib');

      await linkToolchain(appPath);
      await run(process.execPath, [path.resolve('node_modules/typescript/bin/tsc'), '--noEmit'], { cwd: appPath });
      await run(process.execPath, ['--test'], { cwd: appPath });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('production examples', () => {
  it('examples import the package name and type-check against its declarations', async () => {
    for (const file of ['examples/counter/main.ts', 'examples/todo/main.ts', 'examples/ssr-hydration/main.mjs']) {
      const source = await readFile(path.resolve(file), 'utf8');
      expect(source).not.toContain('dist/onekit.esm.js');
      expect(source).toContain("from '@zepalang/onekit-js'");
    }
    await run(process.execPath, [
      path.resolve('node_modules/typescript/bin/tsc'),
      '--noEmit',
      '-p',
      path.resolve('examples/tsconfig.json'),
    ]);
    const { stdout } = await run(process.execPath, [path.resolve('examples/ssr-hydration/main.mjs')]);
    expect(stdout).toContain('Rendered on the server');
  });

  it('okjs-counter example has current toolchain, scripts, and no allowedHosts bypass', async () => {
    const packageJson = JSON.parse(await readFile(path.resolve('examples/okjs-counter/package.json'), 'utf8'));
    expect(packageJson.engines.node).toBe('^20.19.0 || >=22.12.0');
    expect(packageJson.scripts.build).toBe('tsc --noEmit && vite build');
    expect(packageJson.scripts['type-check']).toBe('tsc --noEmit');
    expect(packageJson.scripts.test).toBe('node --test');
    expect(packageJson.devDependencies.vite).toBe('^7.2.6');
    expect(packageJson.devDependencies.typescript).toBe('^5.9.3');

    const viteConfig = await readFile(path.resolve('examples/okjs-counter/vite.config.ts'), 'utf8');
    expect(viteConfig).not.toContain('allowedHosts');

    const root = await mkdtemp(path.join(os.tmpdir(), 'onekit-tooling-okjs-'));
    try {
      const appPath = path.join(root, 'okjs-counter');
      await cp(path.resolve('examples/okjs-counter'), appPath, {
        recursive: true,
        filter: (source) => !source.includes(`${path.sep}node_modules`) && !source.includes(`${path.sep}dist`),
      });
      await linkToolchain(appPath);
      await run(process.execPath, [path.resolve('node_modules/typescript/bin/tsc'), '--noEmit'], { cwd: appPath });
      await run(process.execPath, ['--test'], { cwd: appPath });
      await run(process.execPath, [path.resolve('node_modules/vite/bin/vite.js'), 'build'], { cwd: appPath });
      await expect(readFile(path.join(appPath, 'dist', 'index.html'), 'utf8')).resolves.toContain('id="app"');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
