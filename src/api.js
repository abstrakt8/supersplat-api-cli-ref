import { UserError } from './utils.js';

export class ApiError extends Error {
  constructor(message, { status, body, url }) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
    this.url = url;
  }
}

export function createApiClient({ apiKey, baseUrl, fetchImpl = globalThis.fetch }) {
  if (!fetchImpl) {
    throw new UserError('This CLI requires Node 20 or newer with global fetch support.');
  }

  const apiBaseUrl = normalizeBaseUrl(baseUrl);

  async function requestJson(method, path, { body, headers } = {}) {
    const url = new URL(path.replace(/^\//, ''), `${apiBaseUrl}/`).toString();
    const response = await fetchImpl(url, {
      method,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...headers
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });

    if (response.status === 204) {
      return null;
    }

    const text = await response.text();
    const parsedBody = parseJson(text);

    if (!response.ok) {
      throw new ApiError(errorMessage(parsedBody, response), {
        status: response.status,
        body: parsedBody,
        url
      });
    }

    if (parsedBody === undefined) {
      throw new ApiError(`Expected JSON response from ${url}.`, {
        status: response.status,
        body: text,
        url
      });
    }

    return parsedBody;
  }

  return {
    baseUrl: apiBaseUrl,
    getMe: () => requestJson('GET', '/v1/me'),
    getSplat: (splatId) => requestJson('GET', `/v1/splats/${splatId}`),
    listSplats: ({ limit = 50, skip = 0 } = {}) =>
      requestJson('GET', `/v1/splats?limit=${limit}&skip=${skip}`),
    createUpload: (body, { idempotencyKey }) =>
      requestJson('POST', '/v1/splats/uploads', {
        body,
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined
      }),
    getUpload: (uploadId) => requestJson('GET', `/v1/splats/uploads/${uploadId}`),
    createPartUrls: (uploadId, parts) =>
      requestJson('POST', `/v1/splats/uploads/${uploadId}/part-upload-urls`, {
        body: { parts }
      }),
    completeUpload: (uploadId, parts) =>
      requestJson('POST', `/v1/splats/uploads/${uploadId}/complete`, {
        body: { parts }
      })
  };
}

export function normalizeBaseUrl(baseUrl) {
  if (!baseUrl) {
    throw new UserError('Missing API base URL.');
  }

  return baseUrl.replace(/\/+$/, '');
}

function parseJson(text) {
  if (!text) {
    return undefined;
  }

  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function errorMessage(body, response) {
  if (body && typeof body.error === 'string') {
    return body.error;
  }

  return `${response.status} ${response.statusText}`.trim();
}
