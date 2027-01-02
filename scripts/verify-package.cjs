#!/usr/bin/env node
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// Mirror of lib/cli/spawn-npm.js (canonical): spawning npm.cmd with
// shell:false throws EINVAL on Windows Node >= 20.12, so run npm's CLI
// entry with the current Node binary instead. This script is CJS and
// cannot reliably require() the ESM helper, hence the small mirror.
function execNpm(args, options) {
  const dir = path.dirname(process.execPath);
  const candidates = [
    process.env.npm_execpath,
    path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  const npmCli = candidates.find(c => c && c.endsWith('npm-cli.js') && fs.existsSync(c));
  if (npmCli) return execFileSync(process.execPath, [npmCli, ...args], options);
  if (process.platform === 'win32') {
    const quote = v => `"${String(v).replace(/"/g, '\\"')}"`;
    return execFileSync(['npm.cmd', ...args.map(quote)].join(' '), [], { ...options, shell: true });
  }
  return execFileSync('npm', args, options);
}

const repo = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'onekit-package-'));
// Build generated library and Vite subpath artifacts before packing. This keeps
// clean CI checkouts equivalent to local release builds.
execNpm(['run', 'build'], { cwd: repo, stdio: 'inherit' });
const tarball = execNpm(['pack', '--silent'], { cwd: repo, encoding: 'utf8' }).trim().split(/\r?\n/).pop();
const tarballPath = path.join(repo, tarball);

try {
  execNpm(['init', '-y'], { cwd: temp, stdio: 'ignore' });
  execNpm(['install', '--ignore-scripts', tarballPath], { cwd: temp, stdio: 'inherit' });

  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import * as OneKit from 'getonekit';
    import * as SSR from 'getonekit/ssr';
    import * as Head from 'getonekit/head';
    import * as JSXRuntime from 'getonekit/jsx-runtime';
    import * as Query from 'getonekit/query';
    import * as Forms from 'getonekit/forms';
    import * as Testing from 'getonekit/testing';
    import * as Router from 'getonekit/router';
    import * as API from 'getonekit/api';
    import * as Storage from 'getonekit/storage';
    import * as A11y from 'getonekit/a11y';
    import * as Ergonomics from 'getonekit/ergonomics';
    import * as WebComponents from 'getonekit/web-components';
    import * as Vite from 'getonekit/vite';
    if (typeof OneKit.reactive !== 'function') throw new Error('root reactive export missing');
    if (typeof SSR.renderToString !== 'function') throw new Error('SSR export missing');
    if (typeof Head.createHeadManager !== 'function' || typeof Head.renderHead !== 'function') throw new Error('Head subpath export missing');
    if (typeof JSXRuntime.jsx !== 'function' || typeof JSXRuntime.jsxs !== 'function') throw new Error('JSX runtime export missing');
    if (typeof Query.QueryClient !== 'function') throw new Error('Query subpath export missing');
    if (typeof Forms.createForm !== 'function') throw new Error('Forms subpath export missing');
    if (typeof Testing.renderTest !== 'function') throw new Error('Testing subpath export missing');
    if (typeof Router.createRouter !== 'function') throw new Error('Router subpath export missing');
    if (typeof API.request !== 'function') throw new Error('API subpath export missing');
    if (typeof Storage.createStorage !== 'function') throw new Error('Storage subpath export missing');
    if (typeof A11y.announce !== 'function') throw new Error('A11y subpath export missing');
    if (typeof Ergonomics.state !== 'function') throw new Error('Ergonomics subpath export missing');
    if (typeof WebComponents.registerWebComponent !== 'function') throw new Error('Web-components subpath export missing');
    if (typeof Vite.oneKitVitePlugin !== 'function') throw new Error('Vite plugin export missing');
    if (typeof Vite.preserveHMRState !== 'function') throw new Error('HMR state helper missing');
  `], { cwd: temp, stdio: 'inherit' });

  execFileSync(process.execPath, ['-e', `
    const OneKit = require('getonekit');
    const CJSApi = require('getonekit/api');
    const CJSHead = require('getonekit/head');
    const CJSJSXRuntime = require('getonekit/jsx-runtime');
    const CJSQuery = require('getonekit/query');
    const CJSForms = require('getonekit/forms');
    const CJSTesting = require('getonekit/testing');
    const CJSRouter = require('getonekit/router');
    const CJSStorage = require('getonekit/storage');
    const CJSErgonomics = require('getonekit/ergonomics');
    if (typeof OneKit.reactive !== 'function') throw new Error('CJS reactive export missing');
    if (typeof CJSHead.createHeadManager !== 'function' || typeof CJSHead.renderHead !== 'function') throw new Error('CJS head subpath export missing');
    if (typeof CJSJSXRuntime.jsx !== 'function' || typeof CJSJSXRuntime.jsxs !== 'function') throw new Error('CJS JSX runtime export missing');
    if (typeof CJSQuery.QueryClient !== 'function') throw new Error('CJS query subpath export missing');
    if (typeof CJSForms.createForm !== 'function') throw new Error('CJS forms subpath export missing');
    if (typeof CJSTesting.renderTest !== 'function') throw new Error('CJS testing subpath export missing');
    if (typeof CJSRouter.createRouter !== 'function') throw new Error('CJS router subpath export missing');
    if (typeof CJSApi.request !== 'function') throw new Error('CJS API subpath export missing');
    if (typeof CJSStorage.createStorage !== 'function') throw new Error('CJS storage subpath export missing');
    if (typeof CJSErgonomics.state !== 'function') throw new Error('CJS ergonomics subpath export missing');
  `], { cwd: temp, stdio: 'inherit' });

  execFileSync(process.execPath, [path.join(temp, 'node_modules', 'getonekit', 'bin', 'onekit.js'), '--help'], {
    cwd: temp,
    stdio: 'inherit'
  });

  console.log(`Package verification passed in ${temp}`);
} finally {
  fs.rmSync(tarballPath, { force: true });
  fs.rmSync(temp, { recursive: true, force: true });
}
