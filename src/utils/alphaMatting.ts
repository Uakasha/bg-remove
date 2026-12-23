export interface AlphaMattingOptions {
  /** Alpha values strictly below this (0-255) are thresholded to 0. Default: 14 */
  lowThreshold?: number;
  /** Alpha values strictly above this (0-255) are clamped to 255. Default: 244 */
  highThreshold?: number;
  /** Number of edge-only smoothing/feather passes (0-3). Default: 1 */
  featherPasses?: number;
  /** Strength of foreground color decontamination / unmultiply (0-1). Default: 0.85 */
  decontaminateStrength?: number;
}

/**
 * Bilinearly resizes a single-channel alpha mask (0-255) to match target image dimensions.
 */
export function resizeMaskBilinear(
  srcMask: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(dstW * dstH);
  if (srcW === dstW && srcH === dstH) {
    out.set(srcMask);
    return out;
  }

  const xRatio = srcW > 1 ? (srcW - 1) / Math.max(1, dstW - 1) : 0;
  const yRatio = srcH > 1 ? (srcH - 1) / Math.max(1, dstH - 1) : 0;

  const x0Arr = new Uint32Array(dstW);
  const x1Arr = new Uint32Array(dstW);
  const fxArr = new Float32Array(dstW);
  const fx1Arr = new Float32Array(dstW);

  for (let x = 0; x < dstW; x++) {
    const sx = x * xRatio;
    const x0 = sx | 0;
    const x1 = x0 + 1 < srcW ? x0 + 1 : srcW - 1;
    const fx = sx - x0;
    x0Arr[x] = x0;
    x1Arr[x] = x1;
    fxArr[x] = fx;
    fx1Arr[x] = 1 - fx;
  }

  for (let y = 0; y < dstH; y++) {
    const sy = y * yRatio;
    const y0 = sy | 0;
    const y1 = y0 + 1 < srcH ? y0 + 1 : srcH - 1;
    const fy = sy - y0;
    const fy1 = 1 - fy;
    const row0 = y0 * srcW;
    const row1 = y1 * srcW;
    const dstRow = y * dstW;

    for (let x = 0; x < dstW; x++) {
      const x0 = x0Arr[x];
      const x1 = x1Arr[x];
      const fx = fxArr[x];
      const fx1 = fx1Arr[x];

      const top = srcMask[row0 + x0] * fx1 + srcMask[row0 + x1] * fx;
      const bottom = srcMask[row1 + x0] * fx1 + srcMask[row1 + x1] * fx;
      out[dstRow + x] = (top * fy1 + bottom * fy + 0.5) | 0;
    }
  }

  return out;
}

/**
 * Estimates dominant background color from transparent border pixels so we can
 * unmultiply old background halo tints on semi-transparent edges (hair, fur, products).
 */
function estimateBackgroundColor(
  rgba: Uint8ClampedArray,
  alpha: Uint8ClampedArray,
  width: number,
  height: number
): [number, number, number] {
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;

  // Sample grid across very low-alpha pixels
  const stride = Math.max(1, Math.floor(Math.min(width, height) / 160));
  for (let y = 0; y < height; y += stride) {
    const row = y * width;
    for (let x = 0; x < width; x += stride) {
      const i = row + x;
      if (alpha[i] <= 20) {
        const p = i * 4;
        sumR += rgba[p];
        sumG += rgba[p + 1];
        sumB += rgba[p + 2];
        count++;
      }
    }
  }

  if (count === 0) {
    // Fall back to outer frame pixels if image has minimal transparency
    for (let x = 0; x < width; x += stride) {
      const topP = x * 4;
      const botP = ((height - 1) * width + x) * 4;
      sumR += rgba[topP] + rgba[botP];
      sumG += rgba[topP + 1] + rgba[botP + 1];
      sumB += rgba[topP + 2] + rgba[botP + 2];
      count += 2;
    }
  }

  if (count === 0) return [255, 255, 255];
  return [sumR / count, sumG / count, sumB / count];
}

/**
 * Applies alpha matting post-processing directly onto a copy of `rgba`:
 * 1. Soft thresholding (snaps very low alpha to 0 and very high alpha to 255).
 * 2. Edge-localized feathering/smoothing (keeps solid subjects crisp, softens jagged cutout steps).
 * 3. Color fringe decontamination (unmultiplies old background color near semi-transparent edges
 *    and blends slightly toward nearby opaque foreground color).
 */
