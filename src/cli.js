import { stat } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from './args.js';
import { inferSourceFormat, supportedFormats } from './format.js';
import { createReporter } from './reporter.js';
import { uploadScene } from './upload.js';
import { UserError } from './utils.js';

const defaultBaseUrl = 'https://playcanvas.com/api/supersplat';
const version = '0.1.0';

export async function runCli(argv, streams) {
  const { command, file, options } = parseArgs(argv);

  if (options.version) {
    streams.stdout.write(`${version}\n`);
    return;
  }

  if (!command || options.help) {
    streams.stdout.write(helpText());
    return;
  }

  if (command !== 'upload') {
    throw new UserError(`Unknown command: ${command}`);
  }

  if (!file) {
    throw new UserError('Usage: supersplat upload <file> [options]');
  }

  const apiKey = options.apiKey || process.env.SUPERSPLAT_API_KEY;
  if (!apiKey) {
    throw new UserError('Missing API key. Set SUPERSPLAT_API_KEY or pass --api-key.');
  }

  if (options.insecure) {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  }

  const filePath = path.resolve(file);
  const fileStat = await stat(filePath).catch(() => {
    throw new UserError(`File not found: ${file}`);
  });

  if (!fileStat.isFile()) {
    throw new UserError(`Not a file: ${file}`);
  }

  if (fileStat.size === 0) {
    throw new UserError('Cannot upload an empty file.');
  }

  const sourceFormat = inferSourceFormat(filePath, options.format);
  const reporter = createReporter({
    json: Boolean(options.json),
    progress: !options.noProgress,
    stderr: streams.stderr
  });

  const result = await uploadScene({
    apiKey,
    baseUrl: options.baseUrl || process.env.SUPERSPLAT_BASE_URL || defaultBaseUrl,
    concurrency: options.concurrency || 4,
    description: options.description,
    filePath,
    fileStat,
    fresh: Boolean(options.fresh),
    reporter,
    sourceFormat,
    title: options.title
  });

  if (options.json) {
    streams.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  }
}

export function helpText() {
  return `SuperSplat CLI

Usage:
  supersplat upload <file> [options]

Options:
  --api-key <key>            API key. Defaults to SUPERSPLAT_API_KEY.
  --base-url <url>           API base URL. Defaults to ${defaultBaseUrl}.
  --title <title>            Scene title. Defaults to the input filename without extension.
  --description <text>       Scene description.
  --format <format>          One of: ${supportedFormats.join(', ')}.
  --concurrency <count>      Parallel part uploads. Defaults to 4.
  --fresh                    Ignore saved resume state and start a new upload.
  --json                     Print only machine-readable JSON.
  --no-progress              Disable the progress bar.
  --insecure                 Allow custom HTTPS certificates.
  --help                     Show this help.
  --version                  Show the CLI version.

Examples:
  SUPERSPLAT_API_KEY=sk_... supersplat upload garden-scan.ply
  supersplat upload scan.zip --format ssog --title "Garden scan"
`;
}
