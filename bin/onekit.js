#!/usr/bin/env node
import { createApp } from '../lib/cli/create.js';
import { CliError, formatCliError, optionError } from '../lib/cli/errors.js';

const [command = 'help', ...args] = process.argv.slice(2);

function parseCreateArgs(values) {
  const positional = [];
  let template;
  let fullStack = false;
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    if (value === '--template') {
      const next = values[i + 1];
      if (!next || next.startsWith('-')) throw optionError('--template', 'Use --template ts or --template js.');
      template = next;
      i += 1;
    } else if (value.startsWith('--template=')) {
      template = value.slice('--template='.length);
      if (!template) throw optionError('--template', 'Use --template=ts or --template=js.');
    } else if (value === '--javascript' || value === '--js') {
      template = 'js';
    } else if (value === '--typescript' || value === '--ts') {
      template = 'ts';
    } else if (value === '--full-stack') {
      fullStack = true;
    } else if (value.startsWith('-')) {
      throw new CliError(`Unknown option: ${value}.`, { code: 'INVALID_OPTION', hint: 'Run "onekit help" to see available options.' });
    } else {
      positional.push(value);
    }
  }
  if (template !== undefined && template !== 'ts' && template !== 'js') {
    throw optionError('--template', `Unknown template "${template}". Use ts or js.`);
  }
  if (positional.length > 1) {
    throw new CliError(`Unexpected argument: ${positional[1]}.`, { code: 'INVALID_OPTION', hint: 'Usage: onekit create <name> [--template ts|js]' });
  }
  return { appName: positional[0], template: template ?? 'ts', fullStack };
}

function readOption(values, name) {
  const index = values.indexOf(name);
  if (index >= 0) {
    const value = values[index + 1];
    if (!value || value === '--' || value.startsWith('--')) throw optionError(name, `Use ${name} <value> or ${name}=<value>.`);
    return value;
  }
  const prefix = `${name}=`;
  const inline = values.find(value => value.startsWith(prefix));
  if (inline !== undefined) {
    const value = inline.slice(prefix.length);
    // An empty inline value (e.g. --out-dir=$UNSET) must never silently
    // resolve to the project root and overwrite project files.
    if (!value) throw optionError(name, `Use ${name} <value> or ${name}=<value> with a non-empty value.`);
    return value;
  }
  return undefined;
}

function parseRunnerArgs(values) {
  const separatorIndex = values.indexOf('--');
  const control = separatorIndex >= 0 ? values.slice(0, separatorIndex) : values;
  const forwarded = separatorIndex >= 0 ? values.slice(separatorIndex + 1) : [];
  return { cwd: readOption(control, '--cwd'), control, forwarded };
}

function parseOutputDir(values) {
  const separatorIndex = values.indexOf('--');
  const control = separatorIndex >= 0 ? values.slice(0, separatorIndex) : values;
  return readOption(control, '--out-dir') ?? 'dist';
}

const SUBCOMMAND_HELP = {
  create: 'Usage: onekit create <name> [--template ts|js] [--full-stack]',
  build: 'Usage: onekit build [--out-dir <dir>] [--no-minify]',
  dev: 'Usage: onekit dev [--cwd <dir>] [-- vite-options]',
  preview: 'Usage: onekit preview [--cwd <dir>] [--out-dir <dir>] [-- vite-options]',
  test: 'Usage: onekit test [--cwd <dir>] [-- test-runner-options]',
};

async function printVersion() {
  const { readFile } = await import('node:fs/promises');
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  console.log(pkg.version);
}

function printHelp() {
  console.log(`OneKit JS CLI

Usage:
  onekit create <name> [--template ts|js]
  onekit create <name> --typescript
  onekit create <name> --javascript
  onekit create <name> --full-stack [--typescript|--javascript]
  onekit dev [--cwd <dir>] [-- vite-options]
  onekit build [--out-dir <dir>] [--no-minify]
  onekit preview [--cwd <dir>] [--out-dir <dir>] [-- vite-options]
  onekit test [--cwd <dir>] [-- test-runner-options]
  onekit help`);
}

try {
  if (command === '--version' || command === '-v' || command === 'version') {
    await printVersion();
  } else if (SUBCOMMAND_HELP[command] && (args.includes('--help') || args.includes('-h'))) {
    console.log(SUBCOMMAND_HELP[command]);
  } else if (command === 'create') {
    const { appName, template, fullStack } = parseCreateArgs(args);
    const result = await createApp(appName, { template, fullStack });
    console.log(`Created OneKit ${template.toUpperCase()}${fullStack ? ' full-stack' : ''} app: ${result.appPath}`);
  } else if (command === 'build') {
    const { build } = await import('../lib/cli/build.js');
    const outIndex = args.indexOf('--out-dir');
    const output = parseOutputDir(args);
    await build({ output, minify: !args.includes('--no-minify') });
  } else if (command === 'dev' || command === 'preview' || command === 'test') {
    const { cwd, control, forwarded } = parseRunnerArgs(args);
    const output = parseOutputDir(control);
    const runner = await import('../lib/cli/run.js');
    const exitCode = command === 'dev'
      ? await runner.runDev(forwarded, { cwd })
      : command === 'preview'
        ? await runner.runPreview(forwarded, { cwd, output })
        : await runner.runTest(forwarded, { cwd });
    if (exitCode !== 0) process.exitCode = exitCode;
  } else if (command === 'help' || command === '--help' || command === '-h') {
    if (args[0] && SUBCOMMAND_HELP[args[0]]) console.log(SUBCOMMAND_HELP[args[0]]);
    else printHelp();
  } else {
    throw new CliError(`Unknown command: ${command}.`, {
      code: 'UNKNOWN_COMMAND',
      hint: 'Run "onekit help" to see available commands.',
    });
  }
} catch (error) {
  console.error(`OneKit CLI error: ${formatCliError(error)}`);
  process.exitCode = typeof error?.exitCode === 'number' ? error.exitCode : 1;
}
