import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAlphaMattingAndDecontaminate, resizeMaskBilinear } from './alphaMatting';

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
    mask[i] = 8; // below default lowThreshold (14)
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
  });
  // Decontaminated edge pixel should be significantly darker than the raw 132 white-fringed blend
  assert.ok(res[2 * 4] < 60, `Expected edge R < 60, got ${res[2 * 4]}`);
  assert.ok(res[2 * 4 + 3] > 100 && res[2 * 4 + 3] < 160);
});
