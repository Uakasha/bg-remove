export interface AlphaMattingOptions {
  /** Alpha values <= this (0-255) are thresholded to 0. Default: 20 (~0.08) */
  lowThreshold?: number;
  /** Alpha values >= this (0-255) are clamped to 255. Default: 248 */
  highThreshold?: number;
  /** Number of ~1px rim erosion passes on boundary pixels (protects 1px hair strands). Default: 1 (0 if featherPasses===0) */
  erodePasses?: number;
  /** Number of edge-only smoothing/feather passes (0-3). Default: 1 (~0.75px) */
  featherPasses?: number;
  /** Strength of background color unmixing decontamination (0-1). Default: 0.92 */
  decontaminateStrength?: number;
  /** Strength of green/hue spill suppression in the <=6px edge zone (0-1). Default: 0.96 */
  despillStrength?: number;
}

export interface GuidedRefineOptions {
  /** Color sensitivity sigma for joint bilateral guidance (10-45). Default: 22 */
  sigmaColor?: number;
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
 * Edge-aware mask upsampling via Joint Bilateral Refinement guided by the full-resolution
 * original RGB photo. Only computes the 5x5 bilateral kernel on boundary transition pixels
 * (~3-8% of pixels) so fine hair strands and sharp clothing/skin edges snap to real photo edges
 * rapidly even on mobile.
 */
export function upsampleAndRefineMaskGuided(
  sourceRgba: Uint8ClampedArray,
  rawMask: Uint8Array | Uint8ClampedArray,
  maskW: number,
  maskH: number,
  dstW: number,
  dstH: number,
  options: GuidedRefineOptions = {}
): Uint8ClampedArray {
  const base = resizeMaskBilinear(rawMask, maskW, maskH, dstW, dstH);
  if (dstW < 5 || dstH < 5) return base;

  const sigmaC = options.sigmaColor ?? 22;
  const invTwoSigmaC2 = 1 / (2 * sigmaC * sigmaC);
  const sigmaS = 1.6;
  const invTwoSigmaS2 = 1 / (2 * sigmaS * sigmaS);

  // Precompute 5x5 spatial kernel weights
  const spatialKernel = new Float32Array(25);
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      spatialKernel[(dy + 2) * 5 + (dx + 2)] = Math.exp(-(dx * dx + dy * dy) * invTwoSigmaS2);
    }
  }

  // Precompute color Gaussian LUT keyed by (d2 >> 3), avoiding Math.exp in inner loop
  const LUT_LEN = 2048;
  const colorLut = new Float32Array(LUT_LEN);
  for (let k = 0; k < LUT_LEN; k++) {
    colorLut[k] = Math.exp(-(k * 8) * invTwoSigmaC2);
  }

  const out = new Uint8ClampedArray(base);
  const stride2 = dstW * 2;

  for (let y = 2; y < dstH - 2; y++) {
    const row = y * dstW;
    for (let x = 2; x < dstW - 2; x++) {
      const i = row + x;
      const cAlpha = base[i];

      // Fast skip for uniform solid interior or pure transparent background
      if (cAlpha >= 249 || cAlpha <= 4) {
        const dH1 = cAlpha - base[i - 2];
        const dH2 = cAlpha - base[i + 2];
        const dV1 = cAlpha - base[i - stride2];
        const dV2 = cAlpha - base[i + stride2];
        if (
          dH1 >= -10 && dH1 <= 10 &&
          dH2 >= -10 && dH2 <= 10 &&
          dV1 >= -10 && dV1 <= 10 &&
          dV2 >= -10 && dV2 <= 10
        ) {
          continue;
        }
      }

      const p = i * 4;
      const cR = sourceRgba[p];
      const cG = sourceRgba[p + 1];
      const cB = sourceRgba[p + 2];

      let sumW = 0;
      let sumA = 0;
      let kIdx = 0;

      for (let dy = -2; dy <= 2; dy++) {
        const nRow = (y + dy) * dstW;
        for (let dx = -2; dx <= 2; dx++) {
          const ni = nRow + (x + dx);
          const np = ni * 4;
          const dR = sourceRgba[np] - cR;
          const dG = sourceRgba[np + 1] - cG;
          const dB = sourceRgba[np + 2] - cB;
          const d2 = dR * dR + dG * dG + dB * dB;
          const lutIdx = d2 >> 3;
          if (lutIdx < LUT_LEN) {
            const w = spatialKernel[kIdx] * colorLut[lutIdx];
            sumW += w;
            sumA += w * base[ni];
          }
          kIdx++;
        }
      }

      if (sumW > 1e-4) {
        const guided = (sumA / sumW + 0.5) | 0;
        out[i] = guided < 0 ? 0 : guided > 255 ? 255 : guided;
      }
    }
  }

  return out;
}

