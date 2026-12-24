/// <reference lib="webworker" />
import {
  AutoModel,
  AutoProcessor,
  env,
  RawImage,
} from '@huggingface/transformers';
import {
  applyAlphaMattingAndDecontaminate,
  upsampleAndRefineMaskGuided,
} from '../utils/alphaMatting';
import {
  type ChunkManifest,
  fetchAndReassembleChunks,
  fetchWithRetry,
} from '../utils/chunkedAssets';
import type { BgRemoveWorkerResponse, QualityMode } from '../types/studio';

const ORMBG_MODEL_ID = 'ormbg';
const MAX_LOADING_PROGRESS = 90;

const EXPECTED_MODEL_BYTES = 44_315_205;
const EXPECTED_WASM_BYTES = 14_264_838;

type BenchOptions = {
  dtype?: string;
  numThreads?: number;
  simd?: boolean | 'relaxed';
};

type WorkerRequest =
  | { type: 'preload'; forceOrmbg?: boolean; bench?: BenchOptions }
  | {
      type: 'remove-bg';
      rgbaBuffer: ArrayBuffer;
      width: number;
      height: number;
      fullRgbaBuffer?: ArrayBuffer;
      fullWidth?: number;
      fullHeight?: number;
      qualityMode?: QualityMode;
      forceOrmbg?: boolean;
      bench?: BenchOptions;
    };

interface LoadedEngine {
  modelId: string;
  modelName: string;
  backend: 'webgpu' | 'wasm';
  dtype: string;
  model: Awaited<ReturnType<typeof AutoModel.from_pretrained>>;
  processor: Awaited<ReturnType<typeof AutoProcessor.from_pretrained>>;
}

let cachedEngine: LoadedEngine | null = null;
let loadPromise: Promise<LoadedEngine> | null = null;

const baseFetch = globalThis.fetch.bind(globalThis);
let fetchPatched = false;
let wasmBinaryCachePromise: Promise<Uint8Array> | null = null;

const downloadState = {
  modelLoaded: 0,
  modelTotal: EXPECTED_MODEL_BYTES,
  wasmLoaded: 0,
  wasmTotal: EXPECTED_WASM_BYTES,
  maxPct: 2,
};

function post(msg: BgRemoveWorkerResponse, transfer: Transferable[] = []) {
  self.postMessage(msg, transfer);
}

function emitDownloadProgress(pct: number, statusText: string) {
  const clamped = Math.min(MAX_LOADING_PROGRESS, Math.max(2, Math.round(pct)));
  downloadState.maxPct = Math.max(downloadState.maxPct, clamped);
  post({
    type: 'progress',
    progress: downloadState.maxPct,
    statusText,
    modelName: 'ORMBG',
    stage: 'loading',
  });
}

function reportStreamBytes(
  kind: 'model' | 'wasm',
  loaded: number,
  total: number
) {
  if (kind === 'model') {
    downloadState.modelLoaded = Math.min(total, loaded);
    if (total > 0) downloadState.modelTotal = total;
  } else {
    downloadState.wasmLoaded = Math.min(total, loaded);
    if (total > 0) downloadState.wasmTotal = total;
  }

  const combinedTotal = Math.max(
    1,
    downloadState.modelTotal + downloadState.wasmTotal
  );
  const combinedLoaded =
    downloadState.modelLoaded + downloadState.wasmLoaded;
  const ratio = Math.min(1, Math.max(0, combinedLoaded / combinedTotal));
  // Real byte download maps strictly into 4%..89%, reserving 90% for compile+warmup
  const pct = 4 + ratio * 85;
  emitDownloadProgress(
    pct,
    kind === 'wasm'
      ? 'AI runtime load ho raha hai...'
      : 'ORMBG model load ho raha hai...'
  );
}

async function fetchManifestAndAssemble(
  manifestUrl: string,
  partsBaseUrl: string,
  kind: 'model' | 'wasm'
): Promise<Uint8Array> {
  const manifestRes = await fetchWithRetry(
    baseFetch,
    manifestUrl,
    { credentials: 'same-origin' },
    { maxAttempts: 3, baseDelayMs: 300 }
  );
  const manifest = (await manifestRes.json()) as ChunkManifest;

  return fetchAndReassembleChunks({
    baseUrl: partsBaseUrl,
    manifest,
    fetchFn: baseFetch,
    concurrency: kind === 'model' ? 3 : 2,
    maxAttempts: 3,
    baseDelayMs: 350,
    verifySha256: true,
    onBytesProgress: (loaded, total) => reportStreamBytes(kind, loaded, total),
  });
}

