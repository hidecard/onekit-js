#!/usr/bin/env node
// Generate per-subpath runtime entries and NodeNext-ready declarations.
//
// Every subpath used to resolve to the root bundle, so a name that exists in
// two modules resolved to the root winner: `@zepalang/onekit-js/api`'s `patch` was the
// VDOM patch (typed as HTTP patch) and `@zepalang/onekit-js/jsx-runtime`'s `jsx` was
// the raw `h` helper with no default export. The generated ESM entries
// re-export exactly the names each subpath's declarations declare, from that
// subpath's own per-module file under dist/esm/ (the same files the root
// entry re-exports, so module state — reactivity, registries — stays
// unified, and bundlers can tree-shake below the whole library). The CJS
// entries still read from the single-file root bundle, which cannot
// tree-shake anyway.
//
// Declarations are also rewritten for NodeNext/Node16 consumers: relative
// specifiers gain explicit `.js` extensions in `.d.ts` files, and a `.d.cts`
// sibling (with `.cjs` specifiers) is emitted for CommonJS consumers.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));

// Names whose root-bundle export differs from the subpath name (CJS entries
// only; the per-module ESM files export each subpath's names directly).
const ALIASES = {
  './api': { patch: 'apiPatch' },
  './jsx-runtime': { jsx: 'jsxRuntime', jsxDEV: 'jsxRuntimeDEV', default: 'jsxRuntime' },
};

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

// --- Declaration post-processing (NodeNext) --------------------------------

function withExtension(specifier, fromFile, ext) {
  if (!specifier.startsWith('.') || /\.(?:js|cjs|mjs|json)$/.test(specifier)) return specifier;
  const resolved = path.resolve(path.dirname(fromFile), specifier);
  if (fs.existsSync(`${resolved}.d.ts`)) return `${specifier}${ext}`;
  if (fs.existsSync(path.join(resolved, 'index.d.ts'))) return `${specifier}/index${ext}`;
  return specifier;
}

function rewriteSpecifiers(source, fromFile, ext) {
  return source.replace(
    /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.[^'"]+)['"]/g,
    (match, prefix, specifier) => {
      const quote = match.includes('"') ? '"' : "'";
      return `${prefix}${quote}${withExtension(specifier, fromFile, ext)}${quote}`;
    },
  );
}

const typesDir = path.join(repo, 'dist', 'types');
const declarationFiles = walk(typesDir).filter((file) => file.endsWith('.d.ts'));
for (const file of declarationFiles) {
  const original = fs.readFileSync(file, 'utf8');
  const esm = rewriteSpecifiers(original, file, '.js');
  if (esm !== original) fs.writeFileSync(file, esm);
  const cjs = rewriteSpecifiers(esm, file, '.cjs').replace(
    /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.[^'"]+)\.js['"]/g,
    (match, prefix, specifier) => {
      const quote = match.includes('"') ? '"' : "'";
      return `${prefix}${quote}${specifier}.cjs${quote}`;
    },
  );
  fs.writeFileSync(file.replace(/\.d\.ts$/, '.d.cts'), cjs);
}

// --- Runtime name extraction from declarations ------------------------------

export function declaredRuntimeNames(file, seen = new Set()) {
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
    const target = path.resolve(
      path.dirname(resolved),
      match[1].replace(/\.js$/, '.d.ts'),
    );
    if (fs.existsSync(target)) {
      for (const name of declaredRuntimeNames(target, seen)) names.add(name);
    }
  }
  if (/export\s+default\b/.test(source)) names.add('default');
  return names;
}

function typesPathFor(target) {
  if (!target || typeof target !== 'object') return null;
  return target.types ?? target.import?.types ?? null;
}

// --- Per-subpath wrapper entries ---------------------------------------------

const rootRuntime = await import(pathToFileURL(path.join(repo, 'dist', 'onekit.esm.js')).href);
const entriesDir = path.join(repo, 'dist', 'entries');
fs.mkdirSync(entriesDir, { recursive: true });

let generated = 0;
for (const [subpath, target] of Object.entries(pkg.exports ?? {})) {
  if (subpath === '.' || subpath === './vite' || subpath === './cli/create' || subpath === './package.json') {
    continue;
  }
  const typesPath = typesPathFor(target);
  if (!typesPath) throw new Error(`Export ${subpath} has no types target`);
  const names = [...declaredRuntimeNames(path.resolve(repo, typesPath))].sort();
  const aliases = ALIASES[subpath] ?? {};
  const pairs = names.map((name) => {
    const source = aliases[name] ?? name;
    if (!(source in rootRuntime)) {
      throw new Error(
        `Export ${subpath} declares "${name}" but the root bundle has no "${source}" export; ` +
          'add it to the root entry or an alias in scripts/build-package-entries.mjs',
      );
    }
    return { name, source };
  });

  // The subpath's own per-module ESM file mirrors its declaration path:
  // dist/types/modules/reactive.d.ts -> dist/esm/modules/reactive.js.
  const moduleRel = typesPath
    .replace(/^\.\/dist\/types\//, '')
    .replace(/\.d\.ts$/, '.js');
  const moduleFile = path.join(repo, 'dist', 'esm', moduleRel);
  if (!fs.existsSync(moduleFile)) {
    throw new Error(
      `Export ${subpath} types target ${typesPath} has no per-module ESM file at dist/esm/${moduleRel}; ` +
        'is the module reachable from src/index.ts?',
    );
  }
  const moduleRuntime = await import(pathToFileURL(moduleFile).href);
  for (const name of names) {
    if (!(name in moduleRuntime)) {
      throw new Error(
        `Export ${subpath} declares "${name}" but dist/esm/${moduleRel} has no such export`,
      );
    }
  }

  const base = subpath.slice(2);
  const esmLines = names.map((name) => `  ${name},`).join('\n');
  fs.writeFileSync(
    path.join(entriesDir, `${base}.esm.js`),
    `// Generated by scripts/build-package-entries.mjs — do not edit.\n` +
      `// Re-exports exactly the ${subpath} declaration surface from its per-module ESM file.\n` +
      `export {\n${esmLines}\n} from '../esm/${moduleRel}';\n`,
  );
  const cjsLines = pairs.map(({ name, source }) => `  ${name}: root.${source},`).join('\n');
  fs.writeFileSync(
    path.join(entriesDir, `${base}.cjs`),
    `// Generated by scripts/build-package-entries.mjs — do not edit.\n` +
      `'use strict';\nconst root = require('../onekit.cjs');\nmodule.exports = {\n${cjsLines}\n};\n`,
  );
  generated += 1;
}

console.log(
  `Package entries generated: ${generated} subpath wrappers, ` +
    `${declarationFiles.length} declarations NodeNext-ready (.d.ts + .d.cts).`,
);
