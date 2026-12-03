export function winner(games) {
  if (!Array.isArray(games) || games.length < 2 || games.length > 3) return null;
  const wins = [0, 0];
  for (const game of games) {
    if (!Array.isArray(game) || game.length !== 2 || wins.includes(2) ||
        game.some(score => !Number.isSafeInteger(score) || score < 0 || score > 2147483647)) return null;
    const high = Math.max(...game);
    const low = Math.min(...game);
    if (!((high === 11 && low <= 9) || (high >= 12 && high - low === 2))) return null;
    wins[game[0] > game[1] ? 0 : 1]++;
  }
  return wins.includes(2) ? wins.indexOf(2) : null;
}

const eloK = 32;
export function ratingDelta(winnerRating, loserRating) {
  const expected = 1 / (1 + 10 ** ((loserRating - winnerRating) / 400));
  return Math.round(eloK * (1 - expected));
}

export const divisions = [
  { name: '公开组', min: null, max: null },
  { name: '甲组 · 1900 分及以上', min: 1900, max: null },
  { name: '乙组 · 1700–1899 分', min: 1700, max: 1899 },
  { name: '丙组 · 1500–1699 分', min: 1500, max: 1699 },
  { name: '丁组 · 1499 分及以下', min: null, max: 1499 }
];

export function eligible(division, rating) {
  return (division.min === null || rating >= division.min) &&
    (division.max === null || rating <= division.max);
}

export const startingLevels = [
  { points: 600, label: '刚入门' }, { points: 900, label: '初级' },
  { points: 1200, label: '中级' }, { points: 1500, label: '高级' },
  { points: 1800, label: '半专业' }
];

const ratingLevels = [
  { min: null, name: '新秀球手' }, { min: 900, name: '基础球手' },
  { min: 1200, name: '进阶球手' }, { min: 1500, name: '实力球手' },
  { min: 1700, name: '业余高手' }, { min: 1900, name: '精英球手' }
];

export function ratingProgress(rating) {
  const index = ratingLevels.findLastIndex(level => level.min === null || rating >= level.min);
  const next = ratingLevels[index + 1];
  return {
    level: ratingLevels[index].name,
    nextLevel: next?.name ?? null,
    pointsToNext: next ? next.min - rating : null
  };
}

// Both clients display this guide from the same thresholds used for scoring and entry.
export const ratingGuide = [
  { title: '赛制与报名', lines: [
    '男女混合单打，三局两胜。每局先得 11 分获胜，10 平后须领先 2 分。',
    '报名截止前可以退赛，截止后由主办方安排对阵。'
  ] },
  { title: '首次定分', lines: [
    '注册时按平时单打水平选一档。主办方审核通过后即可报名。',
    startingLevels.map(level => level.points + ' 分 · ' + level.label).join('　／　')
  ] },
  { title: '每场怎样加减分', lines: [
    '三局两胜。主办方确认赛果后，按双方赛前积分计算 Elo，系数 K = ' + eloK + '。胜方加分，负方扣除相同分数。2 比 0 和 2 比 1 的积分变化相同。',
    '双方同分时，胜方加 ' + ratingDelta(1500, 1500) + ' 分。1500 分对阵 1700 分时，1500 分选手获胜加 ' + ratingDelta(1500, 1700) + ' 分，1700 分选手获胜加 ' + ratingDelta(1700, 1500) + ' 分。'
  ] },
  { title: '上榜与分组', lines: [
    '完成第一场已确认的计分比赛后上榜。按当前积分排序，同分并列，积分跨期累计。更正比分后，系统按原确认顺序重新计算。',
    '公开组接受各档选手报名。分组赛按报名时的当前积分报名。',
    divisions.slice(1).map(group => group.name).join('　／　')
  ] },
  { title: '当前积分称号', lines: ratingLevels.map((level, i) => {
    const next = ratingLevels[i + 1];
    const range = level.min === null ? next.min + ' 分以下' :
      next ? level.min + '–' + (next.min - 1) + ' 分' : level.min + ' 分及以上';
    return range + ' · ' + level.name;
  }) }
];
