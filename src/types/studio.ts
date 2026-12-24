export type ActiveTool = 'bg-remove' | 'upscale-4k';

export type QualityMode = 'hd' | 'fast';

export type BackgroundPresetType = 'transparent' | 'solid' | 'gradient' | 'custom';

export interface BackgroundOption {
  id: string;
  label: string;
  type: BackgroundPresetType;
  color?: string;
  gradient?: [string, string];
  gradientAngle?: number;
  customUrl?: string;
}

export interface LoadedImageMeta {
  name: string;
  sizeBytes: number;
  width: number;
  height: number;
  mimeType: string;
  objectUrl: string;
}

export interface WorkerProgressMessage {
  type: 'progress';
  progress: number;
  statusText: string;
  modelName?: string;
  stage: 'loading' | 'inferring' | 'matting';
  phase?: 'download' | 'cache_read' | 'session_create' | 'warmup';
  isHeartbeat?: boolean;
}

export interface WorkerReadyMessage {
  type: 'ready';
  modelName: string;
  backend: 'webgpu' | 'wasm';
  diagnostics?: {
    crossOriginIsolated: boolean;
    hardwareConcurrency: number;
    numThreads: number;
    simd: boolean | string;
    dtype: string;
  };
}

export interface WorkerProfileStats {
  rawToRgbMs: number;
  processorMs: number;
  modelMs: number;
  extractMaskMs: number;
  refineMaskMs: number;
  mattingMs: number;
  workerTotalMs: number;
  inputWidth: number;
  inputHeight: number;
  fullWidth: number;
  fullHeight: number;
  maskWidth: number;
  maskHeight: number;
  qualityMode: QualityMode;
  numThreads: number;
  simd: boolean | string;
  crossOriginIsolated: boolean;
  dtype: string;
}

export interface WorkerResultMessage {
  type: 'result';
  rgbaBuffer: ArrayBuffer;
  width: number;
  height: number;
  modelUsed: string;
  backend: 'webgpu' | 'wasm';
  elapsedMs: number;
  profile?: WorkerProfileStats;
}

export interface WorkerErrorMessage {
  type: 'error';
  message: string;
  detail?: string;
  isPreload?: boolean;
}

export type BgRemoveWorkerResponse =
  | WorkerProgressMessage
  | WorkerReadyMessage
  | WorkerResultMessage
  | WorkerErrorMessage;

export const SOLID_BACKGROUNDS: BackgroundOption[] = [
  { id: 'white', label: 'White', type: 'solid', color: '#FFFFFF' },
  { id: 'black', label: 'Black', type: 'solid', color: '#0F172A' },
  { id: 'cloud', label: 'Soft Gray', type: 'solid', color: '#F1F5F9' },
  { id: 'cobalt', label: 'Royal Blue', type: 'solid', color: '#2563EB' },
  { id: 'sky', label: 'Sky Blue', type: 'solid', color: '#E0F2FE' },
  { id: 'emerald', label: 'Emerald', type: 'solid', color: '#059669' },
  { id: 'amber', label: 'Warm Gold', type: 'solid', color: '#F59E0B' },
  { id: 'rose', label: 'Coral Rose', type: 'solid', color: '#E11D48' },
];

export const GRADIENT_BACKGROUNDS: BackgroundOption[] = [
  {
    id: 'grad-studio',
    label: 'Studio Light',
    type: 'gradient',
    gradient: ['#FFFFFF', '#CBD5E1'],
    gradientAngle: 145,
  },
  {
    id: 'grad-ocean',
    label: 'Ocean Blue',
    type: 'gradient',
    gradient: ['#2563EB', '#06B6D4'],
    gradientAngle: 135,
  },
  {
    id: 'grad-sunset',
    label: 'Sunset Glow',
    type: 'gradient',
    gradient: ['#F97316', '#EC4899'],
    gradientAngle: 135,
  },
  {
    id: 'grad-mint',
    label: 'Fresh Mint',
    type: 'gradient',
    gradient: ['#10B981', '#0EA5E9'],
    gradientAngle: 135,
  },
  {
    id: 'grad-slate',
    label: 'Dark Studio',
    type: 'gradient',
    gradient: ['#0F172A', '#334155'],
    gradientAngle: 160,
  },
];

export const SAMPLE_IMAGES = [
  {
    id: 'sneaker',
    label: 'Product Photo',
    fileName: 'sample-sneaker.jpg',
    url: '/src/assets/images/sample_product_sneaker_1798047457222.jpg',
    mimeType: 'image/jpeg',
  },
  {
    id: 'portrait',
    label: 'Portrait Photo',
    fileName: 'sample-portrait.jpg',
    url: '/src/assets/images/sample_portrait_studio_1798047463088.jpg',
    mimeType: 'image/jpeg',
  },
] as const;