/**
 * Estimates dominant background color from removed/transparent pixels and image corners
 * using a 16x16x16 RGB mode histogram so multi-toned floors/objects don't skew studio green/blue.
 */
export function estimateDominantBackgroundColor(
  rgba: Uint8ClampedArray,
  alpha: Uint8ClampedArray,
  width: number,
  height: number
): [number, number, number] {
  const bins = new Uint32Array(4096);
  const stride = Math.max(1, Math.floor(Math.min(width, height) / 140));
  let totalSamples = 0;

  const cornerBandX = Math.max(2, Math.floor(width * 0.08));
  const cornerBandY = Math.max(2, Math.floor(height * 0.08));

  for (let y = 0; y < height; y += stride) {
    const row = y * width;
    const isTopOrBottom = y < cornerBandY || y >= height - cornerBandY;
    for (let x = 0; x < width; x += stride) {
      const i = row + x;
      const a = alpha[i];
      const isCorner = isTopOrBottom && (x < cornerBandX || x >= width - cornerBandX);
      if (a <= 20 || (isCorner && a <= 45)) {
        const p = i * 4;
        const bin =
          ((rgba[p] >> 4) << 8) |
          ((rgba[p + 1] >> 4) << 4) |
          (rgba[p + 2] >> 4);
        bins[bin] += isCorner ? 3 : 1;
        totalSamples++;
      }
    }
  }

  // Fallback to outer border pixels if almost entire frame is foreground
  if (totalSamples < 4) {
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let count = 0;
    for (let x = 0; x < width; x += stride) {
      const topP = x * 4;
      const botP = ((height - 1) * width + x) * 4;
      sumR += rgba[topP] + rgba[botP];
      sumG += rgba[topP + 1] + rgba[botP + 1];
      sumB += rgba[topP + 2] + rgba[botP + 2];
      count += 2;
    }
    if (count === 0) return [255, 255, 255];
    return [sumR / count, sumG / count, sumB / count];
  }

  // Locate dominant 16x16x16 RGB bucket
  let bestBin = 0;
  let bestWeight = 0;
  for (let b = 0; b < 4096; b++) {
    if (bins[b] > bestWeight) {
      bestWeight = bins[b];
      bestBin = b;
    }
  }

  const peakR = (bestBin >> 8) & 15;
  const peakG = (bestBin >> 4) & 15;
  const peakB = bestBin & 15;

  // Compute exact RGB mean across samples falling inside peak +/- 1 bin neighborhood
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let weightSum = 0;

  for (let y = 0; y < height; y += stride) {
    const row = y * width;
    const isTopOrBottom = y < cornerBandY || y >= height - cornerBandY;
    for (let x = 0; x < width; x += stride) {
      const i = row + x;
      const a = alpha[i];
      const isCorner = isTopOrBottom && (x < cornerBandX || x >= width - cornerBandX);
      if (a <= 20 || (isCorner && a <= 45)) {
        const p = i * 4;
        const r = rgba[p];
        const g = rgba[p + 1];
        const b = rgba[p + 2];
        if (
          Math.abs((r >> 4) - peakR) <= 1 &&
          Math.abs((g >> 4) - peakG) <= 1 &&
          Math.abs((b >> 4) - peakB) <= 1
        ) {
          const w = isCorner ? 3 : 1;
          sumR += r * w;
          sumG += g * w;
          sumB += b * w;
          weightSum += w;
        }
      }
    }
  }

  if (weightSum === 0) return [peakR * 16 + 8, peakG * 16 + 8, peakB * 16 + 8];
  return [sumR / weightSum, sumG / weightSum, sumB / weightSum];
}

