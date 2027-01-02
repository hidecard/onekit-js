/**
 * Per-subpath runtime entries must expose exactly the declared surface.
 * Regression: every subpath used to resolve to the root bundle, so
 * `@zepalang/onekit-js/api`'s `patch` was the VDOM patch and
 * `@zepalang/onekit-js/jsx-runtime`'s `jsx` was the raw `h` helper (key became a
 * child, children stayed in props, no default export).
 * Requires the committed dist/ build; scripts/verify-api-contract.mjs
 * proves the same after a fresh build, incl. NodeNext consumers.
 */
import fs from 'node:fs';
import path from 'node:path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const root = require('../dist/onekit.cjs');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const api = require('../dist/entries/api.cjs');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const jsxRuntime = require('../dist/entries/jsx-runtime.cjs');

describe('per-subpath entries', () => {
  test('api patch is the HTTP patch, not the VDOM patch', () => {
    expect(api.patch).toBe(root.apiPatch);
    expect(api.patch).not.toBe(root.patch);
    expect(Object.keys(api).sort()).toEqual(
      ['API', 'del', 'get', 'patch', 'post', 'put', 'request'].sort(),
    );
  });

  test('jsx-runtime jsx handles key/children and has a default export', () => {
    expect(jsxRuntime.jsx).toBe(root.jsxRuntime);
    expect(jsxRuntime.jsxDEV).toBe(root.jsxRuntimeDEV);
    expect(jsxRuntime.default).toBe(jsxRuntime.jsx);
    const vnode = jsxRuntime.jsx('div', { id: 'a', children: 'x' }, 'k1');
    expect(vnode.props.key).toBe('k1');
    expect(vnode.props.children).toBeUndefined();
    expect(vnode.children).toEqual(['x']);
  });

  test('every package subpath target exists and is not the root bundle', () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf8'),
    );
    for (const [name, target] of Object.entries<any>(pkg.exports)) {
      if (typeof target === 'string') continue;
      for (const condition of ['import', 'require'] as const) {
        const file = target[condition]?.default;
        expect(typeof file).toBe('string');
        expect(fs.existsSync(path.resolve(__dirname, '..', file))).toBe(true);
        if (name !== '.' && name !== './vite') {
          expect(file).toContain('dist/entries/');
        }
        // NodeNext: nested types, .d.ts for import and .d.cts for require.
        const types = target[condition]?.types;
        expect(types).toMatch(condition === 'import' ? /\.d\.ts$/ : /\.d\.cts$/);
        expect(fs.existsSync(path.resolve(__dirname, '..', types))).toBe(true);
      }
    }
  });
});
