import { access, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CliError } from './errors.js';

const DEVELOPER_CREDIT = 'Developed By Arkar Yan ( H!D3_C4rD )';

const exists = async (target) => {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
};

// Windows reserves these device names (with or without an extension), so a
// starter created as "con" or "nul.txt" on Linux cannot be checked out or
// installed on Windows. Reject them everywhere for a portable scaffold.
const WINDOWS_RESERVED = new Set([
  'con', 'prn', 'aux', 'nul',
  ...Array.from({ length: 9 }, (_, index) => `com${index + 1}`),
  ...Array.from({ length: 9 }, (_, index) => `lpt${index + 1}`),
]);

const packageNameFromPath = (appPath) => {
  const name = path.basename(appPath);
  const normalized = name.toLowerCase();
  const stem = normalized.split('.')[0];
  // npm package-name rules: no leading dot/underscore, no reserved names,
  // at most 214 characters. A trailing dot is stripped by Windows, which
  // would silently rename the directory, so reject that too.
  if (
    !/^[a-z0-9][a-z0-9._-]*$/.test(normalized)
    || normalized.endsWith('.')
    || normalized.length > 214
    || ['node_modules', 'favicon.ico'].includes(normalized)
    || WINDOWS_RESERVED.has(stem)
  ) {
    throw new CliError(
      `Invalid application name "${name}".`,
      {
        code: 'INVALID_PROJECT',
        hint: 'Use a name starting with a letter or number, containing only letters, numbers, dots, hyphens, and underscores (max 214 characters, no trailing dot, not a reserved name such as "con" or "nul").',
        command: 'create',
      },
    );
  }
  return normalized;
};

const tsMain = () => `import { create, destroy, mount, register } from '@zepalang/onekit-js';
import App from './App.okjs';
import './style.css';

register('App', App);
const app = document.querySelector('#app');
if (!app) throw new Error('OneKit app mount point #app was not found');
app.replaceChildren();
const instance = create('App');
if (!instance) throw new Error('App component could not be created');
mount(instance, app);

if (import.meta.hot) {
  import.meta.hot.dispose(() => destroy(instance));
}
`;

const jsMain = tsMain;

const fullStackServer = ({ packageName }) => `import { createServer } from 'node:http';
import { createApi, createNodeHandler } from '@zepalang/onekit-js';

const app = createApi();
app.get('/api/health', ({ ok }) => ok({ ok: true, service: ${JSON.stringify(packageName)} }));

const port = Number(process.env.PORT || 3001);
const server = createServer(createNodeHandler(app));
await app.start();
server.listen(port, () => console.log(\`OneKit API listening on http://localhost:\${port}\`));

const shutdown = async () => {
  server.close();
  await app.stop();
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
`;

const fullStackEnv = `PORT=3001\n`;

const style = `:root { font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #e9edff; background: #090d1c; font-synthesis: none; text-rendering: optimizeLegibility; }
* { box-sizing: border-box; }
body { min-width: 320px; min-height: 100vh; margin: 0; background: radial-gradient(circle at 15% 0%, #263b83 0, transparent 34rem), #090d1c; }
button, input { font: inherit; }
button:focus-visible, input:focus-visible { outline: 3px solid #9ca8ff; outline-offset: 3px; }
#app { min-height: 100vh; }
`;

