import test from 'node:test';
import assert from 'node:assert/strict';
import { stitchLayout, overlapCut, ROW } from '../src/lib/images.ts';

test('stacks pictures at the narrowest width without gaps', () => {
  assert.deepEqual(stitchLayout([{ width: 200, height: 100 }, { width: 100, height: 33 }]), {
    width: 100,
    height: 83,
    rows: [{ y: 0, height: 50 }, { y: 50, height: 33 }],
  });
});

const rows = values => Uint8Array.from(values.flatMap(v => Array(ROW).fill(v)));
const line = i => (i * 37) % 251;
const range = (from, to) => Array.from({ length: to - from }, (_, i) => line(from + i));

test('cuts the scrolled overlap and keeps one header and footer', () => {
  const header = [3, 3, 3], footer = [250, 250];
  const a = rows([...header, ...range(10, 90), ...footer]);
  const b = rows([...header, ...range(60, 140), ...footer]);
  // a keeps lines 10..89, b continues at line 90.
  assert.deepEqual(overlapCut(a, b), { end: 83, start: 33 });
});

test('leaves unrelated and blank pictures alone', () => {
  const other = Array.from({ length: 80 }, (_, i) => (i * 101 + 17) % 241);
  assert.equal(overlapCut(rows(range(0, 80)), rows(other)), undefined);
  assert.equal(overlapCut(rows(Array(80).fill(255)), rows(Array(80).fill(255))), undefined);
});
