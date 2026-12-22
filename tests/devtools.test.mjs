import test from 'node:test';
import assert from 'node:assert/strict';
import { formatJson, toBase64, fromBase64, toDate, password } from '../src/lib/devtools.ts';

test('JSON formatting keeps digits and strings, rejects invalid input', () => {
  const src = '{"id":12345678901234567890,"a":[],"s":"x, {y}: \\" z","n":1.50}';
  assert.equal(formatJson(src, 0), src);
  assert.equal(formatJson(formatJson(src), 0), src);
  assert.equal(formatJson('[1,{}]'), '[\n  1,\n  {}\n]');
  assert.throws(() => formatJson('{a:1}'));
});

test('Base64 round-trips Chinese and accepts URL-safe input', () => {
  assert.equal(fromBase64(toBase64('网络 ✓')), '网络 ✓');
  assert.equal(fromBase64('Pz8_'), '???');
});

test('Timestamps in seconds and milliseconds, password length', () => {
  assert.equal(toDate('1700000000').getTime(), 1700000000000);
  assert.equal(toDate('1700000000000').getTime(), 1700000000000);
  assert.throws(() => toDate('abc'));
  assert.equal(password(24).length, 24);
});