const appTemplate = ({ packageName, isTypeScript }) => `<script lang="${isTypeScript ? 'ts' : 'js'}">
export default {
  name: 'App',
  data: () => ({ count: 0, step: 1 }),
  methods: {
    increment() { this.state.count += Number(this.state.step) || 1; this.update(); },
    decrement() { this.state.count -= Number(this.state.step) || 1; this.update(); },
    reset() { this.state.count = 0; this.update(); },
  },
};
</script>
<template>
  <main class="shell">
    <nav class="topbar" aria-label="Main navigation"><a class="brand" href="/" aria-label="${packageName} home"><span class="brand-mark">O</span><span>OneKit<span class="brand-accent">.js</span></span></a><span class="version-pill">V3 starter</span></nav>
    <section class="hero" aria-labelledby="welcome-title"><div class="hero-copy"><p class="eyebrow"><span class="status-dot"></span> Ready to build</p><h1 id="welcome-title">Ship your next idea <span>faster.</span></h1><p class="lede">A production-minded starter for ${packageName}, with fast feedback, fine-grained reactivity, and a clean path from first component to deploy.</p><div class="hero-actions"><a class="primary-link" href="https://github.com/hidecard/onekit-js" target="_blank" rel="noreferrer">Explore OneKit <span aria-hidden="true">↗</span></a><a class="text-link" href="https://github.com/hidecard/onekit-js#readme" target="_blank" rel="noreferrer">Read the docs</a></div></div><div class="orb" aria-hidden="true"><span>OK</span></div></section>
    <section class="workspace" aria-labelledby="demo-title"><div class="section-heading"><div><p class="eyebrow">Live playground</p><h2 id="demo-title">Your first reactive component</h2></div><span class="live-badge"><span class="status-dot"></span> Live</span></div><div class="playground"><div class="counter-panel"><p class="panel-label">Current value</p><output class="count" aria-live="polite">{{count}}</output><div class="controls" role="group" aria-label="Counter controls"><button class="icon-button" ok-on.click="decrement()" type="button" aria-label="Decrease value">−</button><button class="reset-button" ok-on.click="reset()" type="button">Reset</button><button class="icon-button" ok-on.click="increment()" type="button" aria-label="Increase value">+</button></div></div><div class="settings-panel"><p class="panel-label">Adjust increment</p><label class="step-label" for="step">Step size</label><div class="input-wrap"><input id="step" ok-model="step" type="number" min="1" max="10" inputmode="numeric" aria-describedby="step-help"><span>units</span></div><p id="step-help" class="helper">Every click updates only the affected text node.</p></div></div></section>
    <section class="quickstart" aria-labelledby="quickstart-title"><div><p class="eyebrow">Three steps to ship</p><h2 id="quickstart-title">A familiar Vite workflow, with OneKit primitives.</h2><p class="quickstart-copy">Edit <code>src/App.okjs</code>, keep the instant feedback loop, and build when you are ready.</p></div><div class="command-stack"><code><span>$</span> npm install</code><code><span>$</span> npm run dev</code><code><span>$</span> npm run build</code></div></section>
    <section class="feature-grid" aria-label="OneKit highlights"><article class="feature-card"><span class="feature-icon">✦</span><h3>Fine-grained updates</h3><p>Reactive state updates the smallest affected view.</p></article><article class="feature-card"><span class="feature-icon">⌁</span><h3>Fast iteration</h3><p>Vite HMR keeps the feedback loop short while you build.</p></article><article class="feature-card"><span class="feature-icon">◈</span><h3>Ready to grow</h3><p>Routing, SSR, boundaries, and TypeScript paths are available when needed.</p></article></section>
    <footer><span>Built with OneKit JS</span><span>·</span><span>${packageName}</span><span>·</span><span class="developer-credit">${DEVELOPER_CREDIT}</span></footer>
  </main>
</template>
<style scoped>
.shell { width: min(1120px, calc(100% - 3rem)); margin: 0 auto; padding: 1.5rem 0 2rem; } .topbar, .hero, .section-heading, footer { display: flex; align-items: center; justify-content: space-between; } .brand { display: inline-flex; align-items: center; gap: .65rem; color: #f4f6ff; font-size: 1.05rem; font-weight: 800; letter-spacing: -.03em; text-decoration: none; } .brand-mark { display: grid; width: 2rem; height: 2rem; place-items: center; color: #0b1021; background: linear-gradient(135deg, #b5baff, #7b8cff); border-radius: .7rem; } .brand-accent, .hero h1 span { color: #9ca8ff; } .version-pill, .live-badge { padding: .38rem .7rem; color: #aab4d5; font-size: .72rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; background: rgb(137 151 255 / 10%); border: 1px solid rgb(157 169 255 / 20%); border-radius: 999px; } .hero { position: relative; min-height: 22rem; padding: 4.8rem 0 4.2rem; overflow: hidden; } .hero-copy { position: relative; z-index: 1; max-width: 39rem; } .eyebrow { display: flex; gap: .5rem; align-items: center; margin: 0 0 1rem; color: #9ca8ff; font-size: .72rem; font-weight: 800; letter-spacing: .15em; text-transform: uppercase; } .status-dot { display: inline-block; width: .45rem; height: .45rem; background: #5ee3a1; border-radius: 50%; box-shadow: 0 0 .8rem #5ee3a1; } .hero h1 { max-width: 11ch; margin: 0; color: #f4f6ff; font-size: clamp(3.1rem, 8vw, 6.4rem); line-height: .95; letter-spacing: -.075em; } .lede { max-width: 33rem; margin: 1.5rem 0 0; color: #aab4d5; font-size: 1.05rem; line-height: 1.65; } .hero-actions { display: flex; gap: 1.25rem; align-items: center; margin-top: 2rem; } .primary-link, .text-link { font-weight: 750; text-decoration: none; } .primary-link { padding: .85rem 1.1rem; color: #0c1124; background: #b5baff; border-radius: .65rem; } .text-link { color: #b8c1e2; } .orb { position: absolute; right: 4%; width: 19rem; height: 19rem; display: grid; place-items: center; color: #aeb8ff; font-size: 5rem; font-weight: 900; background: radial-gradient(circle at 35% 25%, #8797ff, #4655b2 42%, #222d74 72%, transparent 73%); border-radius: 50%; opacity: .9; box-shadow: inset -2rem -2rem 4rem rgb(8 13 34 / 55%); } .workspace { padding: 1.5rem; background: rgb(22 29 58 / 78%); border: 1px solid rgb(156 168 255 / 16%); border-radius: 1.2rem; } .section-heading { margin-bottom: 1.4rem; } .section-heading h2 { margin: 0; color: #f4f6ff; font-size: clamp(1.25rem, 3vw, 1.7rem); } .section-heading .eyebrow { margin-bottom: .45rem; } .live-badge { display: inline-flex; gap: .45rem; align-items: center; color: #76e4ad; } .playground { display: grid; grid-template-columns: 1.15fr .85fr; gap: 1px; overflow: hidden; background: rgb(156 168 255 / 14%); border-radius: .85rem; } .counter-panel, .settings-panel { padding: 2rem; background: #111832; } .settings-panel { background: #0e142b; } .panel-label { color: #8995bb; font-size: .76rem; font-weight: 750; letter-spacing: .08em; text-transform: uppercase; } .count { display: block; margin: .4rem 0 1.4rem; color: #f4f6ff; font-size: clamp(4rem, 10vw, 6.5rem); font-variant-numeric: tabular-nums; font-weight: 850; letter-spacing: -.08em; line-height: 1; } .controls { display: flex; gap: .55rem; align-items: center; } button { border: 0; cursor: pointer; transition: transform .15s ease, background .15s ease; } button:hover { transform: translateY(-2px); } .icon-button, .reset-button { color: #e9edff; background: #27325f; border-radius: .55rem; } .icon-button { width: 3rem; height: 2.7rem; font-size: 1.35rem; } .reset-button { height: 2.7rem; padding: 0 1rem; font-size: .85rem; font-weight: 750; } .step-label { display: block; margin: 1.6rem 0 .55rem; color: #d6dcf5; font-size: .85rem; } .input-wrap { display: flex; align-items: center; gap: .6rem; max-width: 15rem; padding: .7rem .8rem; background: #161f43; border: 1px solid #354173; border-radius: .6rem; } .input-wrap input { width: 100%; color: #f4f6ff; background: transparent; border: 0; outline: 0; font-weight: 750; } .input-wrap span, .helper { color: #8995bb; font-size: .8rem; } .helper { max-width: 16rem; line-height: 1.5; } .quickstart { display: grid; grid-template-columns: 1fr auto; gap: 2rem; align-items: center; margin-top: 1rem; padding: 1.5rem; background: linear-gradient(135deg, rgb(35 45 91 / 78%), rgb(16 23 49 / 88%)); border: 1px solid rgb(156 168 255 / 18%); border-radius: 1rem; } .quickstart h2 { max-width: 24rem; margin: 0; color: #f4f6ff; font-size: clamp(1.3rem, 3vw, 2rem); letter-spacing: -.04em; } .quickstart .eyebrow { margin-bottom: .55rem; } .quickstart-copy { max-width: 31rem; margin: .8rem 0 0; color: #aab4d5; line-height: 1.55; } .quickstart-copy code { color: #d4d9ff; } .command-stack { display: grid; gap: .55rem; min-width: 14rem; } .command-stack code { padding: .75rem .9rem; color: #dce1ff; background: rgb(6 10 27 / 66%); border: 1px solid rgb(156 168 255 / 14%); border-radius: .55rem; font-size: .78rem; } .command-stack code span { margin-right: .45rem; color: #6ee7ad; } .feature-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1rem; margin-top: 1rem; } .feature-card { padding: 1.3rem; background: rgb(18 25 52 / 72%); border: 1px solid rgb(156 168 255 / 12%); border-radius: .85rem; } .feature-icon { color: #aeb8ff; font-size: 1.3rem; } .feature-card h3 { margin: .7rem 0 .35rem; color: #f4f6ff; font-size: .95rem; } .feature-card p { margin: 0; color: #8995bb; font-size: .82rem; line-height: 1.5; } footer { flex-wrap: wrap; justify-content: center; gap: .6rem; padding: 2rem 0 0; color: #667294; font-size: .75rem; text-align: center; } .developer-credit { color: #8995bb; font-weight: 650; } @media (max-width: 720px) { .shell { width: min(100% - 2rem, 40rem); } .hero { min-height: auto; padding: 4rem 0 3rem; } .orb { right: -5rem; width: 14rem; height: 14rem; opacity: .35; } .quickstart, .playground, .feature-grid { grid-template-columns: 1fr; } .counter-panel, .settings-panel { padding: 1.5rem; } } @media (prefers-reduced-motion: reduce) { *, *::before, *::after { scroll-behavior: auto !important; transition: none !important; } }
</style>
`;

