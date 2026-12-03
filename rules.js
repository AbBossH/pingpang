export const QR_MIN = 400;
export const QR_MAX = 3000;
export const RD_INIT = 220;
export const RD_MIN = 55;
export const RD_STABLE_THRESHOLD = 130;
export const BEST_N_EVENTS = 8;
export const TRANSFER_COOLDOWN_DAYS = 90;
const GLICKO_Q = Math.log(10) / 400;

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function winner(games, bestOf = 3) {
  if (![3, 5].includes(bestOf)) return null;
  const needed = Math.ceil(bestOf / 2);
  if (!Array.isArray(games) || games.length < needed || games.length > bestOf) return null;
  const wins = [0, 0];
  for (const game of games) {
    if (
      !Array.isArray(game) ||
      game.length !== 2 ||
      wins.includes(needed) ||
      game.some(score => !Number.isSafeInteger(score) || score < 0 || score > 2147483647)
    ) {
      return null;
    }
    const high = Math.max(game[0], game[1]);
    const low = Math.min(game[0], game[1]);
    if (!((high === 11 && low <= 9) || (high >= 12 && high - low === 2))) return null;
    wins[game[0] > game[1] ? 0 : 1]++;
  }
  return wins.includes(needed) ? wins.indexOf(needed) : null;
}

export function matchPointMargin(games) {
  if (!Array.isArray(games)) return 0;
  return games.reduce((sum, g) => sum + (Array.isArray(g) && g.length === 2 ? Math.abs(g[0] - g[1]) : 0), 0);
}

export function isCleanSweep(games, bestOf = 3) {
  const w = winner(games, bestOf);
  if (w === null) return false;
  const needed = Math.ceil(bestOf / 2);
  return games.length === needed;
}

export function effectiveRd(rd, lastMatchAt, now = new Date()) {
  const base = clamp(Number.isFinite(Number(rd)) ? Number(rd) : RD_INIT, RD_MIN, RD_INIT);
  if (!lastMatchAt) return base;
  const lastMs = lastMatchAt instanceof Date ? lastMatchAt.getTime() : Date.parse(lastMatchAt);
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  if (!Number.isFinite(lastMs) || !Number.isFinite(nowMs)) return base;
  const inactiveDays = (nowMs - lastMs) / 86400000;
  if (inactiveDays <= 90) return base;
  const blocks = Math.ceil((inactiveDays - 90) / 30);
  return clamp(base + blocks * 15, RD_MIN, RD_INIT);
}

export function ratingConfidence(rd, lastMatchAt, now = new Date()) {
  const effRd = effectiveRd(rd, lastMatchAt, now);
  let dormant = false;
  if (lastMatchAt) {
    const lastMs = lastMatchAt instanceof Date ? lastMatchAt.getTime() : Date.parse(lastMatchAt);
    const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
    if (Number.isFinite(lastMs) && Number.isFinite(nowMs) && (nowMs - lastMs) / 86400000 > 90) {
      dormant = true;
    }
  }
  if (dormant) return { code: 'dormant', label: '久未参赛', effectiveRd: effRd };
  if (effRd >= RD_STABLE_THRESHOLD) return { code: 'calibrating', label: '正在定级', effectiveRd: effRd };
  return { code: 'stable', label: '分值稳定', effectiveRd: effRd };
}

function glickoG(rd) {
  return 1 / Math.sqrt(1 + (3 * (GLICKO_Q ** 2) * (rd ** 2)) / (Math.PI ** 2));
}

function glickoExpected(rating, oppRating, oppRd) {
  return 1 / (1 + 10 ** ((-glickoG(oppRd) * (rating - oppRating)) / 400));
}

function updateGlickoPlayer(playerRating, playerRd, oppRating, oppRd, score, weight) {
  if (weight <= 0) {
    return { afterRating: Math.round(playerRating), delta: 0, afterRd: Math.round(playerRd) };
  }
  const gOpp = glickoG(oppRd);
  const expected = glickoExpected(playerRating, oppRating, oppRd);
  const invD2 = (GLICKO_Q ** 2) * (gOpp ** 2) * expected * (1 - expected) * weight;
  const priorInvVar = 1 / (playerRd ** 2);
  const postInvVar = priorInvVar + invD2;
  const rawDelta = (GLICKO_Q / postInvVar) * gOpp * weight * (score - expected);
  const delta = Math.round(rawDelta);
  const afterRating = clamp(Math.round(playerRating) + delta, QR_MIN, QR_MAX);
  const afterRd = clamp(Math.round(Math.sqrt(1 / postInvVar)), RD_MIN, RD_INIT);
  return { afterRating, delta: afterRating - Math.round(playerRating), afterRd };
}

