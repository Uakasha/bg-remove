/// <reference lib="webworker" />
import {
  AutoModel,
  AutoProcessor,
  env,
  RawImage,
} from '@huggingface/transformers';
import {
  applyAlphaMattingAndDecontaminate,
  resizeMaskBilinear,
} from '../utils/alphaMatting';
import type { BgRemoveWorkerResponse } from '../types/studio';

const BIREFNET_MODEL = 'onnx-community/BiRefNet_lite-ONNX';
const ORMBG_MODEL = 'onnx-community/ormbg-ONNX';

interface RunRequest {
  type: 'remove-bg';
  rgbaBuffer: ArrayBuffer;
  width: number;
  height: number;
}

interface LoadedEngine {
  modelId: string;
  backend: 'webgpu' | 'wasm';
  model: Awaited<ReturnType<typeof AutoModel.from_pretrained>>;
  processor: Awaited<ReturnType<typeof AutoProcessor.from_pretrained>>;
}

let cachedEngine: LoadedEngine | null = null;
let loadPromise: Promise<LoadedEngine> | null = null;

function post(msg: BgRemoveWorkerResponse, transfer: Transferable[] = []) {
  self.postMessage(msg, transfer);
}

async function detectWebGPU(): Promise<boolean> {
  try {
    const nav = self.navigator as Navigator & {
      gpu?: { requestAdapter: () => Promise<unknown | null> };
    };
    if (!nav || !nav.gpu) return false;
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

function makeProgressTracker(modelLabel: string) {
  const fileProgress = new Map<string, { loaded: number; total: number }>();

  return (info: Record<string, unknown>) => {
    const status = String(info.status ?? '');
    if (status === 'progress' || status === 'download') {
      const file = String(info.file ?? 'model');
      const loaded = Number(info.loaded ?? 0);
      const total = Number(info.total ?? 0);
      if (total > 0) {
        fileProgress.set(file, { loaded, total });
      }
      let sumLoaded = 0;
      let sumTotal = 0;
      for (const entry of fileProgress.values()) {
        sumLoaded += entry.loaded;
        sumTotal += entry.total;
      }
      const rawPct =
        sumTotal > 0
          ? Math.min(100, Math.max(0, (sumLoaded / sumTotal) * 100))
          : Math.min(100, Math.max(0, Number(info.progress ?? 5)));
      // Reserve 0-76% for model download, 78-92% for AI inference, 93-100% for edge matting
      const pct = Math.min(76, Math.max(5, Math.round(5 + rawPct * 0.71)));

      post({
        type: 'progress',
        progress: pct,
        statusText: `${modelLabel} load ho raha hai...`,
        modelName: modelLabel,
        stage: 'loading',
      });
    } else if (status === 'initiate') {
      post({
        type: 'progress',
        progress: 5,
        statusText: `${modelLabel} tayyar ho raha hai...`,
        modelName: modelLabel,
        stage: 'loading',
      });
    } else if (status === 'ready') {
      post({
        type: 'progress',
        progress: 76,
        statusText: `${modelLabel} ready hai!`,
        modelName: modelLabel,
        stage: 'loading',
      });
    }
  };
}

const ORT_WEB_CDN_VERSION = '1.31.0-dev.20260914-8d85527a0';
const baseFetch = globalThis.fetch.bind(globalThis);
let fetchPatched = false;

function configureOnnxWasmCdn() {
  env.allowLocalModels = false;
  env.useBrowserCache = true;

  // HuggingFace returns 404 (missing CORS header) when a request sends a
  // *.workers.dev Referer header. Force no-referrer on all model/CDN fetches
  // inside this worker.
  if (!fetchPatched) {
    fetchPatched = true;
    env.fetch = (input: RequestInfo | URL, init?: RequestInit) =>
      baseFetch(input, { ...init, referrerPolicy: 'no-referrer' });
  }

  const onnxEnv = env.backends?.onnx;
  if (!onnxEnv?.wasm) return;

  // @huggingface/transformers@4.3.2 ships NO .wasm binaries in its npm dist/
  // folder; the ONNX Runtime WASM files live in onnxruntime-web on jsDelivr.
  const ortVersion = onnxEnv.versions?.web || ORT_WEB_CDN_VERSION;
  const cdnPrefix = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ortVersion}/dist/`;

  // Older Safari (<26) without WebGPU needs the non-asyncify WASM binary.
  const ua = typeof self.navigator !== 'undefined' ? self.navigator.userAgent : '';
  const isSafariBelow26 =
    /Safari\//.test(ua) &&
    !/Chrome\/|Chromium\/|Edg\//.test(ua) &&
    Number((ua.match(/Version\/(\d+)/) || [])[1] || 99) < 26;
  const suffix = isSafariBelow26 && !('gpu' in self.navigator) ? '' : '.asyncify';

  onnxEnv.wasm.wasmPaths = {
    mjs: `${cdnPrefix}ort-wasm-simd-threaded${suffix}.mjs`,
    wasm: `${cdnPrefix}ort-wasm-simd-threaded${suffix}.wasm`,
  };
  onnxEnv.wasm.proxy = false;
}

async function loadSpecificModel(
  modelId: string,
  backend: 'webgpu' | 'wasm',
  label: string
): Promise<LoadedEngine> {
  configureOnnxWasmCdn();

  const progress_callback = makeProgressTracker(label);

  const processor = await AutoProcessor.from_pretrained(modelId, {
    progress_callback,
  });

  const modelOptions: Record<string, unknown> = {
    progress_callback,
    device: backend,
  };

  if (backend === 'webgpu') {
    modelOptions.dtype = 'fp16';
  } else {
    // q8 (model_quantized.onnx, ~42 MB) is 4x smaller and much faster on CPU/WASM
    // than fp32 (~168 MB) while keeping sharp alpha masks.
    modelOptions.dtype = 'q8';
  }

  const model = await AutoModel.from_pretrained(modelId, modelOptions);
  return { modelId, backend, model, processor };
}

async function getEngine(): Promise<LoadedEngine> {
  if (cachedEngine) return cachedEngine;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    const hasWebGPU = await detectWebGPU();

    if (hasWebGPU) {
      try {
        post({
          type: 'progress',
          progress: 3,
          statusText: 'WebGPU mil gaya! BiRefNet Lite model load ho raha hai...',
          modelName: 'BiRefNet Lite',
          stage: 'loading',
        });
        const engine = await loadSpecificModel(BIREFNET_MODEL, 'webgpu', 'BiRefNet Lite');
        cachedEngine = engine;
        return engine;
      } catch (webgpuErr) {
        console.warn('BiRefNet_lite WebGPU failed, falling back to ORMBG WASM:', webgpuErr);
        post({
          type: 'progress',
          progress: 5,
          statusText: 'ORMBG model par switch ho rahe hain...',
          modelName: 'ORMBG',
          stage: 'loading',
        });
      }
    }

    // Reliable Apache-2.0 fallback: onnx-community/ormbg-ONNX on WASM
    const engine = await loadSpecificModel(ORMBG_MODEL, 'wasm', 'ORMBG');
    cachedEngine = engine;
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
      mask[i] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
    }
  } else if (looksLikeLogits) {
    for (let i = 0; i < count; i++) {
      const logit = Number(arr[i]);
      const sig = 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, logit))));
      mask[i] = Math.round(sig * 255);
    }
  } else {
    // Standard 0..1 probability mask (ORMBG / normalized BiRefNet)
    const span = max - min;
    if (span > 0.01 && (min > 0.02 || max < 0.98)) {
      for (let i = 0; i < count; i++) {
        const n = (Number(arr[i]) - min) / span;
        mask[i] = Math.max(0, Math.min(255, Math.round(n * 255)));
      }
    } else {
      for (let i = 0; i < count; i++) {
        mask[i] = Math.max(0, Math.min(255, Math.round(Number(arr[i]) * 255)));
      }
    }
  }

  return { mask, width, height };
}

async function runInferenceWithEngine(
  engine: LoadedEngine,
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Promise<{ rgbaBuffer: ArrayBuffer; modelUsed: string; backend: 'webgpu' | 'wasm' }> {
  const inputImage = new RawImage(rgba, width, height, 4);
  const rgbImage = inputImage.rgb();

  post({
    type: 'progress',
    progress: 82,
    statusText: 'AI background pehchan raha hai...',
    modelName: engine.modelId === BIREFNET_MODEL ? 'BiRefNet Lite' : 'ORMBG',
    stage: 'inferring',
  });

  const processorFn = engine.processor as unknown as (
    image: RawImage
  ) => Promise<Record<string, unknown>>;
  const { pixel_values } = await processorFn(rgbImage);

  const modelFn = engine.model as unknown as (
    inputs: Record<string, unknown>
  ) => Promise<Record<string, { data: unknown; dims: readonly number[] }>>;
  const output = await modelFn({ pixel_values });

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
    progress: 94,
    statusText: 'Edges aur baalon ki detail saaf ho rahi hai...',
    modelName: engine.modelId === BIREFNET_MODEL ? 'BiRefNet Lite' : 'ORMBG',
    stage: 'matting',
  });

  const { mask: lowMask, width: maskW, height: maskH } = extractAlphaMaskFromOutput(
    outputTensor.data,
    outputTensor.dims
  );

  // Upscale alpha mask cleanly to full original photo resolution
  const fullMask = resizeMaskBilinear(lowMask, maskW, maskH, width, height);

  // Clean alpha matting: threshold low noise, edge smoothing, background color decontamination
  const finalRgba = applyAlphaMattingAndDecontaminate(rgba, fullMask, width, height, {
    lowThreshold: 14,
    highThreshold: 244,
    featherPasses: 1,
    decontaminateStrength: 0.85,
  });

  return {
    rgbaBuffer: finalRgba.buffer.slice(
      finalRgba.byteOffset,
      finalRgba.byteOffset + finalRgba.byteLength
    ) as ArrayBuffer,
    modelUsed: engine.modelId === BIREFNET_MODEL ? 'BiRefNet Lite' : 'ORMBG',
    backend: engine.backend,
  };
}

self.onmessage = async (event: MessageEvent<RunRequest>) => {
  const data = event.data;
  if (!data || data.type !== 'remove-bg') return;

  const startTime = performance.now();
  try {
    const rgba = new Uint8ClampedArray(data.rgbaBuffer);
    let engine = await getEngine();

    try {
      const result = await runInferenceWithEngine(engine, rgba, data.width, data.height);
      post(
        {
          type: 'result',
          rgbaBuffer: result.rgbaBuffer,
          width: data.width,
          height: data.height,
          modelUsed: result.modelUsed,
          backend: result.backend,
          elapsedMs: Math.round(performance.now() - startTime),
        },
        [result.rgbaBuffer]
      );
    } catch (inferErr) {
      // If BiRefNet inference failed at runtime on WebGPU, retry cleanly with ORMBG on WASM
      if (engine.modelId === BIREFNET_MODEL) {
        console.warn('BiRefNet inference failed, retrying with ORMBG:', inferErr);
        post({
          type: 'progress',
          progress: 20,
          statusText: 'ORMBG model par shift ho kar dobara try kar rahe hain...',
          modelName: 'ORMBG',
          stage: 'loading',
        });
        cachedEngine = null;
        loadPromise = null;
        engine = await loadSpecificModel(ORMBG_MODEL, 'wasm', 'ORMBG');
        cachedEngine = engine;
        const fallbackResult = await runInferenceWithEngine(
          engine,
          rgba,
          data.width,
          data.height
        );
        post(
          {
            type: 'result',
            rgbaBuffer: fallbackResult.rgbaBuffer,
            width: data.width,
            height: data.height,
            modelUsed: fallbackResult.modelUsed,
            backend: fallbackResult.backend,
            elapsedMs: Math.round(performance.now() - startTime),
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
