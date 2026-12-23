import test from 'node:test';
import assert from 'node:assert/strict';
import { applyColorEnhance, applyUnsharpMask } from './upscaleFilters';

test('applyUnsharpMask sharpens edge contrast without corrupting alpha', () => {
  const w = 3;
  const h = 3;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const val = i === 4 ? 180 : 100;
    rgba[i * 4] = val;
    rgba[i * 4 + 1] = val;
    rgba[i * 4 + 2] = val;
    rgba[i * 4 + 3] = 200;
  }

  const out = applyUnsharpMask(rgba, w, h, 0.5);
  assert.ok(out[4 * 4] > 180, 'Center brighter pixel should be sharpened upward');
  assert.equal(out[4 * 4 + 3], 200, 'Alpha channel must stay untouched');
});

test('applyColorEnhance slightly boosts contrast and saturation within bounds', () => {
  const rgba = new Uint8ClampedArray([
    180, 120, 100, 255,
    255, 255, 255, 255,
    0, 0, 0, 255,
  ]);
  const out = applyColorEnhance(rgba, 1.08, 1.12);
  assert.ok(out[0] > 180); // warm red pushed higher
  assert.equal(out[4], 255); // clamped at 255
  assert.equal(out[8], 0); // clamped at 0
  assert.equal(out[3], 255);
});
