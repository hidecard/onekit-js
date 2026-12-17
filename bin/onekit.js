#!/usr/bin/env node
import { createApp } from '../lib/cli/create.js';
import {
  CliError,
  formatCliError,
  optionError,
  unknownCommandError,
  unknownOptionError,
} from '../lib/cli/errors.js';

const [command = 'help', ...args] = process.argv.slice(2);

const SUBCOMMAND_HELP = {
  create: 'Usage: onekit create <name> [--template ts|js] [--full-stack]',
  build: 'Usage: onekit build [--cwd <dir>] [--out-dir <dir>] [--minify|--no-minify]',
  dev: 'Usage: onekit dev [--cwd <dir>] [-- vite-options]',
  preview: 'Usage: onekit preview [--cwd <dir>] [--out-dir <dir>] [-- vite-options]',
  test: 'Usage: onekit test [--cwd <dir>] [-- test-runner-options]',
};
const COMMANDS = [...Object.keys(SUBCOMMAND_HELP), 'help', 'version'];

function parseCreateArgs(values) {
  const positional = [];
  let template;
  let fullStack = false;
  const setTemplate = (next) => {
    if (template !== undefined && template !== next) {
      throw new CliError(`Conflicting template options: "${template}" and "${next}".`, {
        code: 'INVALID_OPTION',
        hint: 'Pass a single template: --template ts or --template js.',
      });
    }
    template = next;
  };
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    if (value === '--template') {
      const next = values[i + 1];
      if (!next || next.startsWith('-')) throw optionError('--template', 'Use --template ts or --template js.');
      setTemplate(next);
      i += 1;
    } else if (value.startsWith('--template=')) {
      const next = value.slice('--template='.length);
      if (!next) throw optionError('--template', 'Use --template=ts or --template=js.');
      setTemplate(next);
    } else if (value === '--javascript' || value === '--js') {
      setTemplate('js');
    } else if (value === '--typescript' || value === '--ts') {
      setTemplate('ts');
    } else if (value === '--full-stack') {
      fullStack = true;
    } else if (value.startsWith('-')) {
      throw unknownOptionError(
        value.split('=')[0],
        ['--template', '--typescript', '--ts', '--javascript', '--js', '--full-stack', '--help'],
        SUBCOMMAND_HELP.create.replace(/^Usage: /, ''),
      );
    } else {
      positional.push(value);
    }
  }
  if (template !== undefined && template !== 'ts' && template !== 'js') {
    throw optionError('--template', `Unknown template "${template}". Use ts or js.`);
  }
  if (positional.length > 1) {
    throw new CliError(`Unexpected argument: ${positional[1]}.`, { code: 'INVALID_OPTION', hint: SUBCOMMAND_HELP.create });
  }
  return { appName: positional[0], template: template ?? 'ts', fullStack };
}

