export type OutputFormat = 'image/jpeg' | 'image/png' | 'image/webp';
export type ResolutionPreset = 'hd' | '2k' | '4k';

export const RESOLUTION_LONG_SIDE: Record<ResolutionPreset, number> = {
  hd: 1920,
  '2k': 2560,
  '4k': 3840,
};

export interface Dimensions {
  width: number;
  height: number;
}

/**
 * Calculates target dimensions where the long side equals `targetLongSide`,
 * strictly preserving aspect ratio without distortion.
 */
export function calculateTargetDimensions(
  srcWidth: number,
  srcHeight: number,
  targetLongSide: number
): Dimensions {
  if (srcWidth <= 0 || srcHeight <= 0 || targetLongSide <= 0) {
    throw new Error('Invalid dimensions or target size');
  }

  const target = Math.max(1, Math.round(targetLongSide));

  if (srcWidth >= srcHeight) {
    const scale = target / srcWidth;
    return {
      width: target,
      height: Math.max(1, Math.round(srcHeight * scale)),
    };
  }

  const scale = target / srcHeight;
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: target,
  };
}

/**
 * Produces a stepwise resize chain (at most 2x per step when upscaling,
 * or 0.5x per step when downscaling) so canvas interpolation remains clean and sharp.
 */
export function computeStepwiseSizes(
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number
): Dimensions[] {
  if (srcWidth <= 0 || srcHeight <= 0 || dstWidth <= 0 || dstHeight <= 0) {
    throw new Error('Invalid source or destination dimensions');
  }

  if (srcWidth === dstWidth && srcHeight === dstHeight) {
    return [{ width: dstWidth, height: dstHeight }];
  }

  const steps: Dimensions[] = [];
  let curW = srcWidth;
  let curH = srcHeight;
  const maxStepFactor = 1.85;
  const minStepFactor = 0.55;

  const isUpscale = dstWidth > srcWidth || dstHeight > srcHeight;

  if (isUpscale) {
    while (curW * maxStepFactor < dstWidth || curH * maxStepFactor < dstHeight) {
      curW = Math.min(dstWidth, Math.round(curW * maxStepFactor));
      curH = Math.min(dstHeight, Math.round(curH * maxStepFactor));
      steps.push({ width: curW, height: curH });
      if (curW === dstWidth && curH === dstHeight) break;
    }
  } else {
    while (curW * minStepFactor > dstWidth || curH * minStepFactor > dstHeight) {
      curW = Math.max(dstWidth, Math.round(curW * minStepFactor));
      curH = Math.max(dstHeight, Math.round(curH * minStepFactor));
      steps.push({ width: curW, height: curH });
      if (curW === dstWidth && curH === dstHeight) break;
    }
  }

  const last = steps[steps.length - 1];
  if (!last || last.width !== dstWidth || last.height !== dstHeight) {
    steps.push({ width: dstWidth, height: dstHeight });
  }

  return steps;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

export function extensionForFormat(format: OutputFormat): string {
  switch (format) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/webp':
      return 'webp';
    case 'image/png':
    default:
      return 'png';
  }
}

export function buildDownloadFilename(
  originalName: string,
  suffix: string,
  extension: string
): string {
  const cleaned = originalName
    .trim()
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);

  const base = cleaned || 'photo';
  const ext = extension.replace(/^\./, '').toLowerCase() || 'png';
  return `${base}-${suffix}.${ext}`;
}

export function isValidImageFile(mimeType: string, fileName = ''): boolean {
  const normalizedMime = mimeType.toLowerCase().trim();
  if (
    normalizedMime === 'image/jpeg' ||
    normalizedMime === 'image/jpg' ||
    normalizedMime === 'image/png' ||
    normalizedMime === 'image/webp'
  ) {
    return true;
  }
  if (!normalizedMime && fileName) {
    return /\.(jpe?g|png|webp)$/i.test(fileName.trim());
  }
  return false;
}

/**
 * Rough pre-encode size estimate so UI updates instantly as slider changes,
 * before the debounced real canvas blob encode finishes.
 */
export function estimateEncodedBytes(
  width: number,
  height: number,
  format: OutputFormat,
  qualityPercent: number
): number {
  const pixels = width * height;
  const q = Math.min(100, Math.max(10, qualityPercent)) / 100;
  if (format === 'image/png') {
    return Math.round(pixels * 1.15);
  }
  if (format === 'image/webp') {
    return Math.round(pixels * (0.08 + Math.pow(q, 2.2) * 0.48));
  }
  return Math.round(pixels * (0.12 + Math.pow(q, 2.1) * 0.65));
}
