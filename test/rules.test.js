import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  winner,
  isCleanSweep,
  matchPointMargin,
  calculateQrMatch,
  effectiveRd,
  ratingConfidence,
  repeatDecayFactor,
  effectiveEntryRating,
  divisions,
  checkDivisionEligibility,
  qpForPlacement,
  seasonQpTotal,
  computeSquadQr,
  computeClubScores,
  clubTeamEloDelta,
  ratingProgress,
} from '../rules.js';

test('三局两胜与五局三胜比分校验、横扫与局差统计', () => {
  assert.equal(winner([[11, 8], [8, 11], [14, 12]], 3), 0);
  assert.equal(winner([[8, 11], [10, 12]], 3), 1);
  assert.equal(winner([[11, 5], [11, 6], [9, 11], [11, 7]], 5), 0);
  assert.equal(isCleanSweep([[11, 4], [11, 5]], 3), true);
  assert.equal(isCleanSweep([[11, 8], [8, 11], [11, 6]], 3), false);
  assert.equal(matchPointMargin([[11, 4], [11, 5]]), 13);

  for (const games of [
    [[11, 10], [11, 8]],
    [[12, 9], [11, 9]],
    [[11, 0], [11, 0], [11, 0]],
    [[11, 0], [0, 11]],
    [[11, -1], [11, 3]],
  ]) {
    assert.equal(winner(games, 3), null);
  }
});

test('QR+RD 贝叶斯收敛：低报新人 4–5 场快速校准，稳定期温和且局分克制', () => {
  // Undercover 1750 player starting at 1200 (RD=220) beating 1600..1750 opponents (RD=70)
  let player = { rating: 1200, rd: 220 };
  const opponents = [1600, 1650, 1700, 1750, 1750];
  for (const oppRating of opponents) {
    const res = calculateQrMatch({
      winner: player,
      loser: { rating: oppRating, rd: 70 },
      tierWeight: 1.0,
      repeatFactor: 1.0,
      games: [[11, 4], [11, 5]],
    });
    player = { rating: res.winnerAfter, rd: res.winnerRdAfter };
  }
  assert.ok(player.rating >= 1700, `Expected rapid calibration >= 1700, got ${player.rating}`);
  assert.ok(player.rd < 220);

  // Stable equal players (RD=65) at T2 move modestly (±11..13) regardless of 11-0 sweep
  const closeWin = calculateQrMatch({
    winner: { rating: 1500, rd: 65 },
    loser: { rating: 1500, rd: 65 },
    tierWeight: 1.0,
    games: [[11, 9], [11, 9]],
  });
  const sweepWin = calculateQrMatch({
    winner: { rating: 1500, rd: 65 },
    loser: { rating: 1500, rd: 65 },
    tierWeight: 1.0,
    games: [[11, 0], [11, 1]],
  });
  assert.equal(closeWin.winnerDelta, sweepWin.winnerDelta);
  assert.ok(closeWin.winnerDelta >= 10 && closeWin.winnerDelta <= 14);
});

test('休眠期（>90天）不扣 QR 只放大 RD，并标记待激活状态', () => {
  const now = new Date('2026-12-01T00:00:00Z');
  const recent = new Date('2026-10-15T00:00:00Z');
  const old = new Date('2026-06-01T00:00:00Z');
  assert.equal(effectiveRd(65, recent, now), 65);
  assert.equal(ratingConfidence(65, recent, now).code, 'stable');

  const dormantConf = ratingConfidence(65, old, now);
  assert.equal(dormantConf.code, 'dormant');
  assert.equal(dormantConf.label, '久未参赛');
  assert.ok(dormantConf.effectiveRd > 65);
});

test('反作弊：30天同对手频次衰减、峰值锁组与两次夺冠毕业升组', () => {
  assert.equal(repeatDecayFactor(0), 1.0);
  assert.equal(repeatDecayFactor(2), 1.0);
  assert.equal(repeatDecayFactor(3), 0.5);
  assert.equal(repeatDecayFactor(4), 0.25);
  assert.equal(repeatDecayFactor(5), 0);

  const sandbagger = { rating: 1540, peak_rating_12m: 1750, rating_floor: 400 };
  assert.equal(effectiveEntryRating(sandbagger), 1690);
  const u1600 = divisions.find(d => d.short === 'U1600');
  const peakBlocked = checkDivisionEligibility(u1600, sandbagger, []);
  assert.equal(peakBlocked.eligible, false);
  assert.match(peakBlocked.reason, /1690/);

  const normal = { rating: 1520, peak_rating_12m: 1520, rating_floor: 400 };
  assert.equal(checkDivisionEligibility(u1600, normal, []).eligible, true);
  const graduatedBlocked = checkDivisionEligibility(u1600, normal, ['进阶组 U1600']);
  assert.equal(graduatedBlocked.eligible, false);
  assert.match(graduatedBlocked.reason, /毕业/);
});

test('赛季 QP Best-8 累计、段位边界与俱乐部双维评分均衡梯队', () => {
  assert.equal(qpForPlacement('T0', 'champion'), 0);
  assert.equal(qpForPlacement('T2', 'champion'), 100);
  assert.equal(qpForPlacement('T4', 'runner_up'), 420);

  const awards = [10, 20, 40, 45, 70, 100, 110, 175, 250, 420];
  // Top 8: 420+250+175+110+100+70+45+40 = 1210
  assert.equal(seasonQpTotal(awards, 8), 1210);

  const members = [
    { id: 1, rating: 2200, gender: 'M' },
    { id: 2, rating: 2100, gender: 'M' },
    { id: 3, rating: 1950, gender: 'M' },
    { id: 4, rating: 1500, gender: 'M' },
    { id: 5, rating: 1450, gender: 'M' },
    { id: 6, rating: 1200, gender: 'F' },
    { id: 7, rating: 1150, gender: 'M' },
  ];
  // Top 2 high (2200,2100) + Top 2 mid (1500,1450) + Top 2 base/female (1200,1150) => avg = 1600
  assert.equal(computeSquadQr(members), 1600);

  const clubScore = computeClubScores({
    teamElo: 1600,
    members,
    hostedEvents: 4,
    completedEntries: 40,
    calibratedNewPlayers: 6,
    crossClubMatches: 10,
    penaltyPoints: 20,
    baseStar: 1,
    starDeduction: 0,
  });
  assert.equal(clubScore.clubPower, 1600);
  assert.equal(clubScore.influenceScore, 4 * 30 + 40 * 3 + 6 * 15 + 10 * 8 - 20);
  assert.equal(clubScore.starLevel, 4);
  assert.equal(clubTeamEloDelta(1500, 1500), 16);

  assert.equal(ratingProgress(950).level, '青铜新秀');
  assert.equal(ratingProgress(950).pointsToNext, 50);
  assert.equal(ratingProgress(2250).level, '全国球王');
  assert.equal(ratingProgress(2250).nextLevel, null);
});