function getInputUrlString(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function makeResponseFromBytes(
  bytes: Uint8Array,
  contentType: string
): Response {
  const exactBuffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
  return new Response(exactBuffer, {
    status: 200,
    statusText: 'OK',
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(bytes.byteLength),
    },
  });
}

function loadWasmBinarySelfHosted(origin: string): Promise<Uint8Array> {
  if (!wasmBinaryCachePromise) {
    wasmBinaryCachePromise = fetchManifestAndAssemble(
      `${origin}/ort/ort-wasm-simd-threaded.wasm.manifest.json`,
      `${origin}/ort/`,
      'wasm'
    ).catch((err) => {
      wasmBinaryCachePromise = null;
      throw err;
    });
  }
  return wasmBinaryCachePromise;
}

function makeProgressTracker(modelLabel: string) {
  return (info: Record<string, unknown>) => {
    const status = String(info.status ?? '');
    if (status === 'initiate') {
      emitDownloadProgress(downloadState.maxPct, `${modelLabel} tayyar ho raha hai...`);
    } else if (status === 'ready') {
      emitDownloadProgress(
        Math.max(downloadState.maxPct, MAX_LOADING_PROGRESS),
        `${modelLabel} warm up ho raha hai...`
      );
    }
  };
}

function configureSelfHostedEnv(bench?: BenchOptions) {
  const origin =
    typeof self.location !== 'undefined' && self.location.origin
      ? self.location.origin
      : '';

  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = '/models/';
  env.remoteHost = `${origin}/models/`;
  env.useBrowserCache = true;

  if (!fetchPatched) {
    fetchPatched = true;

    const customSameOriginFetch = async (
      input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> => {
      const rawUrl = getInputUrlString(input);
      const parsed = new URL(rawUrl, origin || 'http://localhost');

      if (
        origin &&
        parsed.protocol !== 'blob:' &&
        parsed.protocol !== 'data:' &&
        parsed.origin !== origin
      ) {
        throw new Error(`Blocked external network request: ${parsed.href}`);
      }

      if (
        parsed.pathname.endsWith('/models/ormbg/onnx/model_quantized.onnx') ||
        parsed.pathname.endsWith('/models/ormbg/onnx/model_q8.onnx')
      ) {
        const assembled = await fetchManifestAndAssemble(
          `${origin}/models/ormbg/onnx/model_q8.onnx.manifest.json`,
          `${origin}/models/ormbg/onnx/`,
          'model'
        );
        return makeResponseFromBytes(assembled, 'application/octet-stream');
      }

      if (parsed.pathname.endsWith('/ort/ort-wasm-simd-threaded.wasm')) {
        const assembled = await loadWasmBinarySelfHosted(origin);
        return makeResponseFromBytes(assembled, 'application/wasm');
      }

      return fetchWithRetry(
        baseFetch,
        input,
        { ...init, credentials: 'same-origin' },
        { maxAttempts: 3, baseDelayMs: 250 }
      );
    };

    env.fetch = customSameOriginFetch;

    // Also guard direct ORT sub-fetches inside the worker so chunks/same-origin
    // policy apply even if Emscripten calls globalThis.fetch directly.
    globalThis.fetch = customSameOriginFetch as typeof fetch;
  }

  const onnxEnv = env.backends?.onnx;
  if (!onnxEnv?.wasm) return;

  onnxEnv.wasm.wasmPaths = {
    mjs: `${origin}/ort/ort-wasm-simd-threaded.mjs`,
    wasm: `${origin}/ort/ort-wasm-simd-threaded.wasm`,
  };
  onnxEnv.wasm.simd = bench?.simd ?? true;
  const cores =
    typeof self.navigator !== 'undefined'
      ? self.navigator.hardwareConcurrency || 4
      : 4;
  onnxEnv.wasm.numThreads = bench?.numThreads ?? Math.min(cores, 8);
  onnxEnv.wasm.proxy = false;
}

function readDiagnostics(dtype: string) {
  const onnxWasm = env.backends?.onnx?.wasm;
  return {
    crossOriginIsolated: Boolean(self.crossOriginIsolated),
    hardwareConcurrency: self.navigator?.hardwareConcurrency || 1,
    numThreads: Number(onnxWasm?.numThreads ?? 1),
    simd: onnxWasm?.simd ?? false,
    dtype,
  };
}

async function warmupEngine(engine: LoadedEngine): Promise<void> {
  const tinyRgba = new Uint8ClampedArray(64 * 64 * 4);
  tinyRgba.fill(128);
  const tinyImg = new RawImage(tinyRgba, 64, 64, 4).rgb();
  const processorFn = engine.processor as unknown as (
    image: RawImage
  ) => Promise<Record<string, unknown>>;
  const { pixel_values } = await processorFn(tinyImg);
  const modelFn = engine.model as unknown as (
    inputs: Record<string, unknown>
  ) => Promise<Record<string, unknown>>;
  await modelFn({ pixel_values });
}

async function loadSelfHostedOrmbg(bench?: BenchOptions): Promise<LoadedEngine> {
  configureSelfHostedEnv(bench);
  downloadState.modelLoaded = 0;
  downloadState.wasmLoaded = 0;
  downloadState.maxPct = 2;

  const progress_callback = makeProgressTracker('ORMBG');

  const processor = await AutoProcessor.from_pretrained(ORMBG_MODEL_ID, {
    local_files_only: true,
    progress_callback,
  });

  const chosenDtype = (bench?.dtype || 'q8') as 'q8' | 'fp32' | 'fp16' | 'int8' | 'uint8' | 'q4';

  const model = await AutoModel.from_pretrained(ORMBG_MODEL_ID, {
    local_files_only: true,
    progress_callback,
    device: 'wasm',
    dtype: chosenDtype,
  });

  const engine: LoadedEngine = {
    modelId: ORMBG_MODEL_ID,
    modelName: 'ORMBG',
    backend: 'wasm',
    dtype: chosenDtype,
    model,
    processor,
  };

  emitDownloadProgress(MAX_LOADING_PROGRESS, 'ORMBG warm up ho raha hai...');
  await warmupEngine(engine);
  return engine;
}

async function getEngine(bench?: BenchOptions): Promise<LoadedEngine> {
  if (cachedEngine) return cachedEngine;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    emitDownloadProgress(2, 'ORMBG model tayyar ho raha hai...');
    const engine = await loadSelfHostedOrmbg(bench);
    cachedEngine = engine;
    post({
      type: 'ready',
      modelName: engine.modelName,
      backend: engine.backend,
      diagnostics: readDiagnostics(engine.dtype),
    });
    return engine;
  })().catch((err) => {
    loadPromise = null;
    throw err;
  });

  return loadPromise;
}

