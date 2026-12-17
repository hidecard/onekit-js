import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { spawnNpm } from './spawn-npm.js';
import { childProcessError, projectError } from './errors.js';

const exists = async (target) => {
  try { await access(target); return true; } catch { return false; }
};

async function readProject(cwd) {
  const packagePath = path.join(cwd, 'package.json');
  if (!await exists(packagePath)) {
    throw projectError(`package.json not found in ${cwd}.`, 'Run this command from a project directory or pass --cwd <dir>.');
  }
  let pkg;
  try {
    pkg = JSON.parse(await readFile(packagePath, 'utf8'));
  } catch {
    throw projectError(`Invalid JSON in ${packagePath}.`, 'Fix package.json syntax and run the command again.');
  }
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
    throw projectError(`Invalid package.json in ${cwd}: expected a JSON object.`, 'Fix package.json and run the command again.');
  }
  return pkg;
}

export async function runProjectScript(script, args = [], options = {}) {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const pkg = await readProject(cwd);
  if (typeof pkg.scripts?.[script] !== 'string' || !pkg.scripts[script].trim()) {
    throw projectError(`Project script "${script}" is not defined in package.json.`, `Add a "${script}" script to package.json or run a command supported by this project.`, script);
  }

  const child = spawnNpm(['run', script, ...(args.length ? ['--', ...args] : [])], {
    cwd,
    stdio: 'inherit',
  });

  const forwardSigint = () => { if (!child.killed) child.kill('SIGINT'); };
  const forwardSigterm = () => { if (!child.killed) child.kill('SIGTERM'); };
  process.once('SIGINT', forwardSigint);
  process.once('SIGTERM', forwardSigterm);

  return await new Promise((resolve, reject) => {
          child.once('error', () => reject(childProcessError(`Unable to start npm for "${script}".`, 'Verify that npm is installed and available on PATH.', script)));
      child.once('exit', (code, signal) => {

      process.removeListener('SIGINT', forwardSigint);
      process.removeListener('SIGTERM', forwardSigterm);
      if (signal) resolve(1);
      else resolve(code ?? 1);
    });
  });
}

export async function runDev(args = [], options = {}) {
  return runProjectScript('dev', args, options);
}

export async function runPreview(args = [], options = {}) {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const requestedOutput = options.output ?? 'dist';
  const outputDir = path.isAbsolute(requestedOutput) ? requestedOutput : path.join(cwd, requestedOutput);
  if (!await exists(outputDir)) {
    throw projectError(
      `Preview output "${path.relative(cwd, outputDir) || 'dist'}" was not found in ${cwd}.`,
      'Run "onekit build" first, or pass --out-dir <dir> if the build output lives elsewhere.',
      'preview',
    );
  }
  return runProjectScript('preview', args, { ...options, cwd });
}

export async function runTest(args = [], options = {}) {
  return runProjectScript('test', args, options);
}
