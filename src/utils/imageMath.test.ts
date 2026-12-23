import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDownloadFilename,
  calculateTargetDimensions,
  computeStepwiseSizes,
  estimateEncodedBytes,
  extensionForFormat,
  formatFileSize,
  isValidImageFile,
  RESOLUTION_LONG_SIDE,
} from './imageMath';

test('calculateTargetDimensions keeps exact aspect ratio for 4K landscape, portrait, and square', () => {
  assert.deepEqual(calculateTargetDimensions(1920, 1080, RESOLUTION_LONG_SIDE['4k']), {
    width: 3840,
    height: 2160,
  });
  assert.deepEqual(calculateTargetDimensions(900, 1600, RESOLUTION_LONG_SIDE['4k']), {
    width: 2160,
    height: 3840,
  });
  assert.deepEqual(calculateTargetDimensions(640, 640, RESOLUTION_LONG_SIDE['2k']), {
    width: 2560,
    height: 2560,
  });
  assert.deepEqual(calculateTargetDimensions(4000, 3000, RESOLUTION_LONG_SIDE.hd), {
    width: 1920,
    height: 1440,
  });
});

test('computeStepwiseSizes inserts intermediate steps for large upscales and finishes at exact target', () => {
  const steps = computeStepwiseSizes(500, 500, 3840, 3840);
  assert.ok(steps.length >= 3);
  assert.deepEqual(steps[steps.length - 1], { width: 3840, height: 3840 });
  for (let i = 1; i < steps.length; i++) {
    assert.ok(steps[i].width >= steps[i - 1].width);
    assert.ok(steps[i].width / steps[i - 1].width <= 2.0);
  }
});

test('formatFileSize formats bytes, KB, and MB cleanly', () => {
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(1536), '1.5 KB');
  assert.equal(formatFileSize(250 * 1024), '250 KB');
  assert.equal(formatFileSize(2.5 * 1024 * 1024), '2.50 MB');
});

test('buildDownloadFilename sanitizes names and attaches correct extension', () => {
  assert.equal(buildDownloadFilename('My Product Shot!.jpg', 'no-bg', 'png'), 'My-Product-Shot-no-bg.png');
  assert.equal(buildDownloadFilename('portrait.webp', '4k', extensionForFormat('image/jpeg')), 'portrait-4k.jpg');
  assert.equal(buildDownloadFilename('   ', '2k', 'webp'), 'photo-2k.webp');
});

test('isValidImageFile allows only JPG/PNG/WEBP', () => {
  assert.equal(isValidImageFile('image/jpeg'), true);
  assert.equal(isValidImageFile('image/png'), true);
  assert.equal(isValidImageFile('image/webp'), true);
  assert.equal(isValidImageFile('image/gif'), false);
  assert.equal(isValidImageFile('application/pdf'), false);
  assert.equal(isValidImageFile('', 'photo.webp'), true);
});

test('estimateEncodedBytes scales with format and quality', () => {
  const lowJpg = estimateEncodedBytes(3840, 2160, 'image/jpeg', 60);
  const highJpg = estimateEncodedBytes(3840, 2160, 'image/jpeg', 95);
  const webp = estimateEncodedBytes(3840, 2160, 'image/webp', 85);
  assert.ok(highJpg > lowJpg);
  assert.ok(webp < estimateEncodedBytes(3840, 2160, 'image/png', 100));
});
