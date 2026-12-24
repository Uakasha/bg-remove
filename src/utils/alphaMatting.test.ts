import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAlphaMattingAndDecontaminate,
  resizeMaskBilinear,
  upsampleAndRefineMaskGuided,
} from './alphaMatting';

test('resizeMaskBilinear smoothly interpolates mask dimensions', () => {
  const src = new Uint8ClampedArray([0, 255, 0, 255]);
  const dst = resizeMaskBilinear(src, 2, 2, 3, 2);
  assert.equal(dst.length, 6);
  assert.equal(dst[0], 0);
  assert.equal(dst[1], 128);
  assert.equal(dst[2], 255);
});

test('applyAlphaMattingAndDecontaminate thresholds low alpha to zero and clamps solid alpha to 255', () => {
  const w = 4;
  const h = 4;
  const rgba = new Uint8ClampedArray(w * h * 4);
  const mask = new Uint8ClampedArray(w * h);

  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = 200;
    rgba[i * 4 + 1] = 200;
    rgba[i * 4 + 2] = 200;
    rgba[i * 4 + 3] = 255;
    mask[i] = 8; // below default lowThreshold (20)
  }
  mask[5] = 250; // interior solid
  mask[6] = 252;

  const res = applyAlphaMattingAndDecontaminate(rgba, mask, w, h, {
    lowThreshold: 14,
    highThreshold: 244,
    featherPasses: 0,
  });
  assert.equal(res[3], 0); // low noise removed
  assert.equal(res[5 * 4 + 3], 255); // solid kept
  assert.equal(res[6 * 4 + 3], 255);
});

test('applyAlphaMattingAndDecontaminate unmultiplies bright white halo from dark foreground edges', () => {
  const w = 5;
  const h = 1;
  // Background is pure white (255,255,255), foreground is pure black (10,10,10)
  // Edge pixel at x=2 is blended at alpha=0.5 => ~132
  const rgba = new Uint8ClampedArray([
    255, 255, 255, 255,
    255, 255, 255, 255,
    132, 132, 132, 255,
    10, 10, 10, 255,
    10, 10, 10, 255,
  ]);
  const mask = new Uint8ClampedArray([0, 0, 128, 255, 255]);

  const res = applyAlphaMattingAndDecontaminate(rgba, mask, w, h, {
    featherPasses: 0,
    decontaminateStrength: 1,
    lowThreshold: 20,
    highThreshold: 248,
  });
  // Decontaminated edge pixel should be significantly darker than the raw 132 white-fringed blend
  assert.ok(res[2 * 4] < 120, `Expected edge R < 120, got ${res[2 * 4]}`);
  assert.ok(res[2 * 4 + 3] > 100 && res[2 * 4 + 3] < 160);
});

test('upsampleAndRefineMaskGuided aligns coarse mask edge to sharp high-res photo boundary', () => {
  const w = 12;
  const h = 12;
  const rgba = new Uint8ClampedArray(w * h * 4);
  // Left half x < 6 is bright green background (30, 210, 40), right half x >= 6 is dark hair (20, 20, 25)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      if (x < 6) {
        rgba[p] = 30;
        rgba[p + 1] = 210;
        rgba[p + 2] = 40;
      } else {
        rgba[p] = 20;
        rgba[p + 1] = 20;
        rgba[p + 2] = 25;
      }
      rgba[p + 3] = 255;
    }
  }
  // Coarse 4x4 mask blurs over boundary (col 0=0, col 1=110, col 2=220, col 3=255)
  const rawMask = new Uint8ClampedArray([
    0, 110, 220, 255,
    0, 110, 220, 255,
    0, 110, 220, 255,
    0, 110, 220, 255,
  ]);
  const base = resizeMaskBilinear(rawMask, 4, 4, w, h);
  const refined = upsampleAndRefineMaskGuided(rgba, rawMask, 4, 4, w, h);

  // Pixel x=4, y=6 is green background; guided filter should pull its alpha lower than raw bilinear
  const bgIdx = 6 * w + 4;
  assert.ok(
    refined[bgIdx] < base[bgIdx],
    `Expected guided alpha (${refined[bgIdx]}) < bilinear (${base[bgIdx]}) on green bg pixel`
  );
  // Pixel x=7, y=6 is dark foreground; guided filter should keep/lift its alpha higher than or close to solid
  const fgIdx = 6 * w + 7;
  assert.ok(refined[fgIdx] > refined[bgIdx] + 80);
});

test('applyAlphaMattingAndDecontaminate suppresses green spill at edges without altering deep interior green', () => {
  const w = 20;
  const h = 12;
  const rgba = new Uint8ClampedArray(w * h * 4);
  const mask = new Uint8ClampedArray(w * h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = i * 4;
      if (x < 5) {
        // Pure green backdrop
        rgba[p] = 35;
        rgba[p + 1] = 215;
        rgba[p + 2] = 45;
        mask[i] = 0;
      } else if (x === 5 || x === 6) {
        // Edge pixels with heavy green spill over dark suit/hair (35, 130, 40)
        rgba[p] = 35;
        rgba[p + 1] = 135;
        rgba[p + 2] = 40;
        mask[i] = x === 5 ? 160 : 255;
      } else {
        // Deep interior genuine green subject (>6px from transparent edge, e.g. x >= 12)
        rgba[p] = 40;
        rgba[p + 1] = 180;
        rgba[p + 2] = 50;
        mask[i] = 255;
      }
      rgba[p + 3] = 255;
    }
  }

  const res = applyAlphaMattingAndDecontaminate(rgba, mask, w, h);

  // Edge pixel at x=6, y=6 (<=2px from transparent edge) must have green spill suppressed!
  const edgeP = (6 * w + 6) * 4;
  const edgeSpill = res[edgeP + 1] - Math.max(res[edgeP], res[edgeP + 2]);
  assert.ok(edgeSpill < 20, `Expected green spill < 20 at edge, got ${edgeSpill}`);

  // Deep interior green at x=15, y=6 (>6px from edge) must be completely untouched!
  const deepP = (6 * w + 15) * 4;
  assert.equal(res[deepP], 40);
  assert.equal(res[deepP + 1], 180);
  assert.equal(res[deepP + 2], 50);
  assert.equal(res[deepP + 3], 255);
});

