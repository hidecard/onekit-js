import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

// Spawning npm.cmd with shell:false throws EINVAL on Windows Node >= 20.12
// (CVE-2024-27980 hardening rejects .bat/.cmd without a shell). The robust
// route is to run npm's own CLI entry with the current Node binary, which
// needs no shell on any platform and passes arguments verbatim.
export function npmCliCandidates(execPath = process.execPath) {
  const dir = path.dirname(execPath);
  return [
    // Windows: node.exe sits next to node_modules/npm
    path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    // Unix: bin/node, lib/node_modules/npm
    path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
}

export function npmSpawnSpec(args, {
  platform = process.platform,
  execPath = process.execPath,
  env = process.env,
  exists = existsSync,
} = {}) {
  const fromEnv = env.npm_execpath;
  const npmCli = (fromEnv && fromEnv.endsWith('npm-cli.js') && exists(fromEnv))
    ? fromEnv
    : npmCliCandidates(execPath).find(candidate => exists(candidate));
  if (npmCli) {
    return { command: execPath, args: [npmCli, ...args], shell: false };
  }
  if (platform === 'win32') {
    // Last resort: npm.cmd requires a shell on current Windows Node.
    // Quote each argument for cmd.exe so spaces/quotes survive.
    const quote = value => `"${String(value).replace(/"/g, '\\"')}"`;
    return { command: ['npm.cmd', ...args.map(quote)].join(' '), args: [], shell: true };
  }
  return { command: 'npm', args, shell: false };
}

export function spawnNpm(args, options = {}) {
  const spec = npmSpawnSpec(args);
  return spawn(spec.command, spec.args, { ...options, shell: spec.shell, windowsHide: false });
}
