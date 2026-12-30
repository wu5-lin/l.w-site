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

test('Rust SIMD and fallback agree on cuts, noise, blank rows and unequal heights', async () => {
  const {readFile} = await import('node:fs/promises');
  const bytes = await readFile(new URL('../src/lib/overlap.wasm', import.meta.url));
  const {instance} = await WebAssembly.instantiate(bytes);
  const {buffer, memory, overlap} = instance.exports;
  const input = new Uint8Array(memory.buffer, buffer());
  for (const offset of [1, 8, 23, 40, 63, 89, 100]) {
    const a = rows(range(0, 112));
    const b = rows(range(offset, 162));
    b.fill(128, ROW*4, ROW*7);
    for (const [first, second] of [[a,b], [b,a], [a,rows(Array(80).fill(255))]]) {
      input.set(first);
      input.set(second, first.length);
      const cut = overlap(first.length/ROW, second.length/ROW);
      assert.deepEqual(cut ? {end: cut>>>16, start: cut&65535} : undefined, overlapCut(first, second));
    }
  }
  assert.equal(overlap(32768, 10), 0);
});

test('cancel stops a pending lane and blocked workers use the local implementation', async () => {
  const {taskLane} = await import('../src/lib/task-lane.ts');
  const controller = new AbortController();
  let stopped = false;
  const run = taskLane(() => ({postMessage(){},terminate(){stopped=true}}), async x=>x, controller.signal);
  const pending = run(1);
  controller.abort();
  await assert.rejects(pending, {name:'AbortError'});
  assert(stopped);
  const local = taskLane(()=>{throw Error('blocked')}, async x=>x+1, new AbortController().signal);
  assert.equal(await local(3),4);
});
