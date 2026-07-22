import assert from 'node:assert/strict';
import { mkdtemp, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseArgs } from '../src/args.js';
import { inferSourceFormat, titleFromFilePath } from '../src/format.js';
import { createReporter } from '../src/reporter.js';
import { makeIdempotencyKey, makeStateKey, mergeParts } from '../src/state.js';
import { chunk, formatBytes } from '../src/utils.js';
import { mapLimit, partSizeFor, uploadScene } from '../src/upload.js';

test('infers supported source formats from file names', () => {
  assert.equal(inferSourceFormat('/tmp/scene.ply'), 'ply');
  assert.equal(inferSourceFormat('/tmp/scene.sog'), 'sog');
  assert.equal(inferSourceFormat('/tmp/scene.lcc'), 'lcc');
  assert.equal(inferSourceFormat('/tmp/scene.ssog.zip'), 'ssog');
  assert.equal(inferSourceFormat('/tmp/scene.lcc.zip'), 'lcc');
});

test('requires explicit format for ambiguous zip archives', () => {
  assert.throws(
    () => inferSourceFormat('/tmp/scene.zip'),
    /Use --format ssog or --format lcc/
  );
});

test('validates explicit source format', () => {
  assert.equal(inferSourceFormat('/tmp/scene.zip', 'lcc'), 'lcc');
  assert.throws(() => inferSourceFormat('/tmp/scene.zip', 'glb'), /Unsupported format/);
});

test('derives default titles from input filenames', () => {
  assert.equal(titleFromFilePath('/tmp/Big Mirror.lcc'), 'Big Mirror');
  assert.equal(titleFromFilePath('/tmp/scene.ply'), 'scene');
  assert.equal(titleFromFilePath('/tmp/scene.lcc.zip'), 'scene');
  assert.equal(titleFromFilePath('/tmp/scene.ssog.zip'), 'scene');
});

test('parses upload command options', () => {
  const parsed = parseArgs([
    'upload',
    'scene.ply',
    '--title',
    'Garden scan',
    '--format=ply',
    '--concurrency',
    '8'
  ]);

  assert.deepEqual(parsed, {
    command: 'upload',
    file: 'scene.ply',
    options: {
      concurrency: 8,
      format: 'ply',
      title: 'Garden scan'
    }
  });
});

test('rejects removed wait options', () => {
  assert.throws(() => parseArgs(['upload', 'scene.ply', '--wait']), /Unknown option: --wait/);
  assert.throws(() => parseArgs(['upload', 'scene.ply', '--wait-timeout', '60']), /Unknown option: --wait-timeout/);
});

test('state key changes when upload identity changes', () => {
  const fileStat = { mtimeMs: 1234.4, size: 42 };
  const first = makeStateKey({
    baseUrl: 'https://example.test/api',
    description: '',
    filePath: '/tmp/scene.ply',
    fileStat,
    sourceFormat: 'ply',
    title: 'Scene'
  });
  const second = makeStateKey({
    baseUrl: 'https://example.test/api',
    description: '',
    filePath: '/tmp/scene.ply',
    fileStat,
    sourceFormat: 'sog',
    title: 'Scene'
  });

  assert.notEqual(first, second);
  assert.equal(makeIdempotencyKey(first).length, 'supersplat-upload-'.length + 40);
});

test('mergeParts keeps the newest part by part number and sorts output', () => {
  assert.deepEqual(
    mergeParts(
      [{ partNumber: 2, etag: '"old"' }],
      [
        { partNumber: 1, etag: '"one"', size: 10 },
        { partNumber: 2, etag: '"new"', size: 20 }
      ]
    ),
    [
      { partNumber: 1, etag: '"one"', size: 10 },
      { partNumber: 2, etag: '"new"', size: 20 }
    ]
  );
});

test('calculates multipart sizes', () => {
  assert.equal(partSizeFor(100, 40, 1), 40);
  assert.equal(partSizeFor(100, 40, 2), 40);
  assert.equal(partSizeFor(100, 40, 3), 20);
});

test('chunks arrays', () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});

test('mapLimit preserves result order', async () => {
  const seen = [];
  const result = await mapLimit([1, 2, 3], 2, async (value) => {
    seen.push(value);
    return value * 2;
  });

  assert.deepEqual(result, [2, 4, 6]);
  assert.deepEqual(seen, [1, 2, 3]);
});

test('formats bytes for terminal output', () => {
  assert.equal(formatBytes(42), '42 B');
  assert.equal(formatBytes(1024), '1.00 KB');
  assert.equal(formatBytes(12 * 1024 * 1024), '12.0 MB');
});

test('human reporter prints the edit URL when provided', () => {
  let output = '';
  const reporter = createReporter({
    json: false,
    progress: false,
    stderr: {
      isTTY: false,
      write: (chunk) => {
        output += chunk;
      }
    }
  });

  reporter.success({
    editUrl: 'https://superspl.at/scene/a1b2c3d4/edit',
    splat: {
      id: 'a1b2c3d4',
      status: 'processing',
      visibility: 'unlisted',
      viewerUrl: 'https://superspl.at/scene/a1b2c3d4'
    }
  });

  assert.match(output, /Please continue here: "https:\/\/superspl\.at\/scene\/a1b2c3d4\/edit"/);
});

