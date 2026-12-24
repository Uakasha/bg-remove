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

const MODNET_MODEL = 'Xenova/modnet';
const ORMBG_MODEL = 'onnx-community/ormbg-ONNX';
const BIREFNET_MODEL = 'onnx-community/BiRefNet_lite-ONNX';
const MAX_LOADING_PROGRESS = 90;

type BenchOptions = {
  dtype?: string;
  numThreads?: number;
  simd?: boolean | 'relaxed';
};

type WorkerRequest =
  | { type: 'preload'; forceModel?: 'modnet' | 'ormbg'; forceOrmbg?: boolean; bench?: BenchOptions }
  | {
      type: 'remove-bg';
      rgbaBuffer: ArrayBuffer;
      width: number;
      height: number;
      fullRgbaBuffer?: ArrayBuffer;
      fullWidth?: number;
      fullHeight?: number;
      qualityMode?: QualityMode;
      forceModel?: 'modnet' | 'ormbg';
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

class LoadHeartbeat {
  private timer: ReturnType<typeof setInterval> | null = null;
  private currentStage: 'download' | 'cache_read' | 'session_create' | 'warmup' = 'cache_read';
  private currentLabel: string;
  private currentProgress: number = 5;

  constructor(label: string) {
    this.currentLabel = label;
  }

  setPhase(
    stage: 'download' | 'cache_read' | 'session_create' | 'warmup',
    progress?: number
  ) {
    this.currentStage = stage;
    if (progress !== undefined) {
      this.currentProgress = Math.max(this.currentProgress, progress);
    }
    this.send(false);
  }

  setProgress(pct: number) {
    this.currentProgress = Math.max(
      this.currentProgress,
      Math.min(MAX_LOADING_PROGRESS, pct)
    );
  }

  start() {
    this.stop();
    this.send(false);
    this.timer = setInterval(() => {
      this.send(true);
    }, 2000);
  }

  stop() {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private send(isHeartbeat: boolean) {
    let statusText: string;
    switch (this.currentStage) {
      case 'cache_read':
        statusText = `${this.currentLabel} cache se load ho raha hai...`;
        break;
      case 'session_create':
        statusText = `${this.currentLabel} AI session tayyar ho raha hai...`;
        break;
      case 'warmup':
        statusText = `${this.currentLabel} warm up ho raha hai...`;
        break;
      case 'download':
      default:
        statusText = `${this.currentLabel} load ho raha hai...`;
        break;
    }

    post({
      type: 'progress',
      progress: this.currentProgress,
      statusText,
      modelName: this.currentLabel,
      stage: 'loading',
      phase: this.currentStage,
      isHeartbeat,
    });
  }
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

  // Force smaller non-asyncify wasm (~14MB vs ~26MB asyncify)
  onnxEnv.wasm.wasmPaths = {
    mjs: `${prefix}ort-wasm-simd-threaded.mjs`,
    wasm: `${prefix}ort-wasm-simd-threaded.wasm`,
  };
  onnxEnv.wasm.simd = bench?.simd ?? true;
  const cores =
    typeof self.navigator !== 'undefined'
      ? self.navigator.hardwareConcurrency || 4
      : 4;
  onnxEnv.wasm.numThreads =
    bench?.numThreads ??
    (self.crossOriginIsolated ? Math.min(cores, 4) : 1);
  onnxEnv.wasm.proxy = false;

  const ortSessionOpts = (onnxEnv as unknown as { sessionOptions?: Record<string, unknown> }).sessionOptions;
  if (ortSessionOpts) {
    ortSessionOpts.graphOptimizationLevel = 'all';
    ortSessionOpts.executionMode = 'parallel';
  }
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
  const procOutputs = await processorFn(tinyImg);
  const pixelValues = procOutputs.pixel_values || procOutputs.input;
  const modelInputs: Record<string, unknown> = {
    ...procOutputs,
    pixel_values: pixelValues,
    input: pixelValues,
  };
  const modelFn = engine.model as unknown as (
    inputs: Record<string, unknown>
  ) => Promise<Record<string, unknown>>;
  await modelFn(modelInputs);
}

async function loadSpecificModel(
  modelId: string,
  backend: 'webgpu' | 'wasm',
  label: string,
  bench?: BenchOptions
): Promise<LoadedEngine> {
  configureWorkerEnv(bench);

  const heartbeat = new LoadHeartbeat(label);
  heartbeat.setPhase('cache_read', 8);
  heartbeat.start();

  const fileProgress = new Map<string, { loaded: number; total: number }>();

  const progress_callback = (info: Record<string, unknown>) => {
    const status = String(info.status ?? '');
    const file = String(info.file ?? 'model');

    if (status === 'progress' || status === 'download' || status === 'done') {
      heartbeat.setPhase('download');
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

      let pct = 10;
      if (sumTotal >= 100_000) {
        const byteRatio = Math.min(1, Math.max(0, sumLoaded / sumTotal));
        pct = 10 + byteRatio * 60;
      } else if (sumTotal > 0) {
        const metaRatio = Math.min(1, Math.max(0, sumLoaded / sumTotal));
        pct = 5 + metaRatio * 5;
      } else {
        const fallbackRaw = Math.min(100, Math.max(0, Number(info.progress ?? 0)));
        pct = 5 + fallbackRaw * 0.08;
      }
      heartbeat.setProgress(Math.round(pct));
    } else if (status === 'initiate') {
      heartbeat.setPhase('download', 5);
    } else if (status === 'ready') {
      heartbeat.setPhase('session_create', 70);
    }
  };

  try {
    heartbeat.setPhase('cache_read', 12);
    const processor = await retryWithBackoff(
      () =>
        AutoProcessor.from_pretrained(modelId, {
          progress_callback,
        }),
      3,
      350
    );

    heartbeat.setPhase('session_create', 70);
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

    heartbeat.setPhase('warmup', 90);
    await warmupEngine(engine);

    heartbeat.stop();
    return engine;
  } catch (err) {
    heartbeat.stop();
    throw err;
  }
}

async function getEngine(
  bench?: BenchOptions,
  forceModelOverride?: 'modnet' | 'ormbg'
): Promise<LoadedEngine> {
  const isMobile = isMobileOrSlowDevice();

  let targetModelId = isMobile ? MODNET_MODEL : ORMBG_MODEL;
  let targetBackend: 'webgpu' | 'wasm' = 'wasm';
  let targetLabel = isMobile ? 'MODNet (Mobile)' : 'ORMBG';

  if (!isMobile) {
    const hasWebGPU = await detectWebGPU(1500);
    if (hasWebGPU) {
      targetModelId = BIREFNET_MODEL;
      targetBackend = 'webgpu';
      targetLabel = 'BiRefNet Lite';
    }
  }

  if (forceModelOverride === 'modnet') {
    targetModelId = MODNET_MODEL;
    targetBackend = 'wasm';
    targetLabel = 'MODNet (Mobile)';
  } else if (forceModelOverride === 'ormbg') {
    targetModelId = ORMBG_MODEL;
    targetBackend = 'wasm';
    targetLabel = 'ORMBG';
  }

  if (cachedEngine) {
    if (cachedEngine.modelId === targetModelId) {
      return cachedEngine;
    }
    cachedEngine = null;
  }
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    // Attempt 1: primary model
    try {
      post({
        type: 'progress',
        progress: 2,
        statusText: `${targetLabel} tayyar ho raha hai...`,
        modelName: targetLabel,
        stage: 'loading',
      });
      const engine = await loadSpecificModel(
        targetModelId,
        targetBackend,
        targetLabel,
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
    } catch (primaryErr) {
      console.warn(`Primary model ${targetLabel} failed, initiating fallback:`, primaryErr);

      // Attempt 2: fallback model
      const fallbackModelId =
        targetModelId === MODNET_MODEL ? ORMBG_MODEL : MODNET_MODEL;
      const fallbackLabel =
        fallbackModelId === MODNET_MODEL ? 'MODNet (Mobile)' : 'ORMBG';

      post({
        type: 'progress',
        progress: 5,
        statusText: `${fallbackLabel} par switch ho rahe hain...`,
        modelName: fallbackLabel,
        stage: 'loading',
      });

      try {
        const fallbackEngine = await loadSpecificModel(
          fallbackModelId,
          'wasm',
          fallbackLabel,
          bench
        );
        cachedEngine = fallbackEngine;
        post({
          type: 'ready',
          modelName: fallbackEngine.modelName,
          backend: fallbackEngine.backend,
          diagnostics: readDiagnostics(fallbackEngine.dtype),
        });
        return fallbackEngine;
      } catch (fallbackErr) {
        console.error('All background removal models failed to load:', fallbackErr);
        throw fallbackErr;
      }
    }
  })().catch((err) => {
    loadPromise = null;
    throw err;
  });

  return loadPromise;
}

/**
 * Extracts a normalized 0-255 single-channel alpha mask from MODNet, ORMBG, or BiRefNet output tensors.
 */
function extractAlphaMaskFromOutput(
  tensorData: Float32Array | Uint8Array | Uint8ClampedArray | Int32Array | unknown,
  dims: readonly number[]
): { mask: Uint8ClampedArray; width: number; height: number } {
  const height = dims[dims.length - 2] ?? 512;
  const width = dims[dims.length - 1] ?? 512;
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
  const procOutputs = await processorFn(rgbImage);
  const tProc = performance.now();

  const modelFn = engine.model as unknown as (
    inputs: Record<string, unknown>
  ) => Promise<Record<string, { data: unknown; dims: readonly number[] }>>;

  const pixelValues = procOutputs.pixel_values || procOutputs.input;
  const modelInputs: Record<string, unknown> = {
    ...procOutputs,
    pixel_values: pixelValues,
    input: pixelValues,
  };

  const output = await modelFn(modelInputs);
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
    statusText: 'Edges aur despill saaf ho raha hai...',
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
      await getEngine(data.bench, data.forceModel);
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
    let engine = await getEngine(data.bench, data.forceModel);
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
      console.warn(`Inference failed on ${engine.modelName}, retrying with fallback model:`, inferErr);
      const fallbackTarget =
        engine.modelId === MODNET_MODEL ? 'ormbg' : 'modnet';
      const fallbackLabel =
        fallbackTarget === 'modnet' ? 'MODNet (Mobile)' : 'ORMBG';

      post({
        type: 'progress',
        progress: 15,
        statusText: `${fallbackLabel} par switch ho kar dobara try kar rahe hain...`,
        modelName: fallbackLabel,
        stage: 'loading',
      });

      cachedEngine = null;
      loadPromise = null;
      engine = await getEngine(data.bench, fallbackTarget);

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
