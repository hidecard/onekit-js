#!/usr/bin/env node
import { createApp } from '@zepalang/onekit-js/cli/create';

const KNOWN_OPTIONS = ['--template', '--javascript', '--js', '--typescript', '--ts', '--full-stack', '--help', '-h'];
function suggest(value, candidates) {
  const distance = (a, b) => {
    const rows = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j += 1) rows[0][j] = j;
    for (let i = 1; i <= a.length; i += 1) {
      for (let j = 1; j <= b.length; j += 1) {
        rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
    }
    return rows[a.length][b.length];
  };
  const best = candidates
    .map((candidate) => [candidate, distance(value, candidate)])
    .sort((x, y) => x[1] - y[1])[0];
  return best && best[1] <= 3 ? ` Did you mean ${best[0]}?` : '';
}

const values = process.argv.slice(2);
const positional = [];
let template;
let fullStack = false;
let parseError;
for (let i = 0; i < values.length; i += 1) {
  const value = values[i];
  if (value === '--template') {
    const next = values[i + 1];
    if (!next || next.startsWith('-')) { parseError = 'Use --template ts or --template js.'; break; }
    template = next;
    i += 1;
  } else if (value.startsWith('--template=')) {
    template = value.slice('--template='.length);
    if (!template) { parseError = 'Use --template=ts or --template=js.'; break; }
  } else if (value === '--javascript' || value === '--js') {
    template = 'js';
  } else if (value === '--typescript' || value === '--ts') {
    template = 'ts';
  } else if (value === '--full-stack') {
    fullStack = true;
  } else if (value === '--help' || value === '-h') {
    console.log('Usage: create-onekit <project-name> [--template ts|js] [--full-stack]');
    process.exit(0);
  } else if (value.startsWith('-')) {
    parseError = `Unknown option: ${value}.${suggest(value.split('=')[0], KNOWN_OPTIONS)}`;
    break;
  } else {
    positional.push(value);
  }
}
template = template ?? 'ts';
if (!parseError && template !== 'ts' && template !== 'js') parseError = `Unknown template "${template}".${suggest(template, ['ts', 'js'])} Use ts or js.`;
if (!parseError && positional.length > 1) parseError = `Unexpected argument: ${positional[1]}.`;

try {
  if (parseError) {
    console.error(parseError);
    console.log('Usage: create-onekit <project-name> [--template ts|js] [--full-stack]');
    process.exit(1);
  }
  if (!positional[0]) {
    console.log('Usage: create-onekit <project-name> [--template ts|js] [--full-stack]');
    process.exit(1);
  }
  const result = await createApp(positional[0], { template, fullStack });
  console.log(`Created OneKit ${template.toUpperCase()}${fullStack ? ' full-stack' : ''} app: ${result.appPath}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
