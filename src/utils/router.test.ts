import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRoute } from './router';

test('normalizeRoute resolves known routes and trailing slashes', () => {
  assert.equal(normalizeRoute('/'), '/');
  assert.equal(normalizeRoute(''), '/');
  assert.equal(normalizeRoute('/background-remove'), '/background-remove');
  assert.equal(normalizeRoute('/background-remove/'), '/background-remove');
  assert.equal(normalizeRoute('/4k-photo-converter'), '/4k-photo-converter');
  assert.equal(normalizeRoute('/4k-photo-converter/'), '/4k-photo-converter');
  assert.equal(normalizeRoute('/tareeqa'), '/tareeqa');
  assert.equal(normalizeRoute('/how-it-works'), '/tareeqa');
});

test('normalizeRoute falls back unknown routes to home', () => {
  assert.equal(normalizeRoute('/unknown-page'), '/');
});