/**
 * 2-pass Manhattan distance transform from transparent pixels (alpha <= 20), capped at `maxDist`.
 */
function computeDistanceToTransparent(
  alpha: Uint8ClampedArray,
  width: number,
  height: number,
  maxDist = 10
): Uint8Array {
  const count = width * height;
  const dist = new Uint8Array(count);

  for (let i = 0; i < count; i++) {
    dist[i] = alpha[i] <= 20 ? 0 : maxDist;
  }

  // Forward pass (top-left -> bottom-right)
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      let d = dist[i];
      if (d === 0) continue;
      if (x > 0) {
        const dl = dist[i - 1] + 1;
        if (dl < d) d = dl;
      }
      if (y > 0) {
        const dt = dist[i - width] + 1;
        if (dt < d) d = dt;
      }
      dist[i] = d;
    }
  }

  // Backward pass (bottom-right -> top-left)
  for (let y = height - 1; y >= 0; y--) {
    const row = y * width;
    for (let x = width - 1; x >= 0; x--) {
      const i = row + x;
      let d = dist[i];
      if (d === 0) continue;
      if (x + 1 < width) {
        const dr = dist[i + 1] + 1;
        if (dr < d) d = dr;
      }
      if (y + 1 < height) {
        const db = dist[i + width] + 1;
        if (db < d) d = db;
      }
      dist[i] = d;
    }
  }

  return dist;
}

/**
 * Applies full-resolution edge cleanup + strong background decontamination & despill:
 * 1. Thresholds low alpha (< ~0.08) to 0 and snaps high alpha to 255.
 * 2. Slight safe ~1px rim erosion (preserves 1px thin hair strands) + gentle 0.5-1px edge feather.
 * 3. Dominant background estimation (corners + removed areas).
 * 4. 2-pass distance transform to detect the edge band (alpha < 0.99 or <=3px from transparent)
 *    and spill zone (<=6px from transparent), never altering interior subject colors (>6px).
 * 5. Unmixes background color + suppresses green spill and generic background hue spill.
 */
