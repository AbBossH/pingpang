import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ratingDelta, ratingProgress, winner } from '../rules.js';

test('三局两胜和延长局', () => {
  assert.equal(winner([[11,8],[8,11],[14,12]]), 0);
  assert.equal(winner([[8,11],[10,12]]), 1);
  for (const games of [[[11,10],[11,8]], [[12,9],[11,9]], [[11,0],[11,0],[11,0]], [[11,0],[0,11]], [[11,-1],[11,3]]]) {
    assert.equal(winner(games), null);
  }
});

test('等分及实力不同的 Elo 变化', () => {
  assert.equal(ratingDelta(1500, 1500), 16);
  assert.equal(ratingDelta(1500, 1900), 29);
  assert.equal(ratingDelta(1900, 1500), 3);
  assert.equal(ratingDelta(1500, 1700), 24);
  assert.equal(ratingDelta(1700, 1500), 8);
});

test('称号按当前分数升降，最低档和最高档均可显示', () => {
  assert.equal(ratingProgress(540).pointsToNext, 360);
  for (const threshold of [900, 1200, 1500, 1700, 1900]) {
    assert.equal(ratingProgress(threshold - 1).pointsToNext, 1);
    assert.equal(ratingProgress(threshold - 1).nextLevel, ratingProgress(threshold).level);
  }
  assert.deepEqual(ratingProgress(1500), {level:'实力球手',nextLevel:'业余高手',pointsToNext:200});
  assert.equal(ratingProgress(2010).nextLevel, null);
});

test('报名积分段覆盖各边界且互斥', async () => {
  const { divisions, eligible } = await import('../rules.js');
  for (const [rating, group] of [[1499,'丁'],[1500,'丙'],[1699,'丙'],[1700,'乙'],[1899,'乙'],[1900,'甲']]) {
    assert.equal(eligible(divisions[0], rating), true);
    assert.deepEqual(divisions.slice(1).filter(d => eligible(d, rating)).map(d => d.name[0]), [group]);
  }
});
