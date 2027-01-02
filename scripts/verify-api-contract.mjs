#!/usr/bin/env node
// Prove the runtime surface of every package subpath exactly matches its
// declarations (ESM and CJS), that historically-colliding names resolve to
// the right implementation, and that NodeNext + bundler TypeScript
// consumers can resolve the types.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
const requireFromRepo = createRequire(import.meta.url);

function declaredRuntimeNames(file, seen = new Set()) {
  const resolved = path.resolve(file);
  if (seen.has(resolved)) return new Set();
  seen.add(resolved);
  const source = fs.readFileSync(resolved, 'utf8');
  const names = new Set();
  for (const match of source.matchAll(
    /export\s+(?:declare\s+)?(?:async\s+)?(?:function|const|let|var|class|enum)\s+([A-Za-z_$][\w$]*)/g,
  )) {
    names.add(match[1]);
  }
  for (const match of source.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const rawPart of match[1].split(',')) {
      const part = rawPart.trim();
      if (!part || part.startsWith('type ')) continue;
      const segments = part.split(/\s+as\s+/);
      names.add((segments[1] ?? segments[0]).trim());
    }
  }
  for (const match of source.matchAll(/export\s*\*\s*from\s*['"]([^'"]+)['"]/g)) {
    const target = path.resolve(path.dirname(resolved), match[1].replace(/\.js$/, '.d.ts'));
    if (fs.existsSync(target)) {
      for (const name of declaredRuntimeNames(target, seen)) names.add(name);
    }
  }
  if (/export\s+default\b/.test(source)) names.add('default');
  return names;
}

function targetFor(entry, condition) {
  const target = entry.target;
  if (typeof target === 'string') return condition === 'types' ? null : target;
  if (condition === 'types') return target.types ?? target.import?.types ?? null;
  const branch = target[condition];
  if (typeof branch === 'string') return branch;
  return branch?.default ?? null;
}

const entries = Object.entries(pkg.exports ?? {})
  .filter(([name]) => name !== './package.json' && name !== './cli/create')
  .map(([name, target]) => ({ name, target }));

if (!entries.length) throw new Error('No runtime package exports were found');

const problems = [];
const report = [];
for (const entry of entries) {
  const specifier = entry.name === '.' ? pkg.name : `${pkg.name}/${entry.name.slice(2)}`;
  for (const condition of ['import', 'require']) {
    const target = targetFor(entry, condition);
    if (!target || !fs.existsSync(path.resolve(repo, target))) {
      problems.push(`${specifier} (${condition}): target missing: ${target}`);
    }
  }
  const typesRel = targetFor(entry, 'types');
  if (!typesRel || !fs.existsSync(path.resolve(repo, typesRel))) {
    problems.push(`${specifier}: types target missing: ${typesRel}`);
    continue;
  }
  const declared = declaredRuntimeNames(path.resolve(repo, typesRel));

  const imported = await import(specifier);
  const required = requireFromRepo(specifier);
  for (const [label, namespace] of [['ESM', imported], ['CJS', required]]) {
    const runtime = new Set(Object.keys(namespace));
    const missing = [...declared].filter((name) => !runtime.has(name));
    const extra = [...runtime].filter((name) => !declared.has(name));
    if (missing.length) problems.push(`${specifier} ${label}: declared but missing at runtime: ${missing.join(', ')}`);
    if (extra.length) problems.push(`${specifier} ${label}: runtime but not declared: ${extra.join(', ')}`);
  }
  report.push({ subpath: entry.name, exports: declared.size, esm: true, cjs: true });
}

// Historically-colliding names must be the right implementation.
const root = await import(pkg.name);
const api = await import(`${pkg.name}/api`);
if (api.patch !== root.apiPatch) problems.push('@zepalang/onekit-js/api patch is not the HTTP patch (root apiPatch)');
if (api.patch === root.patch) problems.push('@zepalang/onekit-js/api patch is still the VDOM patch');
const jsxRuntime = await import(`${pkg.name}/jsx-runtime`);
if (jsxRuntime.jsx !== root.jsxRuntime) problems.push('@zepalang/onekit-js/jsx-runtime jsx is not the automatic-runtime jsx');
if (jsxRuntime.jsxDEV !== root.jsxRuntimeDEV) problems.push('@zepalang/onekit-js/jsx-runtime jsxDEV mismatch');
if (jsxRuntime.default !== jsxRuntime.jsx) problems.push('@zepalang/onekit-js/jsx-runtime default export missing/wrong');
const keyed = jsxRuntime.jsx('div', { children: 'x' }, 'k1');
if (keyed.props?.key !== 'k1' || keyed.children?.includes('k1')) {
  problems.push(`@zepalang/onekit-js/jsx-runtime jsx mishandles key/children: ${JSON.stringify(keyed)}`);
}

// NodeNext + bundler TypeScript consumers.
const consumerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onekit-consumer-'));
try {
  fs.mkdirSync(path.join(consumerDir, 'node_modules', path.dirname(pkg.name)), { recursive: true });
  fs.symlinkSync(repo, path.join(consumerDir, 'node_modules', pkg.name), 'junction');
  const sample = [
    `import { createElement, patch as vdomPatch } from '@zepalang/onekit-js';`,
    `import { patch as httpPatch, get } from '@zepalang/onekit-js/api';`,
    `import jsxDefault, { jsx, Fragment } from '@zepalang/onekit-js/jsx-runtime';`,
    `import { reactive } from '@zepalang/onekit-js/reactive';`,
    `const check: [typeof createElement, typeof vdomPatch, typeof httpPatch, typeof get,`,
    `  typeof jsxDefault, typeof jsx, typeof Fragment, typeof reactive] = null as never;`,
    `export default check;`,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(consumerDir, 'check.mts'), sample);
  fs.writeFileSync(path.join(consumerDir, 'check.cts'), sample);
  const tsc = path.join(repo, 'node_modules', 'typescript', 'bin', 'tsc');
  const base = ['--noEmit', '--strict', '--skipLibCheck', '--target', 'ES2022'];
  execFileSync(process.execPath, [tsc, ...base, '--module', 'NodeNext', '--moduleResolution', 'NodeNext', 'check.mts', 'check.cts'], { cwd: consumerDir, stdio: 'pipe' });
  execFileSync(process.execPath, [tsc, ...base, '--module', 'ESNext', '--moduleResolution', 'bundler', 'check.mts'], { cwd: consumerDir, stdio: 'pipe' });
} catch (error) {
  const output = [error.stdout, error.stderr].filter(Boolean).map(String).join('\n');
  problems.push(`TypeScript consumer check failed:\n${output || error.message}`);
} finally {
  fs.rmSync(consumerDir, { recursive: true, force: true });
}

if (problems.length) {
  console.error(`API contract failed (${problems.length} problem(s)):`);
  for (const problem of problems) console.error(`- ${problem}`);
  process.exit(1);
}

if (process.env.ONEKIT_API_CONTRACT_REPORT) {
  const reportPath = path.resolve(process.env.ONEKIT_API_CONTRACT_REPORT);
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, `${JSON.stringify({ package: pkg.name, version: pkg.version, checkedAt: new Date().toISOString(), entries: report }, null, 2)}\n`);
}

console.log(
  `API contract passed: ${pkg.name}@${pkg.version}; ${report.length} subpaths runtime==types (ESM+CJS), ` +
    'api/jsx-runtime identity, NodeNext+bundler consumers verified.',
);
