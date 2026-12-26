import test from 'node:test';
import assert from 'node:assert/strict';
import { solved, isSolved, slide, shuffle } from '../src/lib/puzzle.ts';

test('slides a whole row or column and rejects diagonal picks', () => {
  const board = solved(3);
  assert.equal(slide(board, 3, 4), false);
  assert.equal(slide(board, 3, 8), false);
  assert.equal(slide(board, 3, 6), true);
  assert.deepEqual(board, [0, 1, 2, 3, 4, 5, 8, 6, 7]);
});

// A sliding board is reachable only if permutation parity matches the gap's distance from home.
function solvable(board, n) {
  let swaps = 0;
  const copy = [...board];
  for (let i = 0; i < copy.length; i++) while (copy[i] !== i) {
    const j = copy[i];
    [copy[i], copy[j]] = [copy[j], j];
    swaps++;
  }
  const gap = board.indexOf(n * n - 1);
  return swaps % 2 === (n - 1 - Math.floor(gap / n) + n - 1 - (gap % n)) % 2;
}

test('shuffles are unsolved but solvable', () => {
  for (const n of [3, 4]) for (let i = 0; i < 50; i++) {
    const board = shuffle(n);
    assert.ok(!isSolved(board));
    assert.ok(solvable(board, n));
  }
});