test('uploads a file through the documented multipart flow', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'supersplat-cli-'));
  const previousCacheDir = process.env.SUPERSPLAT_CACHE_DIR;
  process.env.SUPERSPLAT_CACHE_DIR = tmpDir;

  try {
    const filePath = path.join(tmpDir, 'scene.ply');
    await writeFile(filePath, Buffer.from('abcdefghij'));
    const fileStat = await stat(filePath);
    const uploaded = new Map();

    const fetchImpl = async (url, options = {}) => {
      const parsedUrl = new URL(url);

      if (parsedUrl.hostname === 'upload.test') {
        const partNumber = Number(parsedUrl.pathname.split('/').pop());
        uploaded.set(partNumber, await readStream(options.body));
        return new Response('', {
          headers: { etag: `"part-${partNumber}"` },
          status: 200
        });
      }

      if (parsedUrl.pathname.endsWith('/v1/me')) {
        return jsonResponse({
          id: '123',
          username: 'artist'
        });
      }

      if (parsedUrl.pathname.endsWith('/v1/splats/uploads') && options.method === 'POST') {
        const body = JSON.parse(options.body);
        assert.equal('filename' in body, false);
        assert.equal(body.contentLength, 10);
        assert.deepEqual(body.softwareTools, []);
        assert.equal(body.sourceFormat, 'ply');
        assert.equal(body.title, 'scene');
        assert.deepEqual(body.uploadClient, {
          id: 'supersplat-cli-uploader',
          version: '0.1.0'
        });
        assert.equal(options.headers['Idempotency-Key'].startsWith('supersplat-upload-'), true);
        return jsonResponse({
          id: 'upl_0123456789abcdef01234567',
          status: 'created',
          contentLength: 10,
          sourceFormat: 'ply',
          title: 'scene',
          description: '',
          partSize: 4,
          uploadedParts: [],
          expiresAt: '2026-01-01T00:00:00.000Z'
        }, 201);
      }

      if (parsedUrl.pathname.endsWith('/part-upload-urls') && options.method === 'POST') {
        const body = JSON.parse(options.body);
        assert.deepEqual(body.parts, [1, 2, 3]);
        return jsonResponse({
          uploadId: 'upl_0123456789abcdef01234567',
          partSize: 4,
          urls: body.parts.map((partNumber) => ({
            partNumber,
            url: `https://upload.test/parts/${partNumber}`,
            expiresAt: '2026-01-01T00:20:00.000Z'
          }))
        });
      }

      if (parsedUrl.pathname.endsWith('/complete') && options.method === 'POST') {
        const body = JSON.parse(options.body);
        assert.deepEqual(body.parts, [
          { partNumber: 1, etag: '"part-1"' },
          { partNumber: 2, etag: '"part-2"' },
          { partNumber: 3, etag: '"part-3"' }
        ]);
        return jsonResponse({
          uploadId: 'upl_0123456789abcdef01234567',
          status: 'completed',
          splatId: 'a1b2c3d4',
          editUrl: 'https://superspl.at/scene/a1b2c3d4/edit'
        }, 201);
      }

      if (parsedUrl.pathname.endsWith('/v1/splats/a1b2c3d4') && options.method === 'GET') {
        return jsonResponse({
          id: 'a1b2c3d4',
          title: 'scene',
          description: '',
          status: 'processing',
          visibility: 'unlisted',
          format: null,
          size: 0,
          viewerUrl: 'https://superspl.at/scene/a1b2c3d4',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          completedAt: null
        });
      }

      throw new Error(`Unexpected request: ${options.method || 'GET'} ${url}`);
    };

    const result = await uploadScene({
      apiKey: 'test-key',
      baseUrl: 'https://api.test/api/supersplat',
      concurrency: 2,
      fetchImpl,
      filePath,
      fileStat,
      fresh: true,
      reporter: createReporter({
        json: true,
        progress: false,
        stderr: process.stderr
      }),
      sourceFormat: 'ply'
    });

    assert.equal(result.splat.id, 'a1b2c3d4');
    assert.equal(result.splat.status, 'processing');
    assert.equal(result.editUrl, 'https://superspl.at/scene/a1b2c3d4/edit');
    assert.equal(result.uploadId, 'upl_0123456789abcdef01234567');
    assert.equal(result.status, 'completed');
    assert.equal(Buffer.concat([uploaded.get(1), uploaded.get(2), uploaded.get(3)]).toString(), 'abcdefghij');
  } finally {
    if (previousCacheDir === undefined) {
      delete process.env.SUPERSPLAT_CACHE_DIR;
    } else {
      process.env.SUPERSPLAT_CACHE_DIR = previousCacheDir;
    }
  }
});

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

async function readStream(stream) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