export async function createApp(appName, options = {}) {
  if (!appName || typeof appName !== 'string' || appName.startsWith('-')) {
    throw new CliError('Please provide an application name.', {
      code: 'INVALID_PROJECT',
      hint: 'Usage: onekit create <name> [--template ts|js] [--full-stack]',
      command: 'create',
    });
  }
  const appPath = path.resolve(appName);
  const packageName = packageNameFromPath(appPath);
  const template = options.template ?? 'ts';
  const fullStack = options.fullStack === true;
  if (!['ts', 'js'].includes(template)) {
    throw new CliError(`Unknown template "${template}".`, {
      code: 'INVALID_OPTION',
      hint: 'Use "ts" or "js".',
      command: 'create',
    });
  }
  if (await exists(appPath)) {
    throw new CliError(`Directory "${appName}" already exists.`, {
      code: 'INVALID_PROJECT',
      hint: 'Choose a new directory name; create never overwrites an existing path.',
      command: 'create',
    });
  }

  // Scaffold into a staging directory next to the target and rename it into
  // place only once every file is written. A failure midway (disk full,
  // permission error, ...) then leaves no half-written app behind that
  // would block a retry with "already exists", and an existing target is
  // never overwritten.
  const parentPath = path.dirname(appPath);
  let stagingPath;
  try {
    await mkdir(parentPath, { recursive: true });
    stagingPath = await mkdtemp(path.join(parentPath, '.onekit-create-'));
  } catch (error) {
    throw new CliError(`Could not create "${appName}" under ${parentPath}: ${error.message}`, {
      code: 'INVALID_PROJECT',
      hint: 'Check that the parent path is a writable directory.',
      command: 'create',
    });
  }
  try {
  await mkdir(path.join(stagingPath, 'src'), { recursive: true });
  await mkdir(path.join(stagingPath, 'tests'), { recursive: true });
  const isTypeScript = template === 'ts';
  const packageJson = {
    name: packageName,
    private: true,
    version: '0.1.0',
    type: 'module',
    // The starter toolchain is Vite 7, which requires Node 20.19+ / 22.12+
    // even though the @zepalang/onekit-js library and CLI themselves support Node 18.
    engines: { node: '^20.19.0 || >=22.12.0' },
    scripts: {
      dev: 'vite',
      // Vite transpiles without type-checking, so the production build of a
      // TypeScript starter runs tsc first; otherwise type errors ship.
      build: isTypeScript ? 'tsc --noEmit && vite build' : 'vite build',
      preview: 'vite preview',
      test: 'node --test',
      ...(fullStack ? { 'dev:server': 'node --watch server.mjs', start: 'node server.mjs' } : {}),
      ...(isTypeScript ? { 'type-check': 'tsc --noEmit' } : {})
    },
    // The framework publishes as @zepalang/onekit-js from 3.2.1; the caret
    // range resolves the newest compatible V3 release once it is published.
    dependencies: { '@zepalang/onekit-js': '^3.2.1' },
    devDependencies: {
      vite: '^7.2.6',
      ...(isTypeScript ? { typescript: '^5.9.3' } : {}),
      // vite.config.* imports node:url and the full-stack server uses
      // node:http/process; without @types/node the editor and tsc report
      // missing Node types in a freshly scaffolded app. The range mirrors
      // the engines floor above (and Vite's own @types/node peer range).
      ...(isTypeScript || fullStack ? { '@types/node': '^20.19.0 || >=22.12.0' } : {}),
    }
  };

  await writeFile(path.join(stagingPath, 'package.json'), JSON.stringify(packageJson, null, 2) + '\n');
  // A JavaScript starter must not ship a vite.config.ts containing
  // TypeScript-only syntax (`as any`) with no typescript dependency or
  // tsconfig to check it in the editor.
  const viteConfig = `import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import { oneKitVitePlugin } from '@zepalang/onekit-js/vite';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [oneKitVitePlugin()${isTypeScript ? ' as any' : ''}],
});
`;
  await writeFile(path.join(stagingPath, isTypeScript ? 'vite.config.ts' : 'vite.config.js'), viteConfig);

  await writeFile(path.join(stagingPath, 'index.html'), `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta name="description" content="${packageName} — a OneKit JS V3 starter project"><meta name="theme-color" content="#090d1c"><title>${packageName} · OneKit JS</title></head>
<body><main id="app"></main><script type="module" src="/src/main.${isTypeScript ? 'ts' : 'js'}"></script></body></html>\n`);
  await writeFile(path.join(stagingPath, 'src', `main.${isTypeScript ? 'ts' : 'js'}`), isTypeScript ? tsMain() : jsMain());
  await writeFile(path.join(stagingPath, 'src', 'App.okjs'), appTemplate({ packageName, isTypeScript }));
  await writeFile(path.join(stagingPath, 'src', 'style.css'), style);
  if (fullStack) {
    await writeFile(path.join(stagingPath, 'server.mjs'), fullStackServer({ packageName }));
    await writeFile(path.join(stagingPath, '.env.example'), fullStackEnv);
  }
  // The starter smoke test verifies the actual scaffold on disk (package
  // metadata, entry wiring, component template) instead of asserting
  // constants against themselves, so `npm test` catches a broken rename or
  // a missing entry file from the first commit.
  await writeFile(path.join(stagingPath, 'tests', 'smoke.test.js'), `import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const readProjectFile = (relativePath) => readFile(new URL('../' + relativePath, import.meta.url), 'utf8');

test('package.json describes this OneKit starter', async () => {
  const packageJson = JSON.parse(await readProjectFile('package.json'));
  assert.equal(packageJson.name, ${JSON.stringify(packageName)});
  assert.equal(packageJson.type, 'module');
  assert.ok(packageJson.dependencies['@zepalang/onekit-js'], '@zepalang/onekit-js dependency is declared');
  assert.ok(packageJson.scripts.dev, 'dev script is declared');
  assert.ok(packageJson.scripts.build, 'build script is declared');
  assert.ok(packageJson.scripts.test, 'test script is declared');
});

test('index.html mounts the app and loads the entry module', async () => {
  const indexHtml = await readProjectFile('index.html');
  assert.match(indexHtml, /id="app"/);
  assert.ok(indexHtml.includes('src="/src/main.${isTypeScript ? 'ts' : 'js'}"'));
});

test('entry module registers and mounts the App component', async () => {
  const main = await readProjectFile('src/main.${isTypeScript ? 'ts' : 'js'}');
  assert.match(main, /from '@zepalang\\/onekit-js'/);
  assert.ok(main.includes('App.okjs'));
  const app = await readProjectFile('src/App.okjs');
  assert.match(app, /<template>/);
});
`);
  // Editor/type declarations for .okjs imports and Vite's import.meta.hot
  // are useful in both templates: the TypeScript compiler uses them for
  // `tsc --noEmit`, and the editor's JS language service uses them for
  // IntelliSense in the JavaScript starter.
  await writeFile(path.join(stagingPath, 'src', 'okjs.d.ts'), "declare module '*.okjs' {\n  const component: Record<string, unknown>;\n  export default component;\n}\n");
  await writeFile(path.join(stagingPath, 'src', 'vite-env.d.ts'), '/// <reference types="vite/client" />\n');
  if (isTypeScript) {
    await writeFile(path.join(stagingPath, 'tsconfig.json'), JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        useDefineForClassFields: true,
        module: 'ESNext',
        lib: ['ES2022', 'DOM', 'DOM.Iterable'],
        moduleResolution: 'Bundler',
        strict: true,
        isolatedModules: true,
        forceConsistentCasingInFileNames: true,
        resolveJsonModule: true,
        noEmit: true,
        skipLibCheck: true,
        // The full-stack server entry is plain .mjs; include it (below) so
        // the editor resolves node:http/process types for it. checkJs stays
        // off so the starter does not fail type-check on untyped JS.
        ...(fullStack ? { allowJs: true, checkJs: false } : {}),
      },
      // vite.config.ts is part of the project: leaving it out of include
      // meant `npm run type-check` never checked it and the editor treated
      // it as an orphan file with different settings.
      include: ['src', 'vite.config.ts', ...(fullStack ? ['server.mjs'] : [])],
    }, null, 2) + '\n');
  } else {
    await writeFile(path.join(stagingPath, 'jsconfig.json'), JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        lib: ['ES2022', 'DOM', 'DOM.Iterable'],
        moduleResolution: 'Bundler',
        checkJs: false,
        ...(fullStack ? { types: ['node', 'vite/client'] } : {}),
      },
      include: ['src', 'vite.config.js', ...(fullStack ? ['server.mjs'] : [])],
      exclude: ['node_modules', 'dist'],
    }, null, 2) + '\n');
  }
  await writeFile(path.join(stagingPath, '.editorconfig'), [
    'root = true',
    '',
    '[*]',
    'charset = utf-8',
    'end_of_line = lf',
    'insert_final_newline = true',
    'indent_style = space',
    'indent_size = 2',
    'trim_trailing_whitespace = true',
    '',
  ].join('\n'));
  await mkdir(path.join(stagingPath, '.vscode'), { recursive: true });
  await writeFile(path.join(stagingPath, '.vscode', 'settings.json'), JSON.stringify({
    'editor.tabSize': 2,
    'editor.insertSpaces': true,
    'files.eol': '\n',
    // Use the project's own TypeScript in the editor so editor diagnostics
    // match `npm run type-check` instead of the editor's bundled version.
    ...(isTypeScript ? { 'typescript.tsdk': 'node_modules/typescript/lib' } : {}),
  }, null, 2) + '\n');
  await writeFile(path.join(stagingPath, '.gitignore'), 'node_modules\ndist\n.env\n.env.*\n!.env.example\n*.local\n');
  await writeFile(path.join(stagingPath, 'README.md'), `# ${packageName}\n\nA modern OneKit JS V3${fullStack ? ' full-stack' : ''} starter with a responsive reactive playground and a fast Vite-style workflow.\n\n> Developed By Arkar Yan ( H!D3_C4rD )\n\nThis project was created with the OneKit JS starter CLI. It includes a Vite development server, a reactive .okjs component, and a production build workflow.\n\n## Development\n\n~~~bash\nnpm install\nonekit dev\n~~~\n\nOpen the local URL printed by Vite. Edit src/App.okjs to change the UI; Vite HMR preserves component state while you work. The equivalent npm script is npm run dev.\n\n## Production build and tests\n\n~~~bash\nonekit build\nonekit preview\nonekit test\n~~~\n\n${fullStack ? `
## Full-stack API

This starter also includes a Fetch-compatible API in \`server.mjs\`.

~~~bash
npm run dev:server
~~~

The example endpoint is \`GET /api/health\`. Set \`PORT\` in the environment before starting. The server uses OneKit's adapter-neutral \`createApi()\` core and the Node HTTP bridge; deploy it behind your preferred Node, serverless, or edge adapter.

\`npm start\` runs the API in production mode.

` : ''}For this Vite-style starter, onekit build delegates to npm run build${isTypeScript ? ' (tsc --noEmit, then vite build)' : ', which runs vite build'}. Run onekit preview after a successful build; the CLI requires the dist/ directory. The equivalent direct commands are npm run build, npm run preview, and npm test${isTypeScript ? '; npm run type-check runs the TypeScript compiler on its own' : ''}.\n`);
  if (await exists(appPath)) {
    throw new CliError(`Directory "${appName}" already exists.`, {
      code: 'INVALID_PROJECT',
      hint: 'Choose a new directory name; create never overwrites an existing path.',
      command: 'create',
    });
  }
  await rename(stagingPath, appPath);
  } catch (error) {
    await rm(stagingPath, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  return { appPath, template, packageName };
}
