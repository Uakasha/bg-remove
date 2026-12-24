export interface ChunkPartMeta {
  name: string;
  bytes: number;
  sha256?: string;
}

export interface ChunkManifest {
  file: string;
  totalBytes: number;
  sha256?: string;
  chunkSize: number;
  parts: ChunkPartMeta[];
}

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit
) => Promise<Response>;

export interface FetchRetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  onRetry?: (attempt: number, err: unknown) => void;
}

export interface FetchChunksOptions {
  baseUrl: string;
  manifest: ChunkManifest;
  fetchFn: FetchLike;
  onBytesProgress?: (loadedBytes: number, totalBytes: number) => void;
  concurrency?: number;
  maxAttempts?: number;
  baseDelayMs?: number;
  verifySha256?: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

export function reassembleChunks(
  chunks: readonly Uint8Array[],
  expectedTotalBytes?: number
): Uint8Array {
  let actualTotal = 0;
  for (let i = 0; i < chunks.length; i++) {
    actualTotal += chunks[i].byteLength;
  }

  if (
    typeof expectedTotalBytes === 'number' &&
    expectedTotalBytes >= 0 &&
    actualTotal !== expectedTotalBytes
  ) {
    throw new Error(
      `Chunk reassembly size mismatch: expected ${expectedTotalBytes} bytes, got ${actualTotal} bytes`
    );
  }

  const out = new Uint8Array(actualTotal);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    out.set(chunks[i], offset);
    offset += chunks[i].byteLength;
  }
  return out;
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('WebCrypto subtle SHA-256 unavailable');
  }
  const exactBuffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
  const digest = await subtle.digest('SHA-256', exactBuffer);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i++) {
    hex += view[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export async function fetchWithRetry(
  fetchFn: FetchLike,
  input: RequestInfo | URL,
  init?: RequestInit,
  options: FetchRetryOptions = {}
): Promise<Response> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const baseDelayMs = Math.max(50, options.baseDelayMs ?? 300);

  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetchFn(input, init);
      if (response.ok) {
        return response;
      }
      const err = new Error(`HTTP ${response.status} (${response.statusText || 'Error'})`);
      if (!isRetryableStatus(response.status) || attempt === maxAttempts) {
        throw err;
      }
      lastErr = err;
    } catch (err) {
      lastErr = err;
      if (attempt === maxAttempts) {
        throw err;
      }
    }

    options.onRetry?.(attempt, lastErr);
    const delayMs = baseDelayMs * Math.pow(2, attempt - 1);
    await sleep(delayMs);
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

async function readResponseBytesWithProgress(
  response: Response,
  expectedBytes: number,
  onChunkDelta: (loadedInPart: number) => void
): Promise<Uint8Array> {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const ab = await response.arrayBuffer();
    const bytes = new Uint8Array(ab);
    onChunkDelta(bytes.byteLength);
    return bytes;
  }

  const reader = response.body.getReader();
  const pieces: Uint8Array[] = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      pieces.push(value);
      loaded += value.byteLength;
      onChunkDelta(loaded);
    }
  }

  if (expectedBytes > 0 && loaded !== expectedBytes) {
    throw new Error(`Incomplete chunk read: expected ${expectedBytes} bytes, got ${loaded}`);
  }

  return reassembleChunks(pieces, loaded);
}

export async function fetchAndReassembleChunks(
  options: FetchChunksOptions
): Promise<Uint8Array> {
  const {
    baseUrl,
    manifest,
    fetchFn,
    onBytesProgress,
    concurrency = 3,
    maxAttempts = 3,
    baseDelayMs = 350,
    verifySha256 = true,
  } = options;

  const parts = manifest.parts;
  if (!Array.isArray(parts) || parts.length === 0) {
    throw new Error('Chunk manifest has no parts');
  }

  const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const results = new Array<Uint8Array>(parts.length);
  const loadedPerPart = new Float64Array(parts.length);

  const reportProgress = () => {
    if (!onBytesProgress) return;
    let totalLoaded = 0;
    for (let i = 0; i < loadedPerPart.length; i++) {
      totalLoaded += loadedPerPart[i];
    }
    onBytesProgress(totalLoaded, manifest.totalBytes);
  };

  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, parts.length));

  const runWorker = async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= parts.length) return;

      const part = parts[idx];
      const partUrl = `${cleanBase}${part.name}`;

      let chunkData: Uint8Array | null = null;
      let lastErr: unknown;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        loadedPerPart[idx] = 0;
        reportProgress();

        try {
          const response = await fetchFn(partUrl, { credentials: 'same-origin' });
          if (!response.ok) {
            const httpErr = new Error(`Chunk ${part.name} failed: HTTP ${response.status}`);
            if (!isRetryableStatus(response.status) && attempt === maxAttempts) {
              throw httpErr;
            }
            throw httpErr;
          }

          const bytes = await readResponseBytesWithProgress(
            response,
            part.bytes,
            (loadedInPart) => {
              loadedPerPart[idx] = loadedInPart;
              reportProgress();
            }
          );

          if (part.bytes > 0 && bytes.byteLength !== part.bytes) {
            throw new Error(
              `Chunk ${part.name} size mismatch: expected ${part.bytes}, got ${bytes.byteLength}`
            );
          }

          chunkData = bytes;
          loadedPerPart[idx] = bytes.byteLength;
          reportProgress();
          break;
        } catch (err) {
          lastErr = err;
          if (attempt === maxAttempts) {
            throw err;
          }
          await sleep(baseDelayMs * Math.pow(2, attempt - 1));
        }
      }

      if (!chunkData) {
        throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
      }
      results[idx] = chunkData;
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  const assembled = reassembleChunks(results, manifest.totalBytes);

  if (verifySha256 && manifest.sha256 && globalThis.crypto?.subtle) {
    const actualSha = await computeSha256Hex(assembled);
    if (actualSha !== manifest.sha256) {
      throw new Error(
        `SHA-256 mismatch for ${manifest.file}: expected ${manifest.sha256}, got ${actualSha}`
      );
    }
  }

  return assembled;
}