// Strict option parsing for build/dev/preview/test. Unknown options and
// stray positionals used to be silently dropped, so a typo such as
// `onekit dev --cwdd app`, `onekit build --outdir out`, or Vite options
// passed without the `--` separator ran the wrong thing and exited 0.
function parseCommandArgs(values, { valueOptions = [], booleanOptions = [], allowForwarded = false, usage, commandName }) {
  const separatorIndex = allowForwarded ? values.indexOf('--') : -1;
  const control = separatorIndex >= 0 ? values.slice(0, separatorIndex) : values;
  const forwarded = separatorIndex >= 0 ? values.slice(separatorIndex + 1) : [];
  const options = {};
  const flags = new Set();
  const allowed = [...valueOptions, ...booleanOptions, '--help'];

  for (let i = 0; i < control.length; i += 1) {
    const value = control[i];
    const [name, inlineValue] = value.startsWith('--') && value.includes('=')
      ? [value.slice(0, value.indexOf('=')), value.slice(value.indexOf('=') + 1)]
      : [value, undefined];
    if (valueOptions.includes(name)) {
      if (options[name] !== undefined) {
        throw new CliError(`Option ${name} was provided more than once.`, {
          code: 'INVALID_OPTION',
          hint: `Pass ${name} once. Usage: ${usage}`,
        });
      }
      let optionValue = inlineValue;
      if (optionValue === undefined) {
        optionValue = control[i + 1];
        if (!optionValue || optionValue === '--' || optionValue.startsWith('--')) {
          throw optionError(name, `Use ${name} <value> or ${name}=<value>.`);
        }
        i += 1;
      } else if (!optionValue) {
        // An empty inline value (e.g. --out-dir=$UNSET) must never silently
        // resolve to the project root and overwrite project files.
        throw optionError(name, `Use ${name} <value> or ${name}=<value> with a non-empty value.`);
      }
      options[name] = optionValue;
    } else if (booleanOptions.includes(value)) {
      flags.add(value);
    } else if (value.startsWith('-')) {
      const error = unknownOptionError(name, allowed, usage);
      if (allowForwarded) {
        error.hint += ` Options for the underlying tool go after "--", e.g. onekit ${commandName} -- <tool-options>.`;
      }
      throw error;
    } else {
      throw new CliError(`Unexpected argument: ${value}.`, {
        code: 'INVALID_OPTION',
        hint: `Usage: ${usage}`,
      });
    }
  }
  return { options, flags, forwarded };
}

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
  onekit build [--cwd <dir>] [--out-dir <dir>] [--minify|--no-minify]
  onekit preview [--cwd <dir>] [--out-dir <dir>] [-- vite-options]
  onekit test [--cwd <dir>] [-- test-runner-options]
  onekit help [command]
  onekit --version`);
}

try {
  if (command === '--version' || command === '-v' || command === 'version') {
    if (args.length > 0) {
      throw new CliError(`Unexpected argument: ${args[0]}.`, {
        code: 'INVALID_OPTION',
        hint: 'Usage: onekit --version',
      });
    }
    await printVersion();
  } else if (SUBCOMMAND_HELP[command] && args.length === 1 && (args[0] === '--help' || args[0] === '-h')) {
    console.log(SUBCOMMAND_HELP[command]);
  } else if (SUBCOMMAND_HELP[command] && (args.includes('--help') || args.includes('-h'))) {
    throw new CliError('--help cannot be combined with other options.', {
      code: 'INVALID_OPTION',
      hint: `Run "onekit ${command} --help" on its own.`,
    });
  } else if (command === 'create') {
    const { appName, template, fullStack } = parseCreateArgs(args);
    const result = await createApp(appName, { template, fullStack });
    console.log(`Created OneKit ${template.toUpperCase()}${fullStack ? ' full-stack' : ''} app: ${result.appPath}`);
  } else if (command === 'build') {
    const { options, flags } = parseCommandArgs(args, {
      valueOptions: ['--cwd', '--out-dir'],
      booleanOptions: ['--minify', '--no-minify'],
      usage: SUBCOMMAND_HELP.build.replace(/^Usage: /, ''),
    });
    if (flags.has('--minify') && flags.has('--no-minify')) {
      throw new CliError('Conflicting options: --minify and --no-minify.', {
        code: 'INVALID_OPTION',
        hint: 'Pass only one of --minify or --no-minify.',
      });
    }
    const { build } = await import('../lib/cli/build.js');
    await build({
      cwd: options['--cwd'],
      output: options['--out-dir'] ?? 'dist',
      minify: !flags.has('--no-minify'),
    });
  } else if (command === 'dev' || command === 'preview' || command === 'test') {
    const { options, forwarded } = parseCommandArgs(args, {
      valueOptions: command === 'preview' ? ['--cwd', '--out-dir'] : ['--cwd'],
      allowForwarded: true,
      commandName: command,
      usage: SUBCOMMAND_HELP[command].replace(/^Usage: /, ''),
    });
    const runner = await import('../lib/cli/run.js');
    const exitCode = command === 'dev'
      ? await runner.runDev(forwarded, { cwd: options['--cwd'] })
      : command === 'preview'
        ? await runner.runPreview(forwarded, { cwd: options['--cwd'], output: options['--out-dir'] ?? 'dist' })
        : await runner.runTest(forwarded, { cwd: options['--cwd'] });
    if (exitCode !== 0) process.exitCode = exitCode;
  } else if (command === 'help' || command === '--help' || command === '-h') {
    if (args.length === 0) {
      printHelp();
    } else if (args.length === 1 && SUBCOMMAND_HELP[args[0]]) {
      console.log(SUBCOMMAND_HELP[args[0]]);
    } else if (args.length === 1) {
      throw unknownCommandError(args[0], COMMANDS);
    } else {
      throw new CliError(`Unexpected argument: ${args[1]}.`, {
        code: 'INVALID_OPTION',
        hint: 'Usage: onekit help [command]',
      });
    }
  } else {
    throw unknownCommandError(command, COMMANDS);
  }
} catch (error) {
  console.error(`OneKit CLI error: ${formatCliError(error)}`);
  process.exitCode = typeof error?.exitCode === 'number' ? error.exitCode : 1;
}
