import test from 'node:test';
import assert from 'node:assert/strict';
import { autoScene, greeting, sceneNames } from '../src/lib/landscape.ts';

test('Every month and hour has a painting and a greeting', () => {
  for (let m = 1; m <= 12; m++) for (let h = 0; h < 24; h++) {
    assert.ok(sceneNames[autoScene(m, h)]);
    assert.match(greeting(m, h), /。$/);
  }
  assert.equal(sceneNames[autoScene(12, 22)], '极光雪夜');
  assert.equal(sceneNames[autoScene(7, 22)], '星夜灯塔');
  assert.equal(sceneNames[autoScene(4, 6)], '晨风漫游');
  assert.equal(sceneNames[autoScene(4, 9)], '晨风漫游');
  assert.equal(sceneNames[autoScene(4, 10)], '云水青山');
  assert.equal(sceneNames[autoScene(4, 17)], '日落松林');
});