export function applyAlphaMattingAndDecontaminate(
  sourceRgba: Uint8ClampedArray,
  rawAlpha: Uint8ClampedArray,
  width: number,
  height: number,
  options: AlphaMattingOptions = {}
): Uint8ClampedArray {
  const lowThreshold = options.lowThreshold ?? 20;
  const highThreshold = options.highThreshold ?? 248;
  const featherPasses = Math.max(0, Math.min(3, options.featherPasses ?? 1));
  const erodePasses = Math.max(
    0,
    Math.min(2, options.erodePasses ?? (featherPasses > 0 ? 1 : 0))
  );
  const decontaminateStrength = Math.max(
    0,
    Math.min(1, options.decontaminateStrength ?? 0.92)
  );
  const despillStrength = Math.max(
    0,
    Math.min(1, options.despillStrength ?? 0.96)
  );

  const count = width * height;
  const out = new Uint8ClampedArray(sourceRgba);

  // Step 1: gentler alpha curve (0.02 / 0.98) so jacket interior holes don't get eaten
  const alpha = new Uint8ClampedArray(count);
  if (options.lowThreshold !== undefined || options.highThreshold !== undefined) {
    const lThresh = options.lowThreshold ?? 20;
    const hThresh = options.highThreshold ?? 248;
    const span = Math.max(1, hThresh - lThresh);
    for (let i = 0; i < count; i++) {
      const a = rawAlpha[i];
      if (a <= lThresh) {
        alpha[i] = 0;
      } else if (a >= hThresh) {
        alpha[i] = 255;
      } else {
        alpha[i] = Math.round(((a - lThresh) / span) * 255);
      }
    }
  } else {
    for (let i = 0; i < count; i++) {
      const aNorm = rawAlpha[i] / 255;
      if (aNorm <= 0.02) {
        alpha[i] = 0;
      } else if (aNorm >= 0.98) {
        alpha[i] = 255;
      } else {
        const x = (aNorm - 0.02) / (0.98 - 0.02);
        const smooth = x * x * (3 - 2 * x);
        alpha[i] = (smooth * 255 + 0.5) | 0;
      }
    }
  }

  // Step 1.2: Hole-fill — fill internal low-alpha regions NOT connected to image borders
  if (options.lowThreshold === undefined && options.highThreshold === undefined) {
    const visitedHoles = new Uint8Array(count);
    const holeQueue = new Int32Array(count);
    let hHead = 0;
    let hTail = 0;

    // Push all border pixels with alpha < 200 into queue (boundary flood)
    for (let x = 0; x < width; x++) {
      const topIdx = x;
      const botIdx = (height - 1) * width + x;
      if (alpha[topIdx] < 200 && visitedHoles[topIdx] === 0) {
        visitedHoles[topIdx] = 1;
        holeQueue[hTail++] = topIdx;
      }
      if (alpha[botIdx] < 200 && visitedHoles[botIdx] === 0) {
        visitedHoles[botIdx] = 1;
        holeQueue[hTail++] = botIdx;
      }
    }
    for (let y = 0; y < height; y++) {
      const leftIdx = y * width;
      const rightIdx = y * width + (width - 1);
      if (alpha[leftIdx] < 200 && visitedHoles[leftIdx] === 0) {
        visitedHoles[leftIdx] = 1;
        holeQueue[hTail++] = leftIdx;
      }
      if (alpha[rightIdx] < 200 && visitedHoles[rightIdx] === 0) {
        visitedHoles[rightIdx] = 1;
        holeQueue[hTail++] = rightIdx;
      }
    }

    while (hHead < hTail) {
      const curr = holeQueue[hHead++];
      const cx = curr % width;
      const cy = (curr / width) | 0;

      const neighbors = [
        cx > 0 ? curr - 1 : -1,
        cx + 1 < width ? curr + 1 : -1,
        cy > 0 ? curr - width : -1,
        cy + 1 < height ? curr + width : -1,
      ];

      for (let n = 0; n < 4; n++) {
        const idx = neighbors[n];
        if (idx !== -1 && visitedHoles[idx] === 0 && alpha[idx] < 200) {
          visitedHoles[idx] = 1;
          holeQueue[hTail++] = idx;
        }
      }
    }

    // Any pixel with alpha < 200 NOT reached by border flood is an internal enclosed hole -> fill it to opaque!
    for (let i = 0; i < count; i++) {
      if (alpha[i] < 200 && visitedHoles[i] === 0) {
        alpha[i] = 255;
      }
    }
  }

  // Step 1.5: Border-connected background flood-fill (removes leftover background patches/islands connected to image borders)
  let runFloodFill = options.lowThreshold === undefined && options.highThreshold === undefined;

  if (runFloodFill) {
    const visited = new Uint8Array(count);
    const queue = new Int32Array(count);
    let qHead = 0;
    let qTail = 0;

    // Push all border pixels with low alpha (< 210) into queue
    for (let x = 0; x < width; x++) {
      const topIdx = x;
      const botIdx = (height - 1) * width + x;
      if (alpha[topIdx] < 210 && visited[topIdx] === 0) {
        visited[topIdx] = 1;
        queue[qTail++] = topIdx;
      }
      if (alpha[botIdx] < 210 && visited[botIdx] === 0) {
        visited[botIdx] = 1;
        queue[qTail++] = botIdx;
      }
    }
    for (let y = 0; y < height; y++) {
      const leftIdx = y * width;
      const rightIdx = y * width + (width - 1);
      if (alpha[leftIdx] < 210 && visited[leftIdx] === 0) {
        visited[leftIdx] = 1;
        queue[qTail++] = leftIdx;
      }
      if (alpha[rightIdx] < 210 && visited[rightIdx] === 0) {
        visited[rightIdx] = 1;
        queue[qTail++] = rightIdx;
      }
    }

    while (qHead < qTail) {
      const curr = queue[qHead++];
      alpha[curr] = 0;

      const cx = curr % width;
      const cy = (curr / width) | 0;

      // 4-connected neighbors
      if (cx > 0) {
        const n = curr - 1;
        if (visited[n] === 0 && alpha[n] < 210) {
          visited[n] = 1;
          queue[qTail++] = n;
        }
      }
      if (cx + 1 < width) {
        const n = curr + 1;
        if (visited[n] === 0 && alpha[n] < 210) {
          visited[n] = 1;
          queue[qTail++] = n;
        }
      }
      if (cy > 0) {
        const n = curr - width;
        if (visited[n] === 0 && alpha[n] < 210) {
          visited[n] = 1;
          queue[qTail++] = n;
        }
      }
      if (cy + 1 < height) {
        const n = curr + width;
        if (visited[n] === 0 && alpha[n] < 210) {
          visited[n] = 1;
          queue[qTail++] = n;
        }
      }
    }
  }



  if (featherPasses === 0 && lowThreshold > 0) {
    for (let i = 0; i < count; i++) {
      if (alpha[i] < lowThreshold) alpha[i] = 0;
    }
  }

  // Step 4: estimate dominant background color + build distance-to-transparent map
  const [globalBgR, globalBgG, globalBgB] = estimateDominantBackgroundColor(
    sourceRgba,
    alpha,
    width,
    height
  );
  const bgMax = Math.max(globalBgR, globalBgG, globalBgB);
  const bgMin = Math.min(globalBgR, globalBgG, globalBgB);
  const bgChroma = bgMax - bgMin;
  const bgIsGreen = globalBgG > Math.max(globalBgR, globalBgB) + 8;

  const bgMean = (globalBgR + globalBgG + globalBgB) / 3;
  const bgCr = globalBgR - bgMean;
  const bgCg = globalBgG - bgMean;
  const bgCb = globalBgB - bgMean;
  const bgNormLen = Math.hypot(bgCr, bgCg, bgCb);

  const distMap = computeDistanceToTransparent(alpha, width, height, 10);

  // Step 5: unmix background color in edge band + suppress green/hue spill up to 6px from edges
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

      const dist = distMap[i];
      // Strictly untouched interior subject pixels (alpha=1 and >6px from transparent edge)
      if (aByte === 255 && dist > 6) {
        out[p + 3] = 255;
        continue;
      }

      const origR = sourceRgba[p];
      const origG = sourceRgba[p + 1];
      const origB = sourceRgba[p + 2];

      let resR = origR;
      let resG = origG;
      let resB = origB;

      const isEdgeBand = aByte < 252 || dist <= 3;

      if (isEdgeBand && decontaminateStrength > 0) {
        const aNorm = aByte / 255;

        let locBgR = globalBgR;
        let locBgG = globalBgG;
        let locBgB = globalBgB;
        let bgCount = 0;
        let sumBgR = 0;
        let sumBgG = 0;
        let sumBgB = 0;

        let fgCount = 0;
        let sumFgR = 0;
        let sumFgG = 0;
        let sumFgB = 0;

        const rSearch = 3;
        const yMin = y > rSearch ? y - rSearch : 0;
        const yMax = y + rSearch < height ? y + rSearch : height - 1;
        const xMin = x > rSearch ? x - rSearch : 0;
        const xMax = x + rSearch < width ? x + rSearch : width - 1;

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
            } else if (na >= 242 && distMap[ni] >= 2) {
              sumFgR += sourceRgba[np];
              sumFgG += sourceRgba[np + 1];
              sumFgB += sourceRgba[np + 2];
              fgCount++;
            }
          }
        }

        // Fallback to any solid neighbor if no >=2px deep foreground pixel found in 7x7
        if (fgCount === 0) {
          for (let ny = yMin; ny <= yMax; ny++) {
            const nrow = ny * width;
            for (let nx = xMin; nx <= xMax; nx++) {
              const ni = nrow + nx;
              if (alpha[ni] >= 225) {
                const np = ni * 4;
                sumFgR += sourceRgba[np];
                sumFgG += sourceRgba[np + 1];
                sumFgB += sourceRgba[np + 2];
                fgCount++;
              }
            }
          }
        }

        if (bgCount >= 2) {
          locBgR = sumBgR / bgCount;
          locBgG = sumBgG / bgCount;
          locBgB = sumBgB / bgCount;
        }

        if (aByte < 252) {
          const invA = aNorm > 0.18 ? aNorm : 0.18;
          let unR = (origR - (1 - aNorm) * locBgR) / invA;
          let unG = (origG - (1 - aNorm) * locBgG) / invA;
          let unB = (origB - (1 - aNorm) * locBgB) / invA;

          unR = unR < 0 ? 0 : unR > 255 ? 255 : unR;
          unG = unG < 0 ? 0 : unG > 255 ? 255 : unG;
          unB = unB < 0 ? 0 : unB > 255 ? 255 : unB;

          if (fgCount > 0 && aNorm < 0.82) {
            const fgMix = (1 - aNorm) * 0.58;
            unR = unR * (1 - fgMix) + (sumFgR / fgCount) * fgMix;
            unG = unG * (1 - fgMix) + (sumFgG / fgCount) * fgMix;
            unB = unB * (1 - fgMix) + (sumFgB / fgCount) * fgMix;
          }

          const strength = decontaminateStrength * (1 - aNorm * 0.35);
          resR = origR + (unR - origR) * strength;
          resG = origG + (unG - origG) * strength;
          resB = origB + (unB - origB) * strength;
        } else if (fgCount > 0) {
          // Opaque rim pixel (dist <= 3): remove residual optical/JPEG background bleed
          const fgR = sumFgR / fgCount;
          const fgG = sumFgG / fgCount;
          const fgB = sumFgB / fgCount;
          const dBg2 =
            (origR - locBgR) * (origR - locBgR) +
            (origG - locBgG) * (origG - locBgG) +
            (origB - locBgB) * (origB - locBgB);
          const dFg2 =
            (origR - fgR) * (origR - fgR) +
            (origG - fgG) * (origG - fgG) +
            (origB - fgB) * (origB - fgB);
          if (dBg2 < dFg2 * 1.45) {
            const rimWeight = ((4 - dist) / 4) * 0.48 * decontaminateStrength;
            resR = origR + (fgR - origR) * rimWeight;
            resG = origG + (fgG - origG) * rimWeight;
            resB = origB + (fgB - origB) * rimWeight;
          }
        }
      }

      // Step 6: strong green-spill + generic background-hue spill suppression
      if (despillStrength > 0) {
        const edgeFactor =
          isEdgeBand ? 1.0 : Math.max(0, 1 - (dist - 3) / 4);

        if (edgeFactor > 0) {
          const maxRB = resR > resB ? resR : resB;
          const greenExcess = resG - maxRB;

          const pMean = (resR + resG + resB) / 3;
          const pCr = resR - pMean;
          const pCg = resG - pMean;
          const pCb = resB - pMean;
          const pNormLen = Math.hypot(pCr, pCg, pCb);
          const chromaCos =
            bgNormLen > 8 && pNormLen > 6
              ? (pCr * bgCr + pCg * bgCg + pCb * bgCb) / (pNormLen * bgNormLen)
              : 0;

          const greenThreshold = isEdgeBand ? 4 : 12;
          if (
            greenExcess > greenThreshold &&
            (isEdgeBand || bgIsGreen || chromaCos > 0.6)
          ) {
            const spillRatio = (bgIsGreen ? 1.0 : 0.9) * edgeFactor * despillStrength;
            resG -= greenExcess * spillRatio;
          } else if (!bgIsGreen && bgChroma > 24 && chromaCos > 0.78 && dist <= 5) {
            // Generic hue spill suppression for non-green colored backgrounds (blue, red, yellow, etc.)
            const proj =
              ((pCr * bgCr + pCg * bgCg + pCb * bgCb) / (bgNormLen * bgNormLen)) *
              bgNormLen;
            if (proj > 4) {
              const unitR = bgCr / bgNormLen;
              const unitG = bgCg / bgNormLen;
              const unitB = bgCb / bgNormLen;
              const removeAmt = proj * 0.78 * edgeFactor * despillStrength;
              resR -= unitR * removeAmt;
              resG -= unitG * removeAmt;
              resB -= unitB * removeAmt;
            }
          }
        }
      }

      out[p] = resR < 0 ? 0 : resR > 255 ? 255 : (resR + 0.5) | 0;
      out[p + 1] = resG < 0 ? 0 : resG > 255 ? 255 : (resG + 0.5) | 0;
      out[p + 2] = resB < 0 ? 0 : resB > 255 ? 255 : (resB + 0.5) | 0;
      out[p + 3] = aByte;
    }
  }

  return out;
}