/**
 * Extracts a normalized 0-255 single-channel alpha mask from BiRefNet or ORMBG output tensors.
 */
function extractAlphaMaskFromOutput(
  tensorData: Float32Array | Uint8Array | Uint8ClampedArray | Int32Array | unknown,
  dims: readonly number[]
): { mask: Uint8ClampedArray; width: number; height: number } {
  const height = dims[dims.length - 2] ?? 1024;
  const width = dims[dims.length - 1] ?? 1024;
  const count = width * height;
  const arr = tensorData as ArrayLike<number>;

  let min = Infinity;
  let max = -Infinity;
  const sampleStep = Math.max(1, Math.floor(count / 2000));
  for (let i = 0; i < count; i += sampleStep) {
    const v = Number(arr[i]);
    if (v < min) min = v;
    if (v > max) max = v;
  }

  const mask = new Uint8ClampedArray(count);
  const looksLikeLogits = min < -0.05 || (max > 1.25 && max <= 30 && min < 0.5);
  const alreadyByteRange = max > 30;

  if (alreadyByteRange) {
    for (let i = 0; i < count; i++) {
      const v = Number(arr[i]);
      mask[i] = v < 0 ? 0 : v > 255 ? 255 : (v + 0.5) | 0;
    }
  } else if (looksLikeLogits) {
    for (let i = 0; i < count; i++) {
      const logit = Number(arr[i]);
      const sig = 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, logit))));
      mask[i] = (sig * 255 + 0.5) | 0;
    }
  } else {
    const span = max - min;
    if (span > 0.01 && (min > 0.02 || max < 0.98)) {
      const invSpan = 255 / span;
      for (let i = 0; i < count; i++) {
        const val = ((Number(arr[i]) - min) * invSpan + 0.5) | 0;
        mask[i] = val < 0 ? 0 : val > 255 ? 255 : val;
      }
    } else {
      for (let i = 0; i < count; i++) {
        const val = (Number(arr[i]) * 255 + 0.5) | 0;
        mask[i] = val < 0 ? 0 : val > 255 ? 255 : val;
      }
    }
  }

  return { mask, width, height };
}