export function calculateQrMatch({
  winner: winPlayer,
  loser: losePlayer,
  tierWeight = 1.0,
  repeatFactor = 1.0,
  games = [],
  bestOf = 3,
}) {
  const wRating = clamp(Number(winPlayer?.rating ?? 1200), QR_MIN, QR_MAX);
  const lRating = clamp(Number(losePlayer?.rating ?? 1200), QR_MIN, QR_MAX);
  const wRd = clamp(Number(winPlayer?.rd ?? RD_INIT), RD_MIN, RD_INIT);
  const lRd = clamp(Number(losePlayer?.rd ?? RD_INIT), RD_MIN, RD_INIT);
  const baseWeight = Math.max(0, Number(tierWeight) * Number(repeatFactor));

  const dominantCalibratingSweep = isCleanSweep(games, bestOf) && matchPointMargin(games) >= 10;
  const wWeight = baseWeight * (wRd >= RD_STABLE_THRESHOLD && dominantCalibratingSweep ? 1.15 : 1.0);
  const lWeight = baseWeight * (lRd >= RD_STABLE_THRESHOLD && dominantCalibratingSweep ? 1.15 : 1.0);

  const wRes = updateGlickoPlayer(wRating, wRd, lRating, lRd, 1, wWeight);
  const lRes = updateGlickoPlayer(lRating, lRd, wRating, wRd, 0, lWeight);

  return {
    winnerBefore: Math.round(wRating),
    winnerAfter: wRes.afterRating,
    winnerDelta: wRes.delta,
    winnerRdBefore: Math.round(wRd),
    winnerRdAfter: wRes.afterRd,
    loserBefore: Math.round(lRating),
    loserAfter: lRes.afterRating,
    loserDelta: lRes.delta,
    loserRdBefore: Math.round(lRd),
    loserRdAfter: lRes.afterRd,
    weightUsed: baseWeight,
  };
}

export function repeatDecayFactor(priorMatchesIn30Days) {
  const count = Math.max(0, Math.floor(Number(priorMatchesIn30Days) || 0));
  if (count <= 2) return 1.0;
  if (count === 3) return 0.5;
  if (count === 4) return 0.25;
  return 0;
}

export function effectiveEntryRating(player) {
  const current = Number(player?.rating ?? 1200);
  const peak = Number(player?.peak_rating_12m ?? current);
  const floor = Number(player?.rating_floor ?? QR_MIN);
  return Math.max(current, peak - 60, floor);
}

export const divisions = [
  { name: '精英公开组 Open', friendlyName: '公开组 · 不限分数', short: 'Open', min: null, max: null, restricted: false },
  { name: '高手组 U1900', friendlyName: '高手组 · 1600至1899分', short: 'U1900', min: 1600, max: 1899, restricted: true },
  { name: '进阶组 U1600', friendlyName: '进阶组 · 1300至1599分', short: 'U1600', min: 1300, max: 1599, restricted: true },
  { name: '新秀组 U1300', friendlyName: '新秀组 · 1299分及以下', short: 'U1300', min: null, max: 1299, restricted: true },
];

export function findDivision(name) {
  return divisions.find(d => d.name === name || d.short === name) ?? divisions[0];
}

export function eligible(division, rating) {
  return (division.min === null || rating >= division.min) &&
    (division.max === null || rating <= division.max);
}

export function checkDivisionEligibility(division, player, graduatedDivisions = []) {
  const div = typeof division === 'string' ? findDivision(division) : (division ?? divisions[0]);
  const entryRating = effectiveEntryRating(player);
  if (div.restricted && graduatedDivisions.includes(div.name)) {
    return {
      eligible: false,
      entryRating,
      reason: '已在该分段夺冠两次毕业，请参加更高组别',
    };
  }
  const ok = eligible(div, entryRating);
  return {
    eligible: ok,
    entryRating,
    reason: ok ? null : `报名资格分 ${entryRating} 不符合「${div.name}」要求`,
  };
}

