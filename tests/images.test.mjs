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

// Each value becomes its own 32-cell pattern, so different lines really look different.
const rows = values => Uint8Array.from(values.flatMap(v =>
  Array.from({ length: ROW }, (_, x) => v === 255 ? 255 : (Math.imul(v * 131 + x + 1, 2654435761) >>> 24))));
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

test('tolerates a changed status bar and a floating button above the footer', () => {
  const a = rows([10, 90, 30, ...range(10, 90), 250, 250]);
  const b = rows([200, 40, 180, ...range(40, 120), 250, 250]);
  a.fill(128, 70 * ROW, 76 * ROW); // button covers part of the overlap in a
  const cut = overlapCut(a, b);
  // Any seam is right as long as both sides continue with the same line.
  assert.equal(cut.end - cut.start, 30);
  assert.ok(cut.end > 33 && cut.end <= 70);
});
