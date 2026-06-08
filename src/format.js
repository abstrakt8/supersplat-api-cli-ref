import path from 'node:path';
import { UserError } from './utils.js';

export const supportedFormats = ['ply', 'sog', 'ssog', 'lcc'];
const titleSuffixes = ['.ssog.zip', '.lcc.zip', '.ply', '.sog', '.lcc', '.zip'];

export function inferSourceFormat(filePath, explicitFormat) {
  if (explicitFormat) {
    if (!supportedFormats.includes(explicitFormat)) {
      throw new UserError(`Unsupported format: ${explicitFormat}`);
    }
    return explicitFormat;
  }

  const filename = path.basename(filePath).toLowerCase();

  if (filename.endsWith('.ply')) {
    return 'ply';
  }

  if (filename.endsWith('.sog')) {
    return 'sog';
  }

  if (filename.endsWith('.lcc')) {
    return 'lcc';
  }

  if (filename.endsWith('.ssog.zip')) {
    return 'ssog';
  }

  if (filename.endsWith('.lcc.zip')) {
    return 'lcc';
  }

  if (filename.endsWith('.zip')) {
    throw new UserError(
      'Could not infer archive format for this .zip file. Use --format ssog or --format lcc.'
    );
  }

  throw new UserError(`Could not infer source format from ${path.basename(filePath)}. Use --format.`);
}

export function titleFromFilePath(filePath) {
  const filename = path.basename(filePath);
  const lowerFilename = filename.toLowerCase();

  for (const suffix of titleSuffixes) {
    if (lowerFilename.endsWith(suffix) && filename.length > suffix.length) {
      return filename.slice(0, -suffix.length);
    }
  }

  return path.parse(filename).name || filename;
}