export const eventTiers = {
  T0: {
    code: 'T0',
    label: 'T0 馆内约战/练球',
    qrWeight: 0,
    minStar: 0,
    requireInsurance: false,
    cashAllowed: false,
    qp: null,
  },
  T1: {
    code: 'T1',
    label: 'T1 认证俱乐部周赛',
    qrWeight: 0.8,
    minStar: 1,
    requireInsurance: true,
    cashAllowed: false,
    qp: { champion: 40, runner_up: 28, semifinal: 18, quarterfinal: 10, participant: 5 },
  },
  T2: {
    code: 'T2',
    label: 'T2 认证月赛/公开赛',
    qrWeight: 1.0,
    minStar: 2,
    requireInsurance: true,
    cashAllowed: false,
    qp: { champion: 100, runner_up: 70, semifinal: 45, quarterfinal: 25, participant: 10 },
  },
  T3: {
    code: 'T3',
    label: 'T3 城市联赛/市公开赛',
    qrWeight: 1.2,
    minStar: 3,
    requireInsurance: true,
    cashAllowed: false,
    qp: { champion: 250, runner_up: 175, semifinal: 110, quarterfinal: 60, top16: 30, participant: 15 },
  },
  T4: {
    code: 'T4',
    label: 'T4 省级巡回/大区赛',
    qrWeight: 1.35,
    minStar: 4,
    requireInsurance: true,
    cashAllowed: true,
    qp: { champion: 600, runner_up: 420, semifinal: 260, quarterfinal: 140, participant: 30 },
  },
  T5: {
    code: 'T5',
    label: 'T5 全国年度总决赛',
    qrWeight: 1.5,
    minStar: 5,
    requireInsurance: true,
    cashAllowed: true,
    qp: { champion: 1000, runner_up: 700, semifinal: 450, quarterfinal: 240, participant: 60 },
  },
};

export const eventFormats = [
  { code: 'singles', label: '单打积分赛' },
  { code: 'team', label: '限分/团体联赛' },
];

export const qpPlacements = [
  { code: 'champion', label: '冠军' },
  { code: 'runner_up', label: '亚军' },
  { code: 'semifinal', label: '四强' },
  { code: 'quarterfinal', label: '八强' },
  { code: 'top16', label: '十六强' },
  { code: 'participant', label: '完赛参与' },
];

export function qpForPlacement(tierCode, placement) {
  const tier = eventTiers[tierCode];
  if (!tier?.qp) return 0;
  return tier.qp[placement] ?? tier.qp.participant ?? 0;
}

export function seasonQpTotal(awards, bestN = BEST_N_EVENTS) {
  if (!Array.isArray(awards) || !awards.length) return 0;
  return awards
    .map(a => (typeof a === 'number' ? a : Number(a?.points ?? 0)))
    .filter(n => Number.isFinite(n) && n > 0)
    .sort((a, b) => b - a)
    .slice(0, bestN)
    .reduce((sum, n) => sum + n, 0);
}

export function computeSquadQr(members) {
  if (!Array.isArray(members) || members.length === 0) return 1200;
  const byRatingDesc = (a, b) => (b.rating ?? 1200) - (a.rating ?? 1200);
  const high = members.filter(m => (m.rating ?? 1200) >= 1600).sort(byRatingDesc).slice(0, 2);
  const mid = members.filter(m => {
    const r = m.rating ?? 1200;
    return r >= 1300 && r < 1600;
  }).sort(byRatingDesc).slice(0, 2);
  const usedIds = new Set([...high, ...mid].map(m => m.id));
  const baseOrWomen = members
    .filter(m => !usedIds.has(m.id) && ((m.rating ?? 1200) < 1300 || m.gender === 'F'))
    .sort(byRatingDesc)
    .slice(0, 2);
  const selected = [...high, ...mid, ...baseOrWomen];
  const pool = selected.length > 0 ? selected : [...members].sort(byRatingDesc).slice(0, 6);
  return Math.round(pool.reduce((s, m) => s + (m.rating ?? 1200), 0) / pool.length);
}

export function starFromInfluence(influenceScore, baseStar = 1, starDeduction = 0) {
  let earned = 1;
  if (influenceScore >= 550) earned = 5;
  else if (influenceScore >= 320) earned = 4;
  else if (influenceScore >= 160) earned = 3;
  else if (influenceScore >= 60) earned = 2;
  return clamp(Math.max(baseStar, earned) - Math.max(0, Number(starDeduction) || 0), 1, 5);
}

export function computeClubScores({
  teamElo = 1500,
  members = [],
  hostedEvents = 0,
  completedEntries = 0,
  calibratedNewPlayers = 0,
  crossClubMatches = 0,
  penaltyPoints = 0,
  baseStar = 1,
  starDeduction = 0,
}) {
  const squadQr = computeSquadQr(members);
  const clubPower = Math.round(0.6 * teamElo + 0.4 * squadQr);
  const influenceScore = Math.max(
    0,
    hostedEvents * 30 +
      completedEntries * 3 +
      calibratedNewPlayers * 15 +
      crossClubMatches * 8 -
      Math.max(0, Number(penaltyPoints) || 0)
  );
  const starLevel = starFromInfluence(influenceScore, baseStar, starDeduction);
  return { teamElo: Math.round(teamElo), squadQr, clubPower, influenceScore, starLevel };
}

