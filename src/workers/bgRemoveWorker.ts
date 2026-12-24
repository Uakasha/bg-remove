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
import { isMobileOrSlowDevice } from '../utils/deviceDetection';
import type { BgRemoveWorkerResponse, QualityMode } from '../types/studio';

const BIREFNET_MODEL = 'onnx-community/BiRefNet_lite-ONNX';
const ORMBG_MODEL = 'onnx-community/ormbg-ONNX';
const MAX_LOADING_PROGRESS = 90;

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

function post(msg: BgRemoveWorkerResponse, transfer: Transferable[] = []) {
  self.postMessage(msg, transfer);
}

async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  retries = 3,
  baseDelay = 350
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt === retries) throw err;
      await new Promise((resolve) =>
        setTimeout(resolve, baseDelay * Math.pow(2, attempt - 1))
      );
    }
  }
  throw lastErr;
}

/**
 * Time-boxed WebGPU detection (~1.5s max) so slow/hanging GPU adapters never delay WASM startup.
 */
async function detectWebGPU(timeoutMs = 1500): Promise<boolean> {
  try {
    const nav = self.navigator as Navigator & {
      gpu?: { requestAdapter: (opts?: Record<string, unknown>) => Promise<unknown | null> };
    };
    if (!nav || !nav.gpu) return false;
    const adapter = await Promise.race([
      nav.gpu.requestAdapter({ powerPreference: 'high-performance' }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
    return Boolean(adapter);
  } catch {
    return false;
  }
}

function makeProgressTracker(modelLabel: string) {
  const fileProgress = new Map<string, { loaded: number; total: number }>();
  let maxPct = 2;

  const emit = (pct: number, statusText: string) => {
    const clamped = Math.min(MAX_LOADING_PROGRESS, Math.max(2, Math.round(pct)));
    maxPct = Math.max(maxPct, clamped);
    post({
      type: 'progress',
      progress: maxPct,
      statusText,
      modelName: modelLabel,
      stage: 'loading',
    });
  };

  return (info: Record<string, unknown>) => {
    const status = String(info.status ?? '');
    const file = String(info.file ?? 'model');

    if (status === 'progress' || status === 'download' || status === 'done') {
      const loaded = Number(info.loaded ?? 0);
      const total = Number(info.total ?? 0);

      if (status === 'done') {
        const existing = fileProgress.get(file);
        if (existing && existing.total > 0) {
          fileProgress.set(file, { loaded: existing.total, total: existing.total });
        } else if (total > 0) {
          fileProgress.set(file, { loaded: total, total });
        }
      } else if (total > 0) {
        fileProgress.set(file, { loaded: Math.min(loaded, total), total });
      }

      let sumLoaded = 0;
      let sumTotal = 0;
      for (const entry of fileProgress.values()) {
        sumLoaded += entry.loaded;
        sumTotal += entry.total;
      }

      let pct: number;
      if (sumTotal >= 100_000) {
        // Real ONNX weight bytes: map 0..100% of bytes strictly into 5%..90%
        const byteRatio = Math.min(1, Math.max(0, sumLoaded / sumTotal));
        pct = 5 + byteRatio * 85;
      } else if (sumTotal > 0) {
        const metaRatio = Math.min(1, Math.max(0, sumLoaded / sumTotal));
        pct = 2 + metaRatio * 3;
      } else {
        const fallbackRaw = Math.min(100, Math.max(0, Number(info.progress ?? 0)));
        pct = 2 + fallbackRaw * 0.08;
      }

      emit(pct, `${modelLabel} load ho raha hai...`);
    } else if (status === 'initiate') {
      emit(2, `${modelLabel} tayyar ho raha hai...`);
    } else if (status === 'ready') {
      emit(Math.max(maxPct, MAX_LOADING_PROGRESS), `${modelLabel} warm up ho raha hai...`);
    }
  };
}

function configureWorkerEnv(bench?: BenchOptions) {
  const origin =
    typeof self.location !== 'undefined' && self.location.origin
      ? self.location.origin
      : '';

  env.allowLocalModels = false;
  env.allowRemoteModels = true;
  env.remoteHost = `${origin}/hf/`;
  env.useBrowserCache = true;

  if (!fetchPatched) {
    fetchPatched = true;
    env.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      let lastErr: unknown;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const res = await baseFetch(input, {
            ...init,
            referrerPolicy: 'no-referrer',
          });
          if (res.ok) return res;
          if (
            attempt === 3 ||
            (res.status !== 408 && res.status !== 429 && res.status < 500)
          ) {
            return res;
          }
        } catch (err) {
          lastErr = err;
          if (attempt === 3) throw err;
        }
        await new Promise((r) =>
          setTimeout(r, 300 * Math.pow(2, attempt - 1))
        );
      }
      throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
    };
  }

  const onnxEnv = env.backends?.onnx;
  if (!onnxEnv?.wasm) return;

  const prefix = `${origin}/ort/`;
  const ua = typeof self.navigator !== 'undefined' ? self.navigator.userAgent : '';
  const isSafariBelow26 =
    /Safari\//.test(ua) &&
    !/Chrome\/|Chromium\/|Edg\//.test(ua) &&
    Number((ua.match(/Version\/(\d+)/) || [])[1] || 99) < 26;
  const suffix = isSafariBelow26 && !('gpu' in self.navigator) ? '' : '.asyncify';

  onnxEnv.wasm.wasmPaths = {
    mjs: `${prefix}ort-wasm-simd-threaded${suffix}.mjs`,
    wasm: `${prefix}ort-wasm-simd-threaded${suffix}.wasm`,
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

async function loadSpecificModel(
  modelId: string,
  backend: 'webgpu' | 'wasm',
  label: string,
  bench?: BenchOptions
): Promise<LoadedEngine> {
  configureWorkerEnv(bench);

  const progress_callback = makeProgressTracker(label);

  const processor = await retryWithBackoff(
    () =>
      AutoProcessor.from_pretrained(modelId, {
        progress_callback,
      }),
    3,
    350
  );

  const chosenDtype =
    backend === 'webgpu' ? 'fp16' : bench?.dtype || 'q8';

  const modelOptions: Record<string, unknown> = {
    progress_callback,
    device: backend,
    dtype: chosenDtype,
  };

  const model = await retryWithBackoff(
    () => AutoModel.from_pretrained(modelId, modelOptions),
    3,
    450
  );

  const engine: LoadedEngine = {
    modelId,
    modelName: label,
    backend,
    dtype: chosenDtype,
    model,
    processor,
  };

  post({
    type: 'progress',
    progress: MAX_LOADING_PROGRESS,
    statusText: `${label} warm up ho raha hai...`,
    modelName: label,
    stage: 'loading',
  });

  await warmupEngine(engine);
  return engine;
}

async function getEngine(
  bench?: BenchOptions,
  forceOrmbg = false
): Promise<LoadedEngine> {
  const mustUseOrmbg = Boolean(forceOrmbg) || isMobileOrSlowDevice();

  if (cachedEngine) {
    if (!mustUseOrmbg || cachedEngine.modelId === ORMBG_MODEL) {
      return cachedEngine;
    }
    cachedEngine = null;
  }
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    const hasWebGPU = mustUseOrmbg ? false : await detectWebGPU(1500);

    if (hasWebGPU && !mustUseOrmbg) {
      try {
        post({
          type: 'progress',
          progress: 2,
          statusText: 'BiRefNet Lite load ho raha hai...',
          modelName: 'BiRefNet Lite',
          stage: 'loading',
        });
        const engine = await loadSpecificModel(
          BIREFNET_MODEL,
          'webgpu',
          'BiRefNet Lite',
          bench
        );
        cachedEngine = engine;
        post({
          type: 'ready',
          modelName: engine.modelName,
          backend: engine.backend,
          diagnostics: readDiagnostics(engine.dtype),
        });
        return engine;
      } catch (webgpuErr) {
        console.warn(
          'BiRefNet_lite WebGPU failed, falling back to ORMBG WASM:',
          webgpuErr
        );
        post({
          type: 'progress',
          progress: 4,
          statusText: 'Tez model par switch ho raha hai…',
          modelName: 'ORMBG',
          stage: 'loading',
        });
      }
    }

    const engine = await loadSpecificModel(
      ORMBG_MODEL,
      'wasm',
      'ORMBG',
      bench
    );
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
      await getEngine(data.bench, data.forceOrmbg);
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
    let engine = await getEngine(data.bench, data.forceOrmbg);
    if (!wasReady) {
      startTime = performance.now();
    }

    try {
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
    } catch (inferErr) {
      if (engine.modelId === BIREFNET_MODEL) {
        console.warn('BiRefNet inference failed, retrying with ORMBG:', inferErr);
        post({
          type: 'progress',
          progress: 10,
          statusText: 'Tez model par switch ho raha hai…',
          modelName: 'ORMBG',
          stage: 'loading',
        });
        cachedEngine = null;
        loadPromise = null;
        engine = await loadSpecificModel(
          ORMBG_MODEL,
          'wasm',
          'ORMBG',
          data.bench
        );
        cachedEngine = engine;
        post({
          type: 'ready',
          modelName: engine.modelName,
          backend: engine.backend,
          diagnostics: readDiagnostics(engine.dtype),
        });
        const fallbackStart = performance.now();
        const fallbackResult = await runInferenceWithEngine(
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
            ...fallbackResult,
            elapsedMs: Math.round(performance.now() - fallbackStart),
          },
          [fallbackResult.rgbaBuffer]
        );
      } else {
        throw inferErr;
      }
    }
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
