/**
 * Light convolution unsharp mask (3x3 Laplacian high-pass blend) for crisp upscaled photos.
 * Keeps alpha untouched and avoids harsh halos by capping delta safely.
 */
export function applyUnsharpMask(
  source: Uint8ClampedArray,
  width: number,
  height: number,
  amount = 0.28
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(source);
  if (width < 3 || height < 3 || amount <= 0) {
    return out;
  }

  const clampDelta = 38;
  const rowStride = width * 4;

  for (let y = 1; y < height - 1; y++) {
    const rowOff = y * rowStride;
    for (let x = 1; x < width - 1; x++) {
      const i = rowOff + x * 4;

      for (let c = 0; c < 3; c++) {
        const center = source[i + c];
        const blur =
          (center * 4 +
            (source[i - 4 + c] +
              source[i + 4 + c] +
              source[i - rowStride + c] +
              source[i + rowStride + c]) *
              2 +
            source[i - rowStride - 4 + c] +
            source[i - rowStride + 4 + c] +
            source[i + rowStride - 4 + c] +
            source[i + rowStride + 4 + c]) /
          16;

        let delta = (center - blur) * amount;
        if (delta > clampDelta) delta = clampDelta;
        else if (delta < -clampDelta) delta = -clampDelta;

        const val = center + delta;
        out[i + c] = val < 0 ? 0 : val > 255 ? 255 : Math.round(val);
      }
    }
  }

  return out;
}

/**
 * Applies subtle contrast and saturation enhancement in-place or onto a buffer.
 * `contrast`: multiplier around 1.0 (e.g. 1.05 = +5% contrast).
 * `saturation`: multiplier around 1.0 (e.g. 1.06 = +6% saturation).
 */
export function applyColorEnhance(
  rgba: Uint8ClampedArray,
  contrast = 1.045,
  saturation = 1.06
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba);
  const len = out.length;

  for (let i = 0; i < len; i += 4) {
    let r = (out[i] - 128) * contrast + 128;
    let g = (out[i + 1] - 128) * contrast + 128;
    let b = (out[i + 2] - 128) * contrast + 128;

    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    r = luma + (r - luma) * saturation;
    g = luma + (g - luma) * saturation;
    b = luma + (b - luma) * saturation;

    out[i] = r < 0 ? 0 : r > 255 ? 255 : Math.round(r);
    out[i + 1] = g < 0 ? 0 : g > 255 ? 255 : Math.round(g);
    out[i + 2] = b < 0 ? 0 : b > 255 ? 255 : Math.round(b);
  }

  return out;
}
