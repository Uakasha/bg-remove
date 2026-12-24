import assert from 'node:assert/strict';
import test from 'node:test';
import { isMobileOrSlowDevice } from './deviceDetection';

const DESKTOP_BASELINE = {
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36',
  platform: 'Win32',
  mobileUaData: false,
  hasTouch: false,
  screenWidth: 1920,
  innerWidth: 1440,
  saveData: false,
  effectiveType: '4g',
  deviceMemory: 16,
  hardwareConcurrency: 12,
};

test('returns false for fast desktop-class device', () => {
  assert.equal(isMobileOrSlowDevice(DESKTOP_BASELINE), false);
});

test('returns true for mobile user agent', () => {
  assert.equal(
    isMobileOrSlowDevice({
      ...DESKTOP_BASELINE,
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36',
    }),
    true
  );
});

test('returns true for touch device with screen width <= 820', () => {
  assert.equal(
    isMobileOrSlowDevice({
      ...DESKTOP_BASELINE,
      hasTouch: true,
      screenWidth: 820,
      innerWidth: 820,
    }),
    true
  );
});

test('returns false for touch desktop monitor wider than 820px', () => {
  assert.equal(
    isMobileOrSlowDevice({
      ...DESKTOP_BASELINE,
      hasTouch: true,
      screenWidth: 1440,
      innerWidth: 1280,
    }),
    false
  );
});

test('returns true when saveData is enabled', () => {
  assert.equal(
    isMobileOrSlowDevice({
      ...DESKTOP_BASELINE,
      saveData: true,
    }),
    true
  );
});

test('returns true on 2g or 3g network', () => {
  assert.equal(isMobileOrSlowDevice({ ...DESKTOP_BASELINE, effectiveType: '3g' }), true);
  assert.equal(isMobileOrSlowDevice({ ...DESKTOP_BASELINE, effectiveType: '2g' }), true);
  assert.equal(isMobileOrSlowDevice({ ...DESKTOP_BASELINE, effectiveType: 'slow-2g' }), true);
});

test('returns true when deviceMemory <= 4 or hardwareConcurrency <= 4', () => {
  assert.equal(isMobileOrSlowDevice({ ...DESKTOP_BASELINE, deviceMemory: 4 }), true);
  assert.equal(isMobileOrSlowDevice({ ...DESKTOP_BASELINE, hardwareConcurrency: 4 }), true);
});
