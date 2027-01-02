#!/usr/bin/env node
// Validate documentation against the actual package API:
// 1. Every named import from `@zepalang/onekit-js` / `@zepalang/onekit-js/<subpath>` inside a
//    Markdown code sample must exist as a runtime export or a declared type
//    of that entrypoint (built dist required — run `npm run build` first).
// 2. Relative Markdown links must point at files that exist.
// 3. docs/API_REFERENCE.md must cover every package export subpath.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));

const mdFiles = [
  'README.md',
  'MIGRATION_GUIDE.md',
  'CHANGELOG.md',
  'PRODUCTION_READINESS.md',
  'V3_COMPETITIVE_ROADMAP.md',
  ...fs.readdirSync(path.join(repo, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`),
].filter((f) => fs.existsSync(path.join(repo, f)));

// Declared type/value names per entrypoint, following `export * from` chains.
const DECL_RE = /^export\s+(?:declare\s+)?(?:function|class|const|let|var|interface|type|enum|abstract\s+class)\s+([A-Za-z_$][\w$]*)/;
const EXPORT_LIST_RE = /^export\s+(?:type\s+)?\{([^}]*)\}/;
const EXPORT_STAR_RE = /^export\s+\*\s+from\s+['"]([^'"]+)['"]/;

function declaredNames(file, seen = new Set(), names = new Set()) {
  const resolved = path.resolve(file);
  if (seen.has(resolved) || !fs.existsSync(resolved)) return names;
  seen.add(resolved);
  for (const line of fs.readFileSync(resolved, 'utf8').split('\n')) {
    const decl = line.match(DECL_RE);
    if (decl) { names.add(decl[1]); continue; }
    const star = line.match(EXPORT_STAR_RE);
    if (star) { declaredNames(path.resolve(path.dirname(resolved), `${star[1].replace(/\.js$/, '')}.d.ts`), seen, names); continue; }
    const list = line.match(EXPORT_LIST_RE);
    if (list) {
      for (const part of list[1].split(',')) {
        const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()?.trim();
        if (name) names.add(name);
      }
    }
  }
  return names;
}

const entrypointNames = new Map();
async function namesFor(specifier) {
  if (entrypointNames.has(specifier)) return entrypointNames.get(specifier);
  const subpath = specifier === pkg.name ? '.' : `./${specifier.slice(pkg.name.length + 1)}`;
  const target = pkg.exports?.[subpath];
  const names = new Set();
  const typesPath = target && typeof target === 'object' ? (target.types ?? target.import?.types) : null;
  if (typesPath) {
    declaredNames(path.resolve(repo, typesPath), new Set(), names);
  }
  try {
    // Only names declared for the entrypoint count, so samples cannot
    // import another module's API.
    for (const name of Object.keys(await import(specifier))) {
      if (names.size === 0 || names.has(name)) names.add(name);
    }
  } catch {
    // Unknown subpath: leave empty so every import from it is reported.
  }
  entrypointNames.set(specifier, names);
  return names;
}

const problems = [];
let samples = 0;
let checkedImports = 0;
let checkedLinks = 0;

for (const file of mdFiles) {
  const text = fs.readFileSync(path.join(repo, file), 'utf8');

  for (const fence of text.matchAll(/```(?:js|javascript|ts|typescript|tsx|jsx)[^\n]*\n([\s\S]*?)```/g)) {
    samples += 1;
    for (const imp of fence[1].matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"](@zepalang\/onekit-js[^'"]*)['"]/g)) {
      const specifier = imp[2];
      const available = await namesFor(specifier);
      for (const part of imp[1].split(',')) {
        const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]?.trim();
        if (!name) continue;
        checkedImports += 1;
        if (!available.has(name)) {
          problems.push(`${file}: sample imports { ${name} } from "${specifier}", which does not export it`);
        }
      }
    }
  }

  for (const link of text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
    const href = link[1];
    if (/^(https?:|mailto:|#)/.test(href)) continue;
    const target = href.split('#')[0];
    if (!target) continue;
    checkedLinks += 1;
    if (!fs.existsSync(path.resolve(repo, path.dirname(file), target))) {
      problems.push(`${file}: broken relative link -> ${href}`);
    }
  }
}

const apiReferencePath = path.join(repo, 'docs', 'API_REFERENCE.md');
if (!fs.existsSync(apiReferencePath)) {
  problems.push('docs/API_REFERENCE.md is missing; run npm run docs:api');
} else {
  const reference = fs.readFileSync(apiReferencePath, 'utf8');
  for (const name of Object.keys(pkg.exports ?? {})) {
    if (name === './package.json' || name === './cli/create') continue;
    const specifier = name === '.' ? pkg.name : `${pkg.name}/${name.slice(2)}`;
    if (!reference.includes(`## \`${specifier}\``)) {
      problems.push(`docs/API_REFERENCE.md does not cover entrypoint ${specifier}; run npm run docs:api`);
    }
  }
}

if (problems.length) {
  console.error(`Documentation verification failed (${problems.length} problem(s)):`);
  for (const problem of problems) console.error(`- ${problem}`);
  process.exit(1);
}

console.log(
  `Documentation verification passed: ${mdFiles.length} files, ${samples} code samples, ` +
  `${checkedImports} package imports, ${checkedLinks} relative links checked.`,
);
