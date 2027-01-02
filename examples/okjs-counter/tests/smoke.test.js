import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const readProjectFile = (relativePath) => readFile(new URL('../' + relativePath, import.meta.url), 'utf8');

test('package.json describes the okjs counter example', async () => {
  const packageJson = JSON.parse(await readProjectFile('package.json'));
  assert.equal(packageJson.name, 'onekit-okjs-counter-example');
  assert.ok(packageJson.dependencies['@zepalang/onekit-js'], '@zepalang/onekit-js dependency is declared');
  assert.ok(packageJson.scripts['type-check'], 'type-check script is declared');
  assert.ok(packageJson.scripts.test, 'test script is declared');
});

test('index.html mounts the app and loads the entry module', async () => {
  const indexHtml = await readProjectFile('index.html');
  assert.match(indexHtml, /id="app"/);
  assert.ok(indexHtml.includes('src="/src/main.ts"'));
});

test('entry module registers and mounts the Counter component', async () => {
  const main = await readProjectFile('src/main.ts');
  assert.match(main, /from '@zepalang\/onekit-js'/);
  assert.ok(main.includes('Counter.okjs'));
  const counter = await readProjectFile('src/Counter.okjs');
  assert.match(counter, /<template>/);
});
