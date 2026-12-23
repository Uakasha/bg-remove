import { BackgroundOption } from '../types/studio';
import {
  computeStepwiseSizes,
  OutputFormat,
} from './imageMath';
import { applyColorEnhance, applyUnsharpMask } from './upscaleFilters';

export async function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Photo load nahi ho saki.'));
    img.src = src;
  });
}

export function extractImageData(
  img: HTMLImageElement,
  maxLongSide?: number
): ImageData {
  let w = img.naturalWidth;
  let h = img.naturalHeight;
  if (maxLongSide && Math.max(w, h) > maxLongSide) {
    const scale = maxLongSide / Math.max(w, h);
    w = Math.max(1, Math.round(w * scale));
    h = Math.max(1, Math.round(h * scale));
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context available nahi hai.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

/**
 * Draws the cutout foreground canvas onto a chosen background option at exact target size.
 * When `background.type === 'transparent'`, leaves pixels fully transparent.
 */
export async function compositeCutoutOnBackground(
  foregroundCanvas: HTMLCanvasElement,
  background: BackgroundOption,
  customBgUrl?: string | null,
  maxPreviewLongSide?: number
): Promise<HTMLCanvasElement> {
  const fullW = foregroundCanvas.width;
  const fullH = foregroundCanvas.height;

  let outW = fullW;
  let outH = fullH;
  if (maxPreviewLongSide && Math.max(fullW, fullH) > maxPreviewLongSide) {
    const ratio = maxPreviewLongSide / Math.max(fullW, fullH);
    outW = Math.max(1, Math.round(fullW * ratio));
    outH = Math.max(1, Math.round(fullH * ratio));
  }

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas error');

  ctx.clearRect(0, 0, outW, outH);

  if (background.type === 'solid' && background.color) {
    ctx.fillStyle = background.color;
    ctx.fillRect(0, 0, outW, outH);
  } else if (background.type === 'gradient' && background.gradient) {
    const angleRad = ((background.gradientAngle ?? 135) * Math.PI) / 180;
    const dx = Math.cos(angleRad) * outW;
    const dy = Math.sin(angleRad) * outH;
    const cx = outW / 2;
    const cy = outH / 2;
    const grad = ctx.createLinearGradient(
      cx - dx / 2,
      cy - dy / 2,
      cx + dx / 2,
      cy + dy / 2
    );
    grad.addColorStop(0, background.gradient[0]);
    grad.addColorStop(1, background.gradient[1]);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, outW, outH);
  } else if (background.type === 'custom' && customBgUrl) {
    const bgImg = await loadImageElement(customBgUrl);
    // Cover fit so background fills entire frame without distortion
    const imgRatio = bgImg.naturalWidth / bgImg.naturalHeight;
    const dstRatio = outW / outH;
    let drawW = outW;
    let drawH = outH;
    let offsetX = 0;
    let offsetY = 0;
    if (imgRatio > dstRatio) {
      drawH = outH;
      drawW = outH * imgRatio;
      offsetX = (outW - drawW) / 2;
    } else {
      drawW = outW;
      drawH = outW / imgRatio;
      offsetY = (outH - drawH) / 2;
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bgImg, offsetX, offsetY, drawW, drawH);
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(foregroundCanvas, 0, 0, outW, outH);
  return canvas;
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: OutputFormat,
  qualityPercent: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const q = mimeType === 'image/png' ? undefined : Math.min(1, Math.max(0.1, qualityPercent / 100));
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Image export karne mein masla aaya.'));
          return;
        }
        resolve(blob);
      },
      mimeType,
      q
    );
  });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * High-quality stepwise canvas resize + subtle unsharp mask + gentle contrast/saturation lift.
 */
export function renderUpscaledCanvas(
  sourceImg: HTMLImageElement,
  targetWidth: number,
  targetHeight: number,
  options: { sharpenAmount?: number; contrast?: number; saturation?: number; fillWhiteForJpg?: boolean } = {}
): HTMLCanvasElement {
  const srcW = sourceImg.naturalWidth;
  const srcH = sourceImg.naturalHeight;
  const steps = computeStepwiseSizes(srcW, srcH, targetWidth, targetHeight);

  let currentCanvas = document.createElement('canvas');
  currentCanvas.width = srcW;
  currentCanvas.height = srcH;
  const startCtx = currentCanvas.getContext('2d');
  if (!startCtx) throw new Error('Canvas available nahi hai.');
  if (options.fillWhiteForJpg) {
    startCtx.fillStyle = '#FFFFFF';
    startCtx.fillRect(0, 0, srcW, srcH);
  }
  startCtx.imageSmoothingEnabled = true;
  startCtx.imageSmoothingQuality = 'high';
  startCtx.drawImage(sourceImg, 0, 0, srcW, srcH);

  for (const step of steps) {
    const nextCanvas = document.createElement('canvas');
    nextCanvas.width = step.width;
    nextCanvas.height = step.height;
    const nextCtx = nextCanvas.getContext('2d');
    if (!nextCtx) throw new Error('Canvas resize error');
    nextCtx.imageSmoothingEnabled = true;
    nextCtx.imageSmoothingQuality = 'high';
    if (options.fillWhiteForJpg) {
      nextCtx.fillStyle = '#FFFFFF';
      nextCtx.fillRect(0, 0, step.width, step.height);
    }
    nextCtx.drawImage(currentCanvas, 0, 0, step.width, step.height);
    currentCanvas = nextCanvas;
  }

  // Apply light unsharp mask + gentle contrast/saturation enhance
  const sharpenAmount = options.sharpenAmount ?? 0.28;
  const contrast = options.contrast ?? 1.045;
  const saturation = options.saturation ?? 1.06;

  const finalCtx = currentCanvas.getContext('2d', { willReadFrequently: true });
  if (finalCtx) {
    const imageData = finalCtx.getImageData(0, 0, targetWidth, targetHeight);
    let processed: Uint8ClampedArray<ArrayBufferLike> = imageData.data;

    if (sharpenAmount > 0) {
      processed = applyUnsharpMask(processed, targetWidth, targetHeight, sharpenAmount);
    }
    if (contrast !== 1 || saturation !== 1) {
      processed = applyColorEnhance(processed, contrast, saturation);
    }

    const finalBuffer = new Uint8ClampedArray(processed.length);
    finalBuffer.set(processed);
    finalCtx.putImageData(new ImageData(finalBuffer, targetWidth, targetHeight), 0, 0);
  }

  return currentCanvas;
}
