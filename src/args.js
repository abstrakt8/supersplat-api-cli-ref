import { parsePositiveInteger, UserError } from './utils.js';

const optionsWithValues = new Set([
  '--api-key',
  '--base-url',
  '--title',
  '--description',
  '--format',
  '--concurrency'
]);

const booleanOptions = new Set([
  '--fresh',
  '--help',
  '--insecure',
  '--json',
  '--no-progress',
  '--version'
]);

export function parseArgs(argv) {
  const args = [...argv];
  const options = {};
  const positionals = [];

  while (args.length > 0) {
    const arg = args.shift();

    if (arg === '--') {
      positionals.push(...args);
      break;
    }

    if (arg.startsWith('--')) {
      const [name, inlineValue] = arg.split(/=(.*)/s, 2);

      if (optionsWithValues.has(name)) {
        const value = inlineValue ?? args.shift();
        if (!value) {
          throw new UserError(`${name} requires a value.`);
        }
        options[toCamelCase(name)] = value;
        continue;
      }

      if (booleanOptions.has(name)) {
        options[toCamelCase(name)] = true;
        continue;
      }

      throw new UserError(`Unknown option: ${name}`);
    }

    positionals.push(arg);
  }

  const command = positionals.shift();
  const file = positionals.shift();

  if (positionals.length > 0) {
    throw new UserError(`Unexpected argument: ${positionals[0]}`);
  }

  if (options.concurrency !== undefined) {
    options.concurrency = parsePositiveInteger(options.concurrency, '--concurrency');
  }

  return { command, file, options };
}

function toCamelCase(name) {
  return name
    .slice(2)
    .replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}
