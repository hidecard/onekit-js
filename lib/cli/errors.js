export class CliError extends Error {
  constructor(message, { code = 'CLI_ERROR', hint, command } = {}) {
    super(message);
    this.name = 'CliError';
    this.code = code;
    this.hint = hint;
    this.command = command;
  }
}

export function formatCliError(error) {
  const code = error?.code || 'CLI_ERROR';
  const message = error instanceof Error ? error.message : String(error);
  const lines = [`[${code}] ${message}`];
  if (error?.hint) lines.push(`Hint: ${error.hint}`);
  return lines.join('\n');
}

export function optionError(option, hint) {
  return new CliError(`Missing value for ${option}.`, {
    code: 'INVALID_OPTION',
    hint,
  });
}

export function projectError(message, hint, command) {
  return new CliError(message, { code: 'INVALID_PROJECT', hint, command });
}

export function childProcessError(message, hint, command) {
  return new CliError(message, { code: 'COMMAND_FAILED', hint, command });
}

// Small Levenshtein distance so typo diagnostics can offer a "did you mean"
// suggestion (e.g. --templat -> --template, creat -> create) without pulling
// in a dependency. Inputs are command/option names, so this stays tiny.
function editDistance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length];
}

export function suggestClosest(value, candidates) {
  let best;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    const distance = editDistance(String(value), candidate);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  // Only suggest when the typo is plausibly that candidate; a wild guess
  // for an unrelated flag is worse than no suggestion.
  const threshold = Math.max(1, Math.floor(String(value).length / 3));
  return bestDistance <= threshold ? best : undefined;
}

export function unknownOptionError(option, allowedOptions, usage) {
  const suggestion = suggestClosest(option, allowedOptions);
  const hintParts = [];
  if (suggestion) hintParts.push(`Did you mean "${suggestion}"?`);
  if (usage) hintParts.push(`Usage: ${usage}`);
  return new CliError(`Unknown option: ${option}.`, {
    code: 'INVALID_OPTION',
    hint: hintParts.join(' ') || 'Run "onekit help" to see available options.',
  });
}

export function unknownCommandError(command, commands) {
  const suggestion = suggestClosest(command, commands);
  return new CliError(`Unknown command: ${command}.`, {
    code: 'UNKNOWN_COMMAND',
    hint: suggestion
      ? `Did you mean "${suggestion}"? Run "onekit help" to see available commands.`
      : 'Run "onekit help" to see available commands.',
  });
}
