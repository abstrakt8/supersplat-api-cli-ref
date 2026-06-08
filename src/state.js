import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

const stateVersion = 1;

export function makeStateKey({ baseUrl, description, filePath, fileStat, softwareTools = [], sourceFormat, title }) {
  return createHash('sha256')
    .update(JSON.stringify({
      baseUrl,
      description: description || '',
      filePath: path.resolve(filePath),
      mtimeMs: Math.round(fileStat.mtimeMs),
      size: fileStat.size,
      softwareTools,
      sourceFormat,
      title: title || ''
    }))
    .digest('hex');
}

export function makeIdempotencyKey(stateKey) {
  return `supersplat-upload-${stateKey.slice(0, 40)}`;
}

export async function loadUploadState(stateKey) {
  const filePath = stateFilePath(stateKey);

  try {
    const raw = await readFile(filePath, 'utf8');
    const state = JSON.parse(raw);
    return state.version === stateVersion ? state : undefined;
  } catch {
    return undefined;
  }
}

export async function saveUploadState(stateKey, state) {
  const filePath = stateFilePath(stateKey);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify({ version: stateVersion, ...state }, null, 2));
}

export async function clearUploadState(stateKey) {
  await rm(stateFilePath(stateKey), { force: true });
}

export function mergeParts(...partLists) {
  const parts = new Map();

  for (const partList of partLists) {
    for (const part of partList || []) {
      if (part?.partNumber && part?.etag) {
        parts.set(part.partNumber, {
          etag: part.etag,
          partNumber: part.partNumber,
          size: part.size
        });
      }
    }
  }

  return [...parts.values()].sort((a, b) => a.partNumber - b.partNumber);
}

function stateFilePath(stateKey) {
  return path.join(cacheRoot(), 'uploads', `${stateKey}.json`);
}

function cacheRoot() {
  return process.env.SUPERSPLAT_CACHE_DIR || path.join(os.homedir(), '.cache', 'supersplat');
}