export function clubTeamEloDelta(winnerElo, loserElo) {
  const expected = 1 / (1 + 10 ** ((loserElo - winnerElo) / 400));
  return Math.round(32 * (1 - expected));
}

export const startingLevels = [
  { points: 800, label: '刚入门 · 刚开始练球' },
  { points: 1100, label: '初级球友 · 公园社区常打' },
  { points: 1350, label: '进阶球友 · 球馆中等主力' },
  { points: 1600, label: '实力球手 · 当地业余好手' },
  { points: 1850, label: '业余高手 · 市级比赛前列' },
  { points: 2100, label: '专业精英 · 体校或省市强手' },
];

export const ratingLevels = [
  { min: null, name: '青铜新秀' },
  { min: 1000, name: '白银球手' },
  { min: 1300, name: '黄金进阶' },
  { min: 1600, name: '铂金高手' },
  { min: 1900, name: '城市大师' },
  { min: 2200, name: '全国球王' },
];

export function ratingProgress(rating) {
  const score = Number(rating ?? 1200);
  const index = ratingLevels.findLastIndex(level => level.min === null || score >= level.min);
  const next = ratingLevels[index + 1];
  return {
    level: ratingLevels[index].name,
    nextLevel: next?.name ?? null,
    pointsToNext: next ? next.min - score : null,
  };
}

export const ratingGuide = [
  {
    title: '一、水平分怎么算（打几场就准了）',
    lines: [
      '每位球友都有一个「水平分」（400–3000分）。刚注册或从开球网转过来的球友，前 4–5 场认证比赛涨跌较快，能迅速测出真实水平。',
      '定稳以后（界面显示「分值稳定」），同水平交手每场只加减 11–13 分左右，赢强手多加、偶有失手也不至于掉太多，放心上场比拼。',
      '超过 90 天没参加比赛，系统不会乱扣您的水平分，只会暂时隐藏榜单；复出打完 1 站比赛就立刻恢复上榜。',
    ],
  },
  {
    title: '二、比赛分几种，怎么防止压分和刷分',
    lines: [
      '馆内平时练球不计全国水平分；周赛、月赛、城市联赛、省赛、全国总决赛按赛事规格逐级计算积分。',
      '防压分打低组：报名看的是「报名核定分」（近一年最高分减 60 分与当前分取高者）；在同一个限分组拿过 2 次月赛及以上冠军后，会自动升到更高组别，让大家都打势均力敌的球。',
      '防熟人刷分：30 天内同一对球友交手超过 3 场，第 4 场起加减分幅度会逐场减半直到归零。',
    ],
  },
  {
    title: '三、赛季总分怎么算（多打多拿名次就冲榜）',
    lines: [
      '赛季总分「只加不减」，按一个赛季内成绩最好的 8 站比赛相加：周赛冠军 40 分、月赛冠军 100 分、城市联赛冠军 250 分、省赛冠军 600 分，只要打完比赛都有保底分。',
      '四个分组（新秀、进阶、高手、公开组）各自独立排名发榜，不同水平的球友都能冲击城市前列和总决赛名额。',
    ],
  },
  {
    title: '四、俱乐部与球队怎么玩（一赛双算）',
    lines: [
      '实体球馆、单位工会、社区或民间球队都可以入驻。每位球友同时只能绑定 1 家主战俱乐部，换队需满 90 天。',
      '俱乐部战力分看「团体对抗胜负（六成）+ 高中低老中青梯队平均水平（四成）」，不光看一两个高手；举办规范比赛越多，星级越高。',
      '打俱乐部团体对抗赛时，每赢一盘单打，您的个人水平分和球队积分会同时上涨！',
    ],
  },
  {
    title: '五、比赛有什么奖励',
    lines: [
      '日常周赛、月赛以荣誉证书、奖牌、比赛用球、胶皮套胶、合作球馆免费练球券、粘拍券为主，打完还能立刻生成大字战报卡发微信群。',
      '月赛前列可赢取城市赛和省赛门票；省赛与全国总决赛由品牌商家赞助设立丰厚奖金池。',
    ],
  },
  {
    title: '六、安全与合规保障（请放心参赛）',
    lines: [
      '资金安全：报名赛务费只用于场地、用球、裁判和保险开销；周赛、月赛和城市赛不设现金奖池，杜绝赌博风气。',
      '健康安全：参加周赛及以上正式比赛，报名时必须勾选单日赛事意外险并确认身体健康声明，系统护航您的每一场比赛。',
    ],
  },
];
