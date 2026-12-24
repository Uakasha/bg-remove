import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  type ChunkManifest,
  fetchAndReassembleChunks,
  reassembleChunks,
} from './chunkedAssets';

test('reassembleChunks concatenates byte-exact and rejects mismatched sizes', () => {
  const a = new Uint8Array([1, 2, 3]);
  const b = new Uint8Array([4, 5]);
  const joined = reassembleChunks([a, b], 5);
  assert.deepEqual([...joined], [1, 2, 3, 4, 5]);
  assert.throws(() => reassembleChunks([a, b], 6), /size mismatch/);
});

test('fetchAndReassembleChunks retries transient chunk failures and verifies sha256', async () => {
  const payload = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80]);
  const sha256 = crypto.createHash('sha256').update(payload).digest('hex');

  const manifest: ChunkManifest = {
    file: 'demo.bin',
    totalBytes: payload.length,
    sha256,
    chunkSize: 4,
    parts: [
      { name: 'demo.bin.part0', bytes: 4 },
      { name: 'demo.bin.part1', bytes: 4 },
    ],
  };

  const attempts = new Map<string, number>();
  const mockFetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = String(input);
    const count = (attempts.get(url) ?? 0) + 1;
    attempts.set(url, count);
    // Fail part1 on first attempt to verify automatic retry
    if (url.endsWith('part1') && count === 1) {
      return new Response('temporary', { status: 503 });
    }
    const slice = url.endsWith('part0') ? payload.subarray(0, 4) : payload.subarray(4, 8);
    return new Response(Buffer.from(slice), { status: 200 });
  };

  const progressEvents: number[] = [];
  const assembled = await fetchAndReassembleChunks({
    baseUrl: '/models/demo/',
    manifest,
    fetchFn: mockFetch,
    maxAttempts: 3,
    baseDelayMs: 50,
    onBytesProgress: (loaded, total) => {
      progressEvents.push(Math.round((loaded / total) * 100));
    },
  });

  assert.deepEqual([...assembled], [...payload]);
  assert.equal(attempts.get('/models/demo/demo.bin.part1'), 2);
  assert.equal(progressEvents[progressEvents.length - 1], 100);
});

test('self-hosted ORMBG q8 and ORT wasm chunks reassemble byte-exact with sha256 match and <=10MB parts', () => {
  const manifestPaths = [
    path.resolve('public/models/ormbg/onnx/model_q8.onnx.manifest.json'),
    path.resolve('public/ort/ort-wasm-simd-threaded.wasm.manifest.json'),
  ];

  for (const manifestPath of manifestPaths) {
    assert.ok(fs.existsSync(manifestPath), `Missing manifest: ${manifestPath}`);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as ChunkManifest;
    const dir = path.dirname(manifestPath);

    const chunkBuffers = manifest.parts.map((part) => {
      const p = path.join(dir, part.name);
      assert.ok(fs.existsSync(p), `Missing part file: ${p}`);
      const buf = fs.readFileSync(p);
      assert.ok(
        buf.length <= 10 * 1024 * 1024,
        `Chunk ${part.name} exceeds 10MB (${buf.length} bytes)`
      );
      assert.equal(buf.length, part.bytes, `Part byte count mismatch for ${part.name}`);
      if (part.sha256) {
        const partHash = crypto.createHash('sha256').update(buf).digest('hex');
        assert.equal(partHash, part.sha256, `Part SHA-256 mismatch for ${part.name}`);
      }
      return new Uint8Array(buf);
    });

    const reassembled = reassembleChunks(chunkBuffers, manifest.totalBytes);
    const fullHash = crypto.createHash('sha256').update(reassembled).digest('hex');
    assert.equal(fullHash, manifest.sha256, `Reassembled SHA-256 mismatch for ${manifest.file}`);
  }
});