export function applyAlphaMattingAndDecontaminate(
  sourceRgba: Uint8ClampedArray,
  rawAlpha: Uint8ClampedArray,
  width: number,
  height: number,
  options: AlphaMattingOptions = {}
): Uint8ClampedArray {
  const lowThreshold = options.lowThreshold ?? 14;
  const highThreshold = options.highThreshold ?? 244;
  const featherPasses = Math.max(0, Math.min(3, options.featherPasses ?? 1));
  const decontaminateStrength = Math.max(0, Math.min(1, options.decontaminateStrength ?? 0.85));

  const count = width * height;
  const out = new Uint8ClampedArray(sourceRgba);

  // Step 1: initial threshold + contrast ramp so faint hazy halos vanish
  let alpha = new Uint8ClampedArray(count);
  const span = Math.max(1, highThreshold - lowThreshold);
  for (let i = 0; i < count; i++) {
    const a = rawAlpha[i];
    if (a <= lowThreshold) {
      alpha[i] = 0;
    } else if (a >= highThreshold) {
      alpha[i] = 255;
    } else {
      alpha[i] = Math.round(((a - lowThreshold) / span) * 255);
    }
  }

  // Step 2: gentle edge-only smoothing/feathering (weighted 3x3 kernel)
  // Only smooth pixels near alpha transitions so interior details stay razor-sharp.
  for (let pass = 0; pass < featherPasses; pass++) {
    const next = new Uint8ClampedArray(alpha);
    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      for (let x = 1; x < width - 1; x++) {
        const i = row + x;
        const c = alpha[i];
        const l = alpha[i - 1];
        const r = alpha[i + 1];
        const t = alpha[i - width];
        const b = alpha[i + width];

        // Skip strictly uniform solid/transparent regions
        if (c === l && c === r && c === t && c === b) continue;

        const tl = alpha[i - width - 1];
        const tr = alpha[i - width + 1];
        const bl = alpha[i + width - 1];
        const br = alpha[i + width + 1];

        // Gaussian-like 3x3 weights (sum = 16)
        const blurred = (c * 4 + (l + r + t + b) * 2 + (tl + tr + bl + br)) >> 4;
        next[i] = blurred <= 6 ? 0 : blurred >= 250 ? 255 : blurred;
      }
    }
    alpha = next;
  }

  // Step 3: unmultiply estimated old background color + slight nearest-foreground bleed
  const [globalBgR, globalBgG, globalBgB] = estimateBackgroundColor(sourceRgba, alpha, width, height);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const aByte = alpha[i];
      const p = i * 4;

      if (aByte === 0) {
        out[p + 3] = 0;
        continue;
      }

      if (aByte === 255) {
        out[p + 3] = 255;
        continue;
      }

      const origR = sourceRgba[p];
      const origG = sourceRgba[p + 1];
      const origB = sourceRgba[p + 2];

      if (decontaminateStrength > 0) {
        const aNorm = aByte / 255;

        // Estimate local background from nearby low-alpha neighbors, fall back to global bg
        let bgR = globalBgR;
        let bgG = globalBgG;
        let bgB = globalBgB;
        let bgCount = 0;
        let sumBgR = 0;
        let sumBgG = 0;
        let sumBgB = 0;

        let fgCount = 0;
        let sumFgR = 0;
        let sumFgG = 0;
        let sumFgB = 0;

        const rSearch = 2;
        const yMin = Math.max(0, y - rSearch);
        const yMax = Math.min(height - 1, y + rSearch);
        const xMin = Math.max(0, x - rSearch);
        const xMax = Math.min(width - 1, x + rSearch);

        for (let ny = yMin; ny <= yMax; ny++) {
          const nrow = ny * width;
          for (let nx = xMin; nx <= xMax; nx++) {
            const ni = nrow + nx;
            const na = alpha[ni];
            const np = ni * 4;
            if (na <= 20) {
              sumBgR += sourceRgba[np];
              sumBgG += sourceRgba[np + 1];
              sumBgB += sourceRgba[np + 2];
              bgCount++;
            } else if (na >= 225) {
              sumFgR += sourceRgba[np];
              sumFgG += sourceRgba[np + 1];
              sumFgB += sourceRgba[np + 2];
              fgCount++;
            }
          }
        }

        if (bgCount >= 1) {
          bgR = sumBgR / bgCount;
          bgG = sumBgG / bgCount;
          bgB = sumBgB / bgCount;
        }

        // Unmultiply equation: C_obs = a * F + (1 - a) * B  =>  F = (C_obs - (1 - a) * B) / a
        const invA = Math.max(0.2, aNorm);
        let unR = (origR - (1 - aNorm) * bgR) / invA;
        let unG = (origG - (1 - aNorm) * bgG) / invA;
        let unB = (origB - (1 - aNorm) * bgB) / invA;

        // Clamp safely
        unR = Math.max(0, Math.min(255, unR));
        unG = Math.max(0, Math.min(255, unG));
        unB = Math.max(0, Math.min(255, unB));

        // When alpha is very thin, blend gently with local opaque foreground to eliminate harsh halos
        if (fgCount > 0 && aNorm < 0.72) {
          const fgMix = (1 - aNorm) * 0.55;
          unR = unR * (1 - fgMix) + (sumFgR / fgCount) * fgMix;
          unG = unG * (1 - fgMix) + (sumFgG / fgCount) * fgMix;
          unB = unB * (1 - fgMix) + (sumFgB / fgCount) * fgMix;
        }

        const strength = decontaminateStrength * (1 - aNorm * 0.45);
        out[p] = Math.round(origR + (unR - origR) * strength);
        out[p + 1] = Math.round(origG + (unG - origG) * strength);
        out[p + 2] = Math.round(origB + (unB - origB) * strength);
      }

      out[p + 3] = aByte;
    }
  }

  return out;
}
