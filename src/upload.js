import { createReadStream } from 'node:fs';
import { Transform } from 'node:stream';
import { ApiError, createApiClient } from './api.js';
import { titleFromFilePath } from './format.js';
import {
  clearUploadState,
  loadUploadState,
  makeIdempotencyKey,
  makeStateKey,
  mergeParts,
  saveUploadState
} from './state.js';
import { UserError, chunk } from './utils.js';

const softwareTools = [];
const uploadClient = {
  id: 'supersplat-cli-uploader',
  version: '0.1.0'
};

export async function uploadScene({
  apiKey,
  baseUrl,
  concurrency,
  description,
  fetchImpl,
  filePath,
  fileStat,
  fresh,
  reporter,
  sourceFormat,
  title
}) {
  const client = createApiClient({ apiKey, baseUrl, fetchImpl });
  const uploadFetch = fetchImpl || globalThis.fetch;
  const me = await client.getMe();
  reporter.account(me);

  const uploadTitle = title ?? titleFromFilePath(filePath);

  reporter.file({ filePath, size: fileStat.size, sourceFormat });

  const stateKey = makeStateKey({
    baseUrl: client.baseUrl,
    description,
    filePath,
    fileStat,
    softwareTools,
    sourceFormat,
    title: uploadTitle
  });
  const idempotencyKey = makeIdempotencyKey(stateKey);
  const savedState = fresh ? undefined : await loadUploadState(stateKey);

  const { session, localParts } = await getOrCreateSession({
    client,
    description,
    filePath,
    fileStat,
    idempotencyKey,
    reporter,
    savedState,
    sourceFormat,
    softwareTools,
    stateKey,
    title: uploadTitle
  });

  const totalParts = Math.ceil(fileStat.size / session.partSize);
  const completedParts = mergeParts(localParts, session.uploadedParts);
  const completedPartNumbers = new Set(completedParts.map((part) => part.partNumber));
  const missingPartNumbers = [];

  for (let partNumber = 1; partNumber <= totalParts; partNumber += 1) {
    if (!completedPartNumbers.has(partNumber)) {
      missingPartNumbers.push(partNumber);
    }
  }

  reporter.step(
    missingPartNumbers.length === 0
      ? 'All parts already uploaded. Finalizing upload...'
      : `Uploading ${missingPartNumbers.length} of ${totalParts} parts...`
  );

  const uploadedBytes = completedParts.reduce((sum, part) => sum + (part.size || partSizeFor(fileStat.size, session.partSize, part.partNumber)), 0);
  const progress = reporter.progress({
    totalBytes: fileStat.size,
    totalParts,
    uploadedBytes: Math.min(uploadedBytes, fileStat.size)
  });

  const allParts = new Map(completedParts.map((part) => [part.partNumber, part]));

  for (const partBatch of chunk(missingPartNumbers, 100)) {
    const signedUrls = await client.createPartUrls(session.id, partBatch);
    await mapLimit(signedUrls.urls, concurrency, async (signedUrl) => {
      const part = await uploadPart({
        filePath,
        fileSize: fileStat.size,
        fetchImpl: uploadFetch,
        partNumber: signedUrl.partNumber,
        partSize: signedUrls.partSize,
        progress,
        url: signedUrl.url
      });

      allParts.set(part.partNumber, part);
      await saveUploadState(stateKey, {
        createdAt: savedState?.createdAt || new Date().toISOString(),
        description: description || '',
        filePath,
        idempotencyKey,
        parts: [...allParts.values()].sort((a, b) => a.partNumber - b.partNumber),
        softwareTools,
        sourceFormat,
        title: title || '',
        uploadId: session.id
      });
    });
  }

  progress.finish();
  reporter.step('Finalizing upload...');

  const parts = [...allParts.values()]
    .sort((a, b) => a.partNumber - b.partNumber)
    .map(({ partNumber, etag }) => ({ partNumber, etag }));

  if (parts.length !== totalParts) {
    throw new UserError(`Upload is incomplete. Expected ${totalParts} parts, got ${parts.length}.`);
  }

  const completed = await client.completeUpload(session.id, parts);
  const splat = await client.getSplat(completed.splatId);
  await clearUploadState(stateKey);

  reporter.success({ editUrl: completed.editUrl, splat });

  return {
    editUrl: completed.editUrl,
    status: completed.status,
    splat,
    uploadId: completed.uploadId
  };
}

async function getOrCreateSession({
  client,
  description,
  filePath,
  fileStat,
  idempotencyKey,
  reporter,
  savedState,
  softwareTools,
  sourceFormat,
  stateKey,
  title
}) {
  if (savedState?.uploadId) {
    try {
      const session = await client.getUpload(savedState.uploadId);
      if (['created', 'uploading', 'processing', 'completed'].includes(session.status)) {
        reporter.step(`Resuming ${session.status} upload session...`);
        return {
          session,
          localParts: savedState.parts || []
        };
      }

      reporter.note(`Previous upload is ${session.status}; creating a new session.`);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) {
        throw error;
      }
      reporter.note('Previous upload session was not found; creating a new session.');
    }
  }

  reporter.step('Creating upload session...');

  const body = {
    contentLength: fileStat.size,
    softwareTools,
    title,
    sourceFormat,
    uploadClient
  };

  if (description) {
    body.description = description;
  }

  const session = await client.createUpload(body, { idempotencyKey });
  await saveUploadState(stateKey, {
    createdAt: new Date().toISOString(),
    description: description || '',
    filePath,
    idempotencyKey,
    parts: session.uploadedParts || [],
    softwareTools,
    sourceFormat,
    title: title || '',
    uploadId: session.id
  });

  return {
    session,
    localParts: session.uploadedParts || []
  };
}

async function uploadPart({ fetchImpl, filePath, fileSize, partNumber, partSize, progress, url }) {
  const start = (partNumber - 1) * partSize;
  const end = Math.min(start + partSize, fileSize) - 1;
  const size = end - start + 1;
  const stream = createReadStream(filePath, { start, end }).pipe(new ProgressStream((bytes) => {
    progress.addBytes(bytes);
  }));

  const response = await fetchImpl(url, {
    body: stream,
    duplex: 'half',
    headers: {
      'Content-Length': String(size)
    },
    method: 'PUT'
  });

  if (!response.ok) {
    throw new UserError(`Part ${partNumber} upload failed: ${response.status} ${response.statusText}`.trim());
  }

  const etag = response.headers.get('etag');
  if (!etag) {
    throw new UserError(`Part ${partNumber} upload did not return an ETag.`);
  }

  return { etag, partNumber, size };
}

export function partSizeFor(fileSize, partSize, partNumber) {
  const start = (partNumber - 1) * partSize;
  return Math.max(Math.min(partSize, fileSize - start), 0);
}

export async function mapLimit(items, limit, callback) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await callback(items[index], index);
    }
  }

  const workerCount = Math.min(Math.max(limit, 1), items.length);
  await Promise.all(Array.from({ length: workerCount }, worker));
  return results;
}

class ProgressStream extends Transform {
  constructor(onBytes) {
    super();
    this.onBytes = onBytes;
  }

  _transform(chunk, encoding, callback) {
    this.onBytes(chunk.length);
    callback(null, chunk);
  }
}