async function runInferenceWithEngine(
  engine: LoadedEngine,
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  fullRgba: Uint8ClampedArray,
  fullWidth: number,
  fullHeight: number,
  qualityMode: QualityMode
) {
  const t0 = performance.now();
  const inputImage = new RawImage(rgba, width, height, 4);
  const rgbImage = inputImage.rgb();
  const tRgb = performance.now();

  post({
    type: 'progress',
    progress: 55,
    statusText: 'AI background pehchan raha hai...',
    modelName: engine.modelName,
    stage: 'inferring',
  });

  const processorFn = engine.processor as unknown as (
    image: RawImage
  ) => Promise<Record<string, unknown>>;
  const { pixel_values } = await processorFn(rgbImage);
  const tProc = performance.now();

  const modelFn = engine.model as unknown as (
    inputs: Record<string, unknown>
  ) => Promise<Record<string, { data: unknown; dims: readonly number[] }>>;
  const output = await modelFn({ pixel_values });
  const tModel = performance.now();

  const outputTensor =
    output.output ??
    output.alphas ??
    output.logits ??
    Object.values(output)[0];

  if (!outputTensor || !outputTensor.data || !outputTensor.dims) {
    throw new Error('Model se mask output nahi mila.');
  }

  post({
    type: 'progress',
    progress: 86,
    statusText: 'Full-HD edges aur green spill saaf ho raha hai...',
    modelName: engine.modelName,
    stage: 'matting',
  });

  const tExtractStart = performance.now();
  const { mask: rawMask, width: maskW, height: maskH } = extractAlphaMaskFromOutput(
    outputTensor.data,
    outputTensor.dims
  );
  const tExtractEnd = performance.now();

  // Edge-aware joint bilateral mask refinement guided by original full-res photo
  const refinedMask = upsampleAndRefineMaskGuided(
    fullRgba,
    rawMask,
    maskW,
    maskH,
    fullWidth,
    fullHeight,
    { sigmaColor: 22 }
  );
  const tRefineEnd = performance.now();

  const finalRgba = applyAlphaMattingAndDecontaminate(
    fullRgba,
    refinedMask,
    fullWidth,
    fullHeight,
    {
      lowThreshold: 20,
      highThreshold: 248,
      erodePasses: 1,
      featherPasses: 1,
      decontaminateStrength: 0.92,
      despillStrength: 0.96,
    }
  );
  const tMatEnd = performance.now();

  const diag = readDiagnostics(engine.dtype);

  return {
    rgbaBuffer: finalRgba.buffer.slice(
      finalRgba.byteOffset,
      finalRgba.byteOffset + finalRgba.byteLength
    ) as ArrayBuffer,
    width: fullWidth,
    height: fullHeight,
    modelUsed: engine.modelName,
    backend: engine.backend,
    profile: {
      rawToRgbMs: Math.round(tRgb - t0),
      processorMs: Math.round(tProc - tRgb),
      modelMs: Math.round(tModel - tProc),
      extractMaskMs: Math.round(tExtractEnd - tExtractStart),
      refineMaskMs: Math.round(tRefineEnd - tExtractEnd),
      mattingMs: Math.round(tMatEnd - tRefineEnd),
      workerTotalMs: Math.round(tMatEnd - t0),
      inputWidth: width,
      inputHeight: height,
      fullWidth,
      fullHeight,
      maskWidth: maskW,
      maskHeight: maskH,
      qualityMode,
      numThreads: diag.numThreads,
      simd: diag.simd,
      crossOriginIsolated: diag.crossOriginIsolated,
      dtype: engine.dtype,
    },
  };
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const data = event.data;
  if (!data) return;

  if (data.type === 'preload') {
    try {
      await getEngine(data.bench);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      post({
        type: 'error',
        isPreload: true,
        message: 'AI model preload nahi ho saka.',
        detail: rawMsg,
      });
    }
    return;
  }

  if (data.type !== 'remove-bg') return;

  const rgba = new Uint8ClampedArray(data.rgbaBuffer);
  const fullRgba = data.fullRgbaBuffer
    ? new Uint8ClampedArray(data.fullRgbaBuffer)
    : rgba;
  const fullWidth = data.fullWidth ?? data.width;
  const fullHeight = data.fullHeight ?? data.height;
  const qualityMode: QualityMode = data.qualityMode ?? 'hd';

  let startTime = performance.now();

  try {
    const wasReady = Boolean(cachedEngine);
    const engine = await getEngine(data.bench);
    if (!wasReady) {
      startTime = performance.now();
    }

    const result = await runInferenceWithEngine(
      engine,
      rgba,
      data.width,
      data.height,
      fullRgba,
      fullWidth,
      fullHeight,
      qualityMode
    );
    post(
      {
        type: 'result',
        ...result,
        elapsedMs: Math.round(performance.now() - startTime),
      },
      [result.rgbaBuffer]
    );
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    post({
      type: 'error',
      message:
        'AI model load ya run nahi ho saka. Internet connection check karein aur "Dobara Koshish Karein" dabayein.',
      detail: rawMsg,
    });
  }
};
