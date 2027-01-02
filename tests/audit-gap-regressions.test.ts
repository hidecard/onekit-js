import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { QueryClient } from '../src/modules/query';

const repoRoot = path.resolve(__dirname, '..');

function spawnSpecs(): Record<string, { command: string; args: string[]; shell: boolean }> {
  const script = `
    import { npmSpawnSpec } from ${JSON.stringify(pathToFileURL(path.join(repoRoot, 'lib/cli/spawn-npm.js')).href)};
    const out = {
      win32: npmSpawnSpec(['run', 'build'], { platform: 'win32', execPath: 'C:\\\\Program Files\\\\nodejs\\\\node.exe', env: {}, exists: p => p.endsWith('npm-cli.js') }),
      win32Fallback: npmSpawnSpec(['run', 'my script'], { platform: 'win32', execPath: 'C:\\\\node\\\\node.exe', env: {}, exists: () => false }),
      unix: npmSpawnSpec(['run', 'dev'], { platform: 'linux', execPath: '/usr/bin/node', env: {}, exists: () => false }),
    };
    console.log(JSON.stringify(out));
  `;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' }));
}

describe('Windows npm spawn choice (CVE-2024-27980 EINVAL)', () => {
  it('runs npm-cli.js through node on win32 instead of npm.cmd shell:false', () => {
    const { win32 } = spawnSpecs();
    expect(win32.shell).toBe(false);
    expect(win32.command).toBe('C:\\Program Files\\nodejs\\node.exe');
    expect(win32.args[0]).toContain('npm-cli.js');
    expect(win32.args.slice(1)).toEqual(['run', 'build']);
  });

  it('falls back to a quoted shell command on win32 without npm-cli.js', () => {
    const { win32Fallback } = spawnSpecs();
    expect(win32Fallback.shell).toBe(true);
    expect(win32Fallback.command).toBe('npm.cmd "run" "my script"');
  });

  it('keeps plain npm shell:false on unix without npm-cli.js', () => {
    expect(spawnSpecs().unix).toEqual({ command: 'npm', args: ['run', 'dev'], shell: false });
  });
});

describe('query key type collision', () => {
  it('keeps string \'["a"]\' and array [\'a\'] as separate records', () => {
    const client = new QueryClient({ revalidateOnWindowFocus: false, revalidateOnReconnect: false });
    client.setData(['a'], 'array');
    client.setData('["a"]', 'string');
    expect(client.getData(['a'])).toBe('array');
    expect(client.getData('["a"]')).toBe('string');
    const restored = new QueryClient({ revalidateOnWindowFocus: false, revalidateOnReconnect: false });
    restored.hydrate(client.dehydrate());
    expect(restored.getData(['a'])).toBe('array');
    expect(restored.getData('["a"]')).toBe('string');
    // Legacy snapshots (bare keys) still migrate.
    const legacy = new QueryClient({ revalidateOnWindowFocus: false, revalidateOnReconnect: false });
    legacy.hydrate({ queries: [
      { key: '["b"]', state: { status: 'success', data: 2, updatedAt: 1 } },
      { key: 'plain', state: { status: 'success', data: 3, updatedAt: 1 } },
    ] } as never);
    expect(legacy.getData(['b'])).toBe(2);
    expect(legacy.getData('plain')).toBe(3);
  });
});

describe('starter polish', () => {
  it('writes .gitignore, Vite 7 engines floor, and no allowedHosts bypass', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'onekit-starter-'));
    try {
      execFileSync(process.execPath, [path.join(repoRoot, 'bin/onekit.js'), 'create', 'demo-app'], { cwd: dir, encoding: 'utf8' });
      const appPath = path.join(dir, 'demo-app');
      expect(readFileSync(path.join(appPath, '.gitignore'), 'utf8')).toContain('node_modules');
      const pkg = JSON.parse(readFileSync(path.join(appPath, 'package.json'), 'utf8'));
      expect(pkg.engines.node).toContain('20.19');
      expect(readFileSync(path.join(appPath, 'vite.config.ts'), 'utf8')).not.toContain('allowedHosts');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects npm-invalid package names and reports --version', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'onekit-starter-'));
    try {
      for (const name of ['.hidden-app', '_under-app']) {
        expect(() => execFileSync(process.execPath, [path.join(repoRoot, 'bin/onekit.js'), 'create', name], { cwd: dir, encoding: 'utf8', stdio: 'pipe' })).toThrow();
      }
      const version = execFileSync(process.execPath, [path.join(repoRoot, 'bin/onekit.js'), '--version'], { encoding: 'utf8' }).trim();
      expect(version).toMatch(/^\d+\.\d+\.\d+/);
      const help = execFileSync(process.execPath, [path.join(repoRoot, 'bin/onekit.js'), 'help', 'build'], { encoding: 'utf8' });
      expect(help).toContain('onekit build');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
