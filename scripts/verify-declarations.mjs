import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// Every declaration file (ESM .d.ts and CJS .d.cts) must use explicit
// relative extensions (.js / .cjs respectively) so NodeNext/Node16
// TypeScript consumers can resolve them, and every specifier must resolve
// to a sibling declaration.
function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.d.ts') || entry.name.endsWith('.d.cts')) out.push(full);
  }
  return out;
}

const typesDir = resolve('dist/types');
if (!existsSync(join(typesDir, 'index.d.ts'))) {
  console.error(`Declaration entrypoint is missing: ${join(typesDir, 'index.d.ts')}`);
  process.exit(1);
}

const problems = [];
let checked = 0;
for (const file of walk(typesDir)) {
  const isCts = file.endsWith('.d.cts');
  const expectedExt = isCts ? '.cjs' : '.js';
  const declExt = isCts ? '.d.cts' : '.d.ts';
  const source = readFileSync(file, 'utf8');
  const specifiers = [
    ...source.matchAll(/(?:export|import)\s+(?:[^'";]+?\s+from\s+)?['"](\.[^'"]+)['"]/g),
  ].map((match) => match[1]);
  for (const specifier of specifiers) {
    checked += 1;
    if (!specifier.endsWith(expectedExt)) {
      problems.push(`${file}: "${specifier}" lacks explicit ${expectedExt} extension (NodeNext)`);
      continue;
    }
    const target = resolve(dirname(file), specifier.slice(0, -expectedExt.length) + declExt);
    if (!existsSync(target)) problems.push(`${file}: "${specifier}" does not resolve`);
  }
  // Each .d.ts needs a .d.cts sibling for CommonJS NodeNext consumers.
  if (!isCts && !existsSync(file.replace(/\.d\.ts$/, '.d.cts'))) {
    problems.push(`${file}: missing .d.cts sibling`);
  }
}

if (problems.length > 0) {
  console.error(`Declaration verification failed (${problems.length} problem(s)):`);
  for (const problem of problems.slice(0, 20)) console.error(`  - ${problem}`);
  process.exit(1);
}

console.log(`Declaration verification passed (${checked} relative specifiers, NodeNext-ready).`);
