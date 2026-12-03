const $ = id => document.getElementById(id);
const view = $('view');
const dialog = $('dialog');
const form = $('action-form');
const escape = value =>
  String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const format = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
const time = value => format.format(new Date(value));
const signed = value => (value > 0 ? `+${value}` : String(value));

const matchStatuses = {
  invited: '待确认',
  scheduled: '待比赛',
  reported: '待确认比分',
  disputed: '有异议',
  confirmed: '已计分',
  void: '已取消',
};
const reviewLabels = {
  incomplete: '请补齐实名信息',
  pending: '实名资料审核中',
  rejected: '资料被退回，请修改',
  approved: '实名已通过，可报名',
};
const orgTypeLabels = {
  venue: '认证球馆',
  club: '俱乐部 / 球队',
  partner: '城市协会/合作方',
};
const rewardLabels = {
  honor: '荣誉证书 / 奖牌',
  supplies: '比赛用球 / 器材与练球券',
  tickets: '省市大赛晋级门票',
  sponsored_cash: '商家赞助现金奖',
};
const friendlyTierMap = {
  T0: '馆内交流（不计全国分）',
  T1: '认证周赛',
  T2: '认证月赛 / 公开赛',
  T3: '城市联赛',
  T4: '省级巡回赛',
  T5: '全国总决赛',
};
const friendlyDivMap = {
  '精英公开组 Open': '公开组 · 不限分数',
  '高手组 U1900': '高手组 · 1600–1899分',
  '进阶组 U1600': '进阶组 · 1300–1599分',
  '新秀组 U1300': '新秀组 · 1299分及以下',
};
const friendlyDivShort = {
  '精英公开组 Open': '公开组(不限)',
  '高手组 U1900': '高手组(1600-1899)',
  '进阶组 U1600': '进阶组(1300-1599)',
  '新秀组 U1300': '新秀组(1299以下)',
};
const friendlyConf = conf => {
  if (!conf) return '正在定级';
  if (conf.code === 'stable') return '分值稳定';
  if (conf.code === 'dormant') return '久未参赛';
  return '正在定级';
};

let state = {
  meta: null,
  me: null,
  events: [],
  matches: [],
  teamMatches: [],
  clubs: [],
  calibration: [],
  rankings: { qr: [], qp: [], tracks: [], cities: [], season: null },
  reviews: [],
  playerCard: null,
  rankMode: 'qr',
  rankTrack: 'all',
  rankCity: 'all',
  eventTier: 'all',
  eventFormat: 'all',
};
let runForm;
let noticeTimer;
let loadVersion = 0;

function initPrefs() {
  const theme = localStorage.getItem('qiutai-theme') || 'day';
  document.documentElement.setAttribute('data-theme', theme);
  $('theme-toggle').textContent = theme === 'night' ? '夜间模式' : '日间护眼';

  const font = localStorage.getItem('qiutai-font') || 'standard';
  document.documentElement.setAttribute('data-font', font);
  $('font-toggle').textContent = font === 'large' ? '字号：超大字' : '字号：标准';
}
function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') || 'day';
  const next = cur === 'night' ? 'day' : 'night';
  localStorage.setItem('qiutai-theme', next);
  document.documentElement.setAttribute('data-theme', next);
  $('theme-toggle').textContent = next === 'night' ? '夜间模式' : '日间护眼';
}
function toggleFont() {
  const cur = document.documentElement.getAttribute('data-font') || 'standard';
  const next = cur === 'large' ? 'standard' : 'large';
  localStorage.setItem('qiutai-font', next);
  document.documentElement.setAttribute('data-font', next);
  $('font-toggle').textContent = next === 'large' ? '字号：超大字' : '字号：标准';
  notify(next === 'large' ? '已开启超大字关怀模式' : '已切换为标准字号');
}

async function api(path, data) {
  const response = await fetch(
    '/api/' + path,
    data === undefined
      ? {}
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
  );
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '请求失败');
  return result;
}

function notify(message) {
  $('notice').textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => ($('notice').textContent = ''), 4500);
}

function widthClass(ratio) {
  const pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
  if (pct >= 100) return 'w-100';
  if (pct >= 85) return 'w-90';
  if (pct >= 70) return 'w-75';
  if (pct >= 55) return 'w-60';
  if (pct >= 45) return 'w-50';
  if (pct >= 35) return 'w-40';
  if (pct >= 20) return 'w-25';
  if (pct > 0) return 'w-15';
  return 'w-0';
}

const button = (label, action, id = '', extra = '', variant = 'secondary') =>
  `<button type="button" data-action="${action}" data-id="${id}" data-extra="${escape(extra)}" class="${variant}">${label}</button>`;
const empty = message => `<div class="empty">${message}</div>`;
const playerLink = (id, name) => `<a href="#player/${id}">${escape(name)}</a>`;
const heading = (title, action = '', level = 'h2') =>
  `<div class="heading"><${level}>${title}</${level}><div>${action}</div></div>`;
const starsText = n => '★'.repeat(n) + '☆'.repeat(Math.max(0, 5 - n));

async function refresh() {
  const version = ++loadVersion;
  const [page, id] = (location.hash.slice(1) || 'events').split('/');
  try {
    const rankQuery = `rankings?track=${encodeURIComponent(state.rankTrack)}&city=${encodeURIComponent(state.rankCity)}`;
    const [meta, me, events, matches, teamMatches, clubs, rankings] = await Promise.all([
      state.meta ? Promise.resolve(state.meta) : api('meta'),
      api('me'),
      api('events'),
      api('matches'),
      api('team-matches'),
      api('clubs'),
      api(rankQuery),
    ]);
    const reviews = me?.isPlatformAdmin && (page === 'reviews' || page === 'profile') ? await api('reviews') : [];
    const calibration = page === 'clubs' ? await api('calibration') : state.calibration;
    let playerCard = null;
    if (page === 'player' && id) playerCard = await api(`players/${Number(id)}`).catch(() => null);
    else if (page === 'profile' && me) playerCard = await api('me/card').catch(() => null);

    if (version !== loadVersion) return;
    state = { ...state, meta, me, events, matches, teamMatches, clubs, rankings, reviews, calibration, playerCard };
    render();
  } catch (error) {
    if (version === loadVersion) {
      view.innerHTML = `<div class="empty">${escape(error.message)}<div class="actions" style="justify-content:center">${button('重新加载', 'reload')}</div></div>`;
    }
  } finally {
    if (version === loadVersion) view.removeAttribute('aria-busy');
  }
}

function confidenceBadge(conf) {
  const label = friendlyConf(conf);
  const cls = conf?.code === 'stable' ? 'teal' : conf?.code === 'dormant' ? 'gold' : 'red';
  return `<span class="badge ${cls}">${escape(label)}</span>`;
}

function eventCard(event) {
  const { me } = state;
  const open = Date.parse(event.deadline) > Date.now();
  const full = event.enrolled >= event.capacity;
  const canManage = me && (me.isPlatformAdmin || me.role === 'city_partner' || (me.role === 'club_admin' && me.club_id === event.club_id));

  let playerAction = '';
  if (open && event.joined) playerAction = button('已报名 · 点击退赛', 'leave', event.id, '', 'secondary btn-block');
  else if (open && !full && me && me.review_status !== 'approved') playerAction = button(reviewLabels[me.review_status], 'go-profile', '', '', 'secondary btn-block');
  else if (open && !full) {
    if (me && event.eligible === false) playerAction = '<button type="button" class="secondary btn-block" disabled>暂不符合本组报名条件</button>';
    else playerAction = button('我要报名参赛', 'join', event.id, '', 'btn-block');
  }

  let adminDrawer = '';
  if (!open && canManage) {
    const adminBtns = event.format === 'team'
      ? [button('安排团体对抗', 'team-match', event.id, '', 'sm'), button('颁发赛季总分', 'award-qp', event.id, '', 'secondary sm')]
      : [button('一键智能排赛', 'auto-pair', event.id, '', 'sm'), button('手动排赛', 'pair', event.id, '', 'secondary sm'), button('颁发赛季总分', 'award-qp', event.id, '', 'secondary sm')];
    adminDrawer = `<details class="admin-drawer"><summary>组织者管理（排赛 / 颁分）</summary><div class="actions">${adminBtns.join('')}</div></details>`;
  }

  const tierText = friendlyTierMap[event.tier] || event.tier;
  const divText = friendlyDivMap[event.division] || event.division;
  const ratio = event.capacity ? event.enrolled / event.capacity : 0;

  return `<article class="card">
    <div class="badges">
      <span class="badge ${event.joined ? 'teal' : open ? 'red' : ''}">${event.joined ? '已报名' : open ? (full ? '名额已满' : '正在报名') : '报名已截止'}</span>
      <span class="badge navy">${escape(tierText)}</span>
      <span class="badge">${event.format === 'team' ? '限分团体赛' : '单打比赛'} · ${event.best_of === 5 ? '五局三胜' : '三局两胜'}</span>
    </div>
    <h3>${escape(event.title)}</h3>
    <p><strong>开赛：</strong>${time(event.starts_at)}</p>
    <p><strong>地点：</strong>${escape(event.venue)}（${escape(event.city)}）</p>
    <p><strong>组别：</strong>${escape(divText)}${event.team_rating_cap ? `（团队总分不超过 ${event.team_rating_cap}）` : ''}</p>
    ${event.club_name ? `<p><strong>主办：</strong>${escape(event.club_name)} <span class="stars">${starsText(event.club_star || 1)}</span></p>` : ''}
    <div class="compliance-note">
      赛务费 ¥${event.fee_yuan} · ${event.tierMeta?.requireInsurance ? `已含 ¥${event.insurance_yuan} 单日意外险` : '馆内交流无强制险'} · 奖励：${escape(rewardLabels[event.reward_type] || '用球器材与练球券')}
    </div>
    ${me && event.eligible === false && !event.joined ? `<div class="warn-note">${escape(event.ineligibleReason || '您当前的核定分不符合本组别')}</div>` : ''}
    <div class="progress"><span class="${widthClass(ratio)}"></span></div>
    <p>已报名 <strong>${event.enrolled} / ${event.capacity}</strong> 人 · 报名截止 ${time(event.deadline)}</p>
    ${playerAction ? `<div class="actions">${playerAction}</div>` : ''}
    ${adminDrawer}
  </article>`;
}

function matchCard(match, profileId) {
  const { me } = state;
  const canManage = me && (me.isPlatformAdmin || me.role !== 'player');
  const actions = [];
  if (canManage && match.event_id) {
    if (match.status === 'scheduled') actions.push(button('录入比分', 'report', match.id, '', 'sm'));
    if (match.status === 'reported') actions.push(button('确认计分', 'confirm', match.id, '', 'sm'));
    if (match.status === 'confirmed') actions.push(button('更正比分', 'correct', match.id, '', 'secondary sm'));
  }
  const delta = profileId === match.a ? match.a_delta : profileId === match.b ? match.b_delta : null;
  const games = match.games?.map(([a, b]) => `${a} 比 ${b}`).join('，');
  return `<article class="card">
    <div class="badges">
      <span class="badge navy">${escape(friendlyTierMap[match.event_tier] || '认证赛')}</span>
      <span class="badge">${escape(match.event_title ?? '认证比赛')} · ${matchStatuses[match.status] || match.status}</span>
      ${match.rubber_no ? `<span class="badge gold">团体第 ${match.rubber_no} 盘</span>` : ''}
    </div>
    <h3>${playerLink(match.a, match.a_name)} 对阵 ${playerLink(match.b, match.b_name)}</h3>
    <p>${time(match.starts_at)} · ${escape(match.venue)}</p>
    ${games ? `<p class="score">比分：${games}</p>` : ''}
    ${delta != null ? `<p class="${delta >= 0 ? 'delta-pos' : 'delta-neg'}">水平分变化：${signed(delta)} 分${match.repeat_factor < 1 ? `（熟人近期交手折算 ${match.repeat_factor} 倍）` : ''}</p>` : ''}
    ${actions.length ? `<div class="actions">${actions.join('')}</div>` : ''}
  </article>`;
}

function teamMatchCard(tm) {
  return `<article class="card">
    <div class="badges">
      <span class="badge navy">俱乐部团体对抗</span>
      <span class="badge ${tm.status === 'confirmed' ? 'teal' : 'gold'}">${tm.status === 'confirmed' ? '个人与球队已同时计分' : '比赛进行中'}</span>
    </div>
    <h3>${escape(tm.club_a_name)} <span class="badge red">${tm.club_a_wins} : ${tm.club_b_wins}</span> ${escape(tm.club_b_name)}</h3>
    <p>${escape(tm.event_title)} · ${tm.total_rubbers} 盘胜负制</p>
    ${tm.status === 'confirmed' ? `<p class="delta-pos">获胜方：${escape(tm.winner_club_id === tm.club_a_id ? tm.club_a_name : tm.club_b_name)}（团体战力分已同步更新）</p>` : ''}
  </article>`;
}

function renderEventsPage() {
  const { me, events, matches, teamMatches } = state;
  const canPublish = me && (me.isPlatformAdmin || me.role === 'club_admin' || me.role === 'city_partner');
  const filteredEvents = events.filter(e => {
    if (state.eventTier !== 'all' && e.tier !== state.eventTier) return false;
    if (state.eventFormat !== 'all' && e.format !== state.eventFormat) return false;
    return true;
  });

  const onboardingHtml = !me
    ? `<section class="guide-steps">
        <div class="guide-steps-head">
          <h2>新球友 3 步轻松参赛</h2>
          ${button('立即登记领水平分', 'register', '', '', '')}
        </div>
        <div class="steps-grid">
          <div class="step-tile"><span class="step-num">第 1 步</span><strong>实名登记领起步分</strong><span>填姓名、手机号并自选水平，审核通过即可参赛</span></div>
          <div class="step-tile"><span class="step-num">第 2 步</span><strong>选合适组别一键报名</strong><span>按水平分入组打球，不碰超强职业选手</span></div>
          <div class="step-tile"><span class="step-num">第 3 步</span><strong>现场打球自动算分</strong><span>周赛月赛赢奖品，战绩永久记在个人主页</span></div>
        </div>
      </section>`
    : `<section class="me-quick">
        <div>
          <div class="badges" style="margin-bottom:6px">
            <span class="badge teal">${escape(me.level)}</span>
            ${confidenceBadge(me.confidence)}
            <span class="badge">${escape(me.club_name || '暂未绑定主战俱乐部')}</span>
          </div>
          <div><strong>${escape(me.nickname)}</strong>，您当前的水平分：<span class="me-quick-score">${me.rating} 分</span> · 赛季总分：<strong>${me.seasonQp} 分</strong></div>
        </div>
        <div class="actions" style="margin-top:0">
          ${button('查看我的战报卡', 'go-profile', '', '', 'secondary sm')}
        </div>
      </section>`;

  const tiers = [
    ['all', '全部赛事'],
    ['T1', '周赛'],
    ['T2', '月赛'],
    ['T3', '城市联赛'],
    ['T4', '省赛'],
    ['T0', '馆内交流'],
  ];
  const tierChips = tiers
    .map(([code, label]) => `<button type="button" data-action="filter-tier" data-extra="${code}" class="chip ${state.eventTier === code ? 'active' : ''}">${label}</button>`)
    .join('');

  return `<section class="hero">
    <span class="hero-kicker">球台乒乓球俱乐部 · 以球会友 · 科学分级</span>
    <h1>找水平相当的球友痛快打球，<br>每一场都有记录、有安全保障。</h1>
    <p>按水平分入组比赛不挨欺负；打得多还能冲赛季总分拿用球、胶皮和免费练球券；报名自带单日意外险更安心。</p>
    <div class="hero-actions">
      <a class="btn-solid" href="#rankings">看水平排行榜</a>
      <a class="btn-ghost" href="#clubs">找附近俱乐部</a>
      <a class="btn-ghost" href="#rules">看规则与保险保障</a>
    </div>
  </section>

  ${onboardingHtml}

  ${heading('近期可报名比赛', canPublish ? button('+ 发布新比赛', 'create-event', '', '', '') : '')}
  <div class="toolbar">
    <div class="chip-row">${tierChips}</div>
    <div class="seg">
      <button type="button" data-action="filter-format" data-extra="all" class="${state.eventFormat === 'all' ? 'active' : ''}">全部</button>
      <button type="button" data-action="filter-format" data-extra="singles" class="${state.eventFormat === 'singles' ? 'active' : ''}">单打</button>
      <button type="button" data-action="filter-format" data-extra="team" class="${state.eventFormat === 'team' ? 'active' : ''}">团体</button>
    </div>
  </div>
  ${filteredEvents.length ? `<div class="grid">${filteredEvents.map(eventCard).join('')}</div>` : empty('暂无符合筛选条件的比赛。')}

  ${teamMatches.length ? `${heading('俱乐部团体对抗赛')}<div class="grid">${teamMatches.slice(0, 4).map(teamMatchCard).join('')}</div>` : ''}
  ${heading('最新赛果播报')}
  ${matches.length ? `<div class="grid">${matches.slice(0, 9).map(m => matchCard(m, me?.id)).join('')}</div>` : empty('暂无比赛对阵记录。')}`;
}

function renderRankingsPage() {
  const { rankings, rankMode, rankTrack, rankCity } = state;
  const list = rankMode === 'qr' ? rankings.qr : rankings.qp;
  const trackBtns = ['all', ...(rankings.tracks || [])]
    .map(tr => `<button type="button" data-action="rank-track" data-extra="${escape(tr)}" class="chip ${rankTrack === tr ? 'active' : ''}">${tr === 'all' ? '全部分组' : escape(friendlyDivShort[tr] || tr)}</button>`)
    .join('');
  const cityOpts = ['all', ...(rankings.cities || [])]
    .map(c => `<option value="${escape(c)}" ${rankCity === c ? 'selected' : ''}>${c === 'all' ? '全部城市' : escape(c)}</option>`)
    .join('');

  const listHtml = list.length
    ? `<div class="rank-list">${list
        .map(p => {
          const topCls = p.rank <= 3 ? ` top-${p.rank}` : '';
          return rankMode === 'qr'
            ? `<div class="rank-row${topCls}">
                <div class="rank-left">
                  <div class="rank-num">第 ${p.rank} 名</div>
                  <div>
                    <div class="rank-name">${playerLink(p.id, p.nickname)} <span class="badge">${escape(p.level)}</span> ${confidenceBadge(p.confidence)}</div>
                    <div class="rank-meta">${escape(p.club_name || '自由球友')} · ${escape(p.city || '—')} · ${p.wins} 胜 ${p.played - p.wins} 负（胜率 ${p.winRate}%）</div>
                  </div>
                </div>
                <div class="rank-right"><div class="rank-score">${p.rating} 分</div></div>
              </div>`
            : `<div class="rank-row${topCls}">
                <div class="rank-left">
                  <div class="rank-num">第 ${p.rank} 名</div>
                  <div>
                    <div class="rank-name">${playerLink(p.id, p.nickname)} <span class="badge gold">${p.champions} 次冠军</span></div>
                    <div class="rank-meta">${escape(friendlyDivShort[p.track] || p.track)} · ${escape(p.club_name || '自由球友')} · 已计入 ${p.eventsCounted} 站成绩</div>
                  </div>
                </div>
                <div class="rank-right"><div class="rank-score gold">${p.seasonQp} 总分</div></div>
              </div>`;
        })
        .join('')}</div>`
    : empty('当前筛选条件下暂无上榜球友。');

  return `${heading('乒乓球积分排行榜', `<span class="badge navy">${escape(rankings.season?.name || '2026 春夏赛季')}</span>`, 'h1')}
  <p class="sub-caption">「水平实力榜」看谁球技更高；「赛季总分榜」只加不减、取最好 8 站成绩冲刺总决赛。</p>
  <div class="toolbar">
    <div class="seg">
      <button type="button" data-action="rank-mode" data-extra="qr" class="${rankMode === 'qr' ? 'active' : ''}">水平实力榜</button>
      <button type="button" data-action="rank-mode" data-extra="qp" class="${rankMode === 'qp' ? 'active' : ''}">赛季总分榜</button>
    </div>
    <select id="rank-city-select" style="width:auto;min-width:140px">${cityOpts}</select>
  </div>
  <div class="toolbar"><div class="chip-row">${trackBtns}</div></div>
  ${listHtml}`;
}

function renderClubsPage() {
  const { clubs, calibration, me } = state;
  const clubCards = clubs.length
    ? `<div class="grid">${clubs
        .map(c => {
          const actions = [];
          if (me && me.club_id !== c.id) actions.push(button('加入 / 设为主战俱乐部', 'bind-club', c.id, '', 'secondary btn-block'));
          if (me?.isPlatformAdmin) actions.push(button('组织者信用处理', 'penalize-club', c.id, '', 'secondary sm'));
          return `<article class="card">
            <div class="badges">
              <span class="badge navy">第 ${c.rank} 名 · ${escape(orgTypeLabels[c.org_type] || c.org_type)}</span>
              <span class="badge gold">${starsText(c.starLevel)}</span>
              ${c.suspended ? '<span class="badge red">暂停认证办赛</span>' : '<span class="badge teal">正常认证</span>'}
            </div>
            <h3>${escape(c.name)}</h3>
            <p>${escape(c.province)} · ${escape(c.city)}${c.district ? ` · ${escape(c.district)}` : ''}${c.table_count ? ` · ${c.table_count} 张球台` : ''}</p>
            <div class="club-split">
              <div class="split-tile"><span>俱乐部战力分</span><strong>${c.clubPower} 分</strong></div>
              <div class="split-tile"><span>活跃贡献分</span><strong>${c.influenceScore} 分</strong></div>
            </div>
            <p>团体实战分 ${c.teamElo} · 梯队平均 ${c.squadQr} · 队员 ${c.memberCount} 人 · 跨馆交流 ${c.crossClubMatches} 场</p>
            ${actions.length ? `<div class="actions">${actions.join('')}</div>` : ''}
          </article>`;
        })
        .join('')}</div>`
    : empty('暂无已入驻的俱乐部或球馆。');

  const calCards = calibration.length
    ? `<div class="grid">${calibration
        .map(
          row => `<article class="card">
            <div class="badges"><span class="badge ${row.status === '校准均衡' ? 'teal' : row.status === '存在通胀倾向' ? 'red' : 'gold'}">${escape(row.status)}</span></div>
            <h3>${escape(row.city)}</h3>
            <p>认证球友 <strong>${row.players}</strong> 人 · 平均水平分 <strong>${row.avg_qr || '—'}</strong> · 跨城交流赛 <strong>${row.bridgeCount}</strong> 场</p>
          </article>`
        )
        .join('')}</div>`
    : empty('暂无城市交流数据。');

  return `${heading('全国俱乐部与球馆榜', me?.review_status === 'approved' || me?.isPlatformAdmin ? button('+ 申请入驻俱乐部 / 球队', 'create-club', '', '', '') : '', 'h1')}
  <p class="sub-caption">欢迎实体球馆、单位工会和民间球队入驻。打团体赛时个人和球队同时涨分，办赛越规范星级越高。</p>
  ${clubCards}
  ${heading('各城市水平分互认监测')}
  <p class="sub-caption">通过跨城比赛自动核对各地水平分含金量，避免某个地区分数虚高或偏低。</p>
  ${calCards}`;
}

function renderRulesPage() {
  const guide = state.meta?.ratingGuide || [];
  return `${heading('积分规则与安全保障说明', '<a class="badge red" href="#events">回赛事大厅</a>', 'h1')}
  <p class="sub-caption">用大白话讲清楚积分怎么算、怎么防压分作弊，以及怎么保障您打球安全。</p>
  <div class="grid">
    ${guide
      .map(
        (sec, i) => `<article class="card guide-card">
          <div class="badges"><span class="badge ${i === 5 ? 'red' : 'navy'}">第 ${i + 1} 条</span></div>
          <h3>${escape(sec.title)}</h3>
          ${sec.lines.map(l => `<p>${escape(l)}</p>`).join('')}
        </article>`
      )
      .join('')}
  </div>`;
}

function renderProfilePage(page, id) {
  const { me, playerCard, matches, reviews } = state;
  const targetId = page === 'profile' ? me?.id : Number(id);
  const isSelf = Boolean(me && targetId === me.id);

  if (page === 'profile' && !me) {
    return `<div class="empty">登录后可查看您的水平分、个人战报卡、主战俱乐部和历史比赛记录。<div class="actions" style="justify-content:center">${button('立即登录 / 登记参赛', 'login', '', '', '')}</div></div>`;
  }
  if (!playerCard) return empty('未找到该球友的信息。');

  const record = matches.filter(m => m.status === 'confirmed' && [m.a, m.b].includes(targetId));
  const conf = playerCard.confidence;
  const cardHtml = `<section class="battle-card">
    <div class="battle-head">
      <div>
        <div class="badges" style="margin-bottom:8px">
          <span class="badge red">${escape(playerCard.level)}</span>
          ${confidenceBadge(conf)}
          <span class="badge navy">${escape(playerCard.club_name || '尚未绑定主战俱乐部')}</span>
        </div>
        <h1>${escape(playerCard.nickname)} <small style="font-size:0.95rem;color:#dce4f2">· ${escape(playerCard.city)}</small></h1>
      </div>
      <div class="actions" style="margin-top:0">
        ${button('复制战报发微信群', 'copy-card', targetId, '', 'sm')}
        ${isSelf ? button('修改昵称/城市', 'nickname', '', '', 'secondary sm') : ''}
        ${isSelf ? button('换/选主战俱乐部', 'choose-club', '', '', 'secondary sm') : ''}
        ${isSelf ? button('退出登录', 'logout', '', '', 'secondary sm') : ''}
      </div>
    </div>
    <div class="battle-metrics">
      <div class="metric-box"><span>当前水平分</span><strong>${playerCard.rating} 分</strong></div>
      <div class="metric-box"><span>报名核定分(防压分)</span><strong>${playerCard.entryRating} 分</strong></div>
      <div class="metric-box"><span>近一年最高水平分</span><strong>${playerCard.peak_rating_12m} 分</strong></div>
      <div class="metric-box"><span>赛季总分(取最好8站)</span><strong>${playerCard.seasonQp} 分</strong></div>
      <div class="metric-box"><span>总战绩 / 胜率</span><strong>${playerCard.wins}胜 ${playerCard.played - playerCard.wins}负 (${playerCard.winRate}%)</strong></div>
      <div class="metric-box"><span>当前连胜 / 最高连胜</span><strong>${playerCard.streak} / ${playerCard.bestStreak} 场</strong></div>
    </div>
    <p style="margin:0;color:#ffffff;font-size:0.96rem">
      ${playerCard.nextLevel ? `再涨 ${playerCard.pointsToNext} 分即可升到「${escape(playerCard.nextLevel)}」` : '已达最高段位「全国球王」'}
      ${playerCard.biggestUpset ? ` · 高光战绩：曾以 ${playerCard.biggestUpset.selfRating} 分赢过 ${escape(playerCard.biggestUpset.opponent)}（${playerCard.biggestUpset.oppRating} 分）` : ''}
      ${playerCard.graduatedDivisions?.length ? ` · 已毕业升组：${playerCard.graduatedDivisions.map(d => escape(friendlyDivMap[d] || d)).join('、')}` : ''}
    </p>
  </section>`;

  const selfPanel = isSelf
    ? `<div class="card" style="margin-bottom:20px">
        <div class="badges"><span class="badge ${me.review_status === 'approved' ? 'teal' : me.review_status === 'rejected' ? 'red' : 'gold'}">${escape(reviewLabels[me.review_status])}</span></div>
        ${me.review_reason ? `<p class="warn-note">退回说明：${escape(me.review_reason)}</p>` : '<p>实名审核通过后即可报名各类正式比赛并计入全国排行榜。</p>'}
        <div class="actions">
          ${['incomplete', 'rejected'].includes(me.review_status) ? button('修改并重新提交审核', 'reapply', '', '', '') : ''}
          ${me.isPlatformAdmin ? `<a href="#reviews"><button type="button" class="secondary">进入实名审核台 (${reviews.length})</button></a>` : ''}
        </div>
      </div>`
    : '';

  return `${cardHtml}${selfPanel}${heading('已计分历史战绩')}${record.length ? `<div class="grid">${record.map(m => matchCard(m, targetId)).join('')}</div>` : empty('暂无已计分的比赛记录。')}`;
}

function renderReviewsPage() {
  const { me, reviews } = state;
  if (!me?.isPlatformAdmin) return empty('仅平台管理员可查看实名审核台。');
  return `${heading('球友实名与历史分审核台', '<a href="#profile" class="badge">返回个人主页</a>', 'h1')}
  <p class="sub-caption">如球友有开球网等历史成绩，可在通过时直接填写校准起点分。</p>
  ${reviews.length ? `<div class="grid">${reviews
    .map(
      app => `<article class="card">
        <div class="badges"><span class="badge gold">等待审核</span><span class="badge">${escape(app.city)}</span></div>
        <h3>${escape(app.real_name)} · ${escape(app.nickname)}</h3>
        <p>手机号：${escape(app.phone)} · 性别：${app.gender === 'F' ? '女' : '男'}</p>
        <p>自选起步分：<strong>${app.initial_rating} 分</strong>${app.club_name ? ` · 意向俱乐部：${escape(app.club_name)}` : ''}</p>
        <div class="actions">${button('审核通过', 'approve', app.id, '', '')}${button('退回修改', 'reject', app.id)}</div>
      </article>`
    )
    .join('')}</div>` : empty('目前没有待审核的新球友申请。')}`;
}

function render() {
  const [page, id] = (location.hash.slice(1) || 'events').split('/');
  for (const link of document.querySelectorAll('.desktop-nav a, .bottom-nav a')) {
    const active = link.hash === '#' + page || (page === 'player' && link.hash === '#profile');
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  $('account').textContent = state.me ? `${state.me.nickname} · ${state.me.rating}分` : '登录 / 登记';

  if (page === 'rankings') view.innerHTML = renderRankingsPage();
  else if (page === 'clubs') view.innerHTML = renderClubsPage();
  else if (page === 'rules') view.innerHTML = renderRulesPage();
  else if (page === 'profile' || page === 'player') view.innerHTML = renderProfilePage(page, id);
  else if (page === 'reviews') view.innerHTML = renderReviewsPage();
  else view.innerHTML = renderEventsPage();
}

function openForm(title, fieldsHtml, submitFn, label = '确认提交') {
  $('dialog-title').textContent = title;
  $('fields').innerHTML = fieldsHtml;
  $('form-error').textContent = '';
  $('submit').textContent = label;
  runForm = submitFn;
  if (!dialog.open) dialog.showModal();
}

const inputField = (label, name, type = 'text', value = '', attrs = 'required') =>
  `<label class="field-row">${label}<input ${attrs} name="${name}" type="${type}" value="${escape(value)}"></label>`;
const selectField = (label, name, options, selected = '', required = true) =>
  `<label class="field-row">${label}<select name="${name}" ${required ? 'required' : ''}><option value="">请选择</option>${options
    .map(o => `<option value="${escape(o.value)}" ${String(o.value) === String(selected) ? 'selected' : ''}>${escape(o.label)}</option>`)
    .join('')}</select></label>`;

function applicationFields(player = {}) {
  const levels = state.meta?.startingLevels || [];
  const clubs = state.clubs || [];
  return (
    inputField('真实姓名（实名报名防冒名）', 'real_name', 'text', player.real_name || '', 'required maxlength="40"') +
    inputField('手机号码（11 位）', 'phone', 'tel', player.phone || '', 'required maxlength="11" pattern="1[3-9][0-9]{9}"') +
    selectField('性别', 'gender', [{ value: 'M', label: '男' }, { value: 'F', label: '女' }], player.gender || 'M') +
    inputField('所在城市', 'city', 'text', player.city || '徐州市', 'required maxlength="40"') +
    selectField(
      '平时水平自评（打几场后系统会自动调准）',
      'initial_rating',
      levels.map(l => ({ value: l.points, label: `${l.points} 分 · ${l.label}` })),
      player.initial_rating || ''
    ) +
    selectField(
      '选择常去的俱乐部/球队（可选）',
      'club_id',
      clubs.map(c => ({ value: c.id, label: `${c.name} (${c.city})` })),
      player.club_id || '',
      false
    )
  );
}

function auth(isRegister = false, prefill = '') {
  const fields =
    inputField('邮箱（用于登录账号）', 'email', 'email', prefill, 'required autocomplete="email" maxlength="254"') +
    inputField('密码（至少 8 位数字或字母）', 'password', 'password', '', `required minlength="8" maxlength="128" autocomplete="${isRegister ? 'new-password' : 'current-password'}"`) +
    (isRegister ? inputField('球场昵称（对外展示的名字）', 'nickname', 'text', '', 'required maxlength="30"') + applicationFields() : '') +
    `<p style="margin-top:8px">${button(isRegister ? '已有账号？点这里登录' : '第一次来？点这里实名登记', isRegister ? 'login' : 'register', '', '', 'secondary btn-block')}</p>`;

  openForm(
    isRegister ? '新球友实名登记' : '登录球台',
    fields,
    async data => {
      await api(isRegister ? 'register' : 'login', data);
      if (isRegister) location.hash = 'profile';
    },
    isRegister ? '提交登记申请' : '登录'
  );
}

function scoreForm(operation, match) {
  const bestOf = match.best_of === 5 ? 5 : 3;
  const titles = { report: '填写每局比分', correct: '更正已确认的比分' };
  const rowsHtml = Array.from({ length: bestOf }, (_, i) => {
    const g = match.games?.[i] || ['', ''];
    const req = i < Math.ceil(bestOf / 2) ? 'required' : '';
    return `<div class="sg-label">第 ${i + 1} 局</div>
      <input type="number" inputmode="numeric" name="g${i}a" value="${escape(g[0])}" min="0" max="99" ${req}>
      <input type="number" inputmode="numeric" name="g${i}b" value="${escape(g[1])}" min="0" max="99" ${req}>`;
  }).join('');

  openForm(
    titles[operation],
    `<p class="muted">请按顺序填入每局得分，两局分出胜负时第 3 局留空即可。</p>
    <div class="score-grid">
      <div></div><div class="sg-head">${escape(match.a_name)}</div><div class="sg-head">${escape(match.b_name)}</div>
      ${rowsHtml}
    </div>` +
      (operation === 'correct' ? '<label class="field-row">更正原因（必填，系统会自动重算积分）<textarea name="reason" required maxlength="500" rows="3"></textarea></label>' : ''),
    async data => {
      const games = [];
      const minReq = Math.ceil(bestOf / 2);
      for (let i = 0; i < bestOf; i++) {
        const sa = String(data[`g${i}a`] ?? '').trim();
        const sb = String(data[`g${i}b`] ?? '').trim();
        if (i >= minReq && sa === '' && sb === '') continue;
        if (sa === '' || sb === '') throw new Error(`请把第 ${i + 1} 局双方比分填写完整`);
        games.push([Number(sa), Number(sb)]);
      }
      await api(`matches/${match.id}/${operation}`, { games, reason: data.reason });
    },
    operation === 'correct' ? '确认更正并重算积分' : '保存比分'
  );
}

async function handle(action, id, extra) {
  const { me, events, matches, clubs, meta } = state;
  if (action === 'reload') return refresh();
  if (action === 'go-profile') { location.hash = 'profile'; return; }
  if (action === 'filter-tier') { state.eventTier = extra; return render(); }
  if (action === 'filter-format') { state.eventFormat = extra; return render(); }
  if (action === 'rank-mode') { state.rankMode = extra; return render(); }
  if (action === 'rank-track') { state.rankTrack = extra; return refresh(); }
  if (action === 'login' || action === 'register') return auth(action === 'register', form.elements.email?.value);

  if (action === 'copy-card' && state.playerCard) {
    const c = state.playerCard;
    const text = `【球台战报】${c.nickname}｜水平分 ${c.rating}分（${c.level}·${friendlyConf(c.confidence)}）｜赛季总分 ${c.seasonQp}｜战绩 ${c.wins}胜${c.played - c.wins}负（胜率${c.winRate}%）｜俱乐部：${c.club_name || '自由球友'}`;
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text).catch(() => {});
    notify('战报分享文字已复制，可直接发到微信群');
    return;
  }

  if (!me) return auth(false);

  switch (action) {
    case 'logout':
      await api('logout', {});
      location.hash = 'events';
      return refresh();

    case 'nickname':
      return openForm(
        '修改个人资料',
        inputField('球场昵称', 'nickname', 'text', me.nickname, 'required maxlength="30"') +
          inputField('常驻城市', 'city', 'text', me.city || '徐州市', 'required maxlength="40"'),
        data => api('profile', data)
      );

    case 'reapply':
      return openForm('修改并重新提交审核', applicationFields(me), data => api('reapply', data));

    case 'choose-club':
      return openForm(
        '绑定 / 更换主战俱乐部',
        '<p class="muted">绑定主战俱乐部后需满 90 天方可更换。</p>' +
          selectField('选择主战俱乐部', 'club_id', clubs.map(c => ({ value: c.id, label: `${c.name} · ${c.city} (${starsText(c.starLevel)})` })), me.club_id || ''),
        data => api('me/club', { club_id: Number(data.club_id) })
      );

    case 'bind-club': {
      const club = clubs.find(c => c.id === id);
      return openForm(
        '确认加入主战俱乐部',
        `<p>确定将「<strong>${escape(club?.name)}</strong>」设为您的主战俱乐部吗？绑定后 90 天内不可更换。</p>`,
        () => api('me/club', { club_id: id })
      );
    }

    case 'create-club':
      return openForm(
        '申请入驻俱乐部 / 球馆',
        inputField('俱乐部或球馆名称', 'name', 'text', '', 'required maxlength="60"') +
          selectField('类型', 'org_type', [{ value: 'venue', label: '认证球馆（有固定球台场地）' }, { value: 'club', label: '民间球队 / 单位协会（无自有球台也可）' }, { value: 'partner', label: '城市合作方' }], 'club') +
          inputField('所在省份', 'province', 'text', '江苏省', 'required maxlength="30"') +
          inputField('所在城市', 'city', 'text', me.city || '徐州市', 'required maxlength="30"') +
          inputField('区 / 县', 'district', 'text', '睢宁县', 'maxlength="30"') +
          inputField('详细地址（球队可留空）', 'address', 'text', '', 'maxlength="120"') +
          inputField('球台数量（非球馆填 0）', 'table_count', 'number', '0', 'min="0" max="500"'),
        data => api('clubs', data),
        '提交入驻申请'
      );

    case 'penalize-club': {
      const club = clubs.find(c => c.id === id);
      return openForm(
        `信用处理 · ${club?.name || ''}`,
        inputField('处理原因', 'reason', 'text', '', 'required maxlength="300"') +
          inputField('扣除贡献分', 'penalty_points', 'number', '50', 'required min="0" max="1000"') +
          inputField('扣除星级', 'star_deduction', 'number', '1', 'required min="0" max="4"') +
          inputField('暂停办赛天数', 'suspend_days', 'number', '30', 'required min="0" max="365"'),
        data => api(`clubs/${id}/penalize`, data),
        '确认处理'
      );
    }

    case 'approve':
    case 'reject': {
      const app = state.reviews.find(p => p.id === id);
      if (!app) return refresh();
      return openForm(
        (action === 'approve' ? '审核通过 · ' : '退回修改 · ') + app.real_name,
        action === 'approve'
          ? `<p class="muted">自评起步分：${app.initial_rating} 分。如有开球网等历史依据，可代为填入校准分（留空则按 ${app.initial_rating}）。</p>` +
              inputField('历史参考校准分（可选 400–3000）', 'override_rating', 'number', '', 'min="400" max="3000"')
          : inputField('退回原因', 'reason', 'text', '', 'required maxlength="300"'),
        data => api(`reviews/${id}/${action}`, data)
      );
    }

    case 'create-event': {
      const tiers = meta?.eventTiers || [];
      const divs = meta?.divisions || [];
      const defaultStart = new Date(Date.now() + 86400000).toISOString().slice(0, 16);
      const defaultDeadline = new Date(Date.now() + 72000000).toISOString().slice(0, 16);
      return openForm(
        '发布新比赛（自动校验保险与合规）',
        inputField('比赛名称', 'title', 'text', '', 'required maxlength="100"') +
          selectField('主办俱乐部/球馆', 'club_id', clubs.map(c => ({ value: c.id, label: `${c.name} (${starsText(c.starLevel)})` })), me.club_id || clubs[0]?.id || '') +
          selectField('比赛规格', 'tier', tiers.map(t => ({ value: t.code, label: `${friendlyTierMap[t.code] || t.label} (需${t.minStar}星)` })), 'T1') +
          selectField('赛制', 'format', [{ value: 'singles', label: '个人单打赛' }, { value: 'team', label: '俱乐部限分团体赛' }], 'singles') +
          selectField('局制', 'best_of', [{ value: 3, label: '三局两胜' }, { value: 5, label: '五局三胜' }], 3) +
          selectField('参赛分组', 'division', divs.map(d => ({ value: d.name, label: d.friendlyName || d.name })), divs[0]?.name || '') +
          inputField('比赛地点', 'venue', 'text', '广盛家具城乒乓球中心', 'required maxlength="100"') +
          inputField('城市', 'city', 'text', me.city || '徐州市', 'required maxlength="40"') +
          inputField('开赛时间', 'starts_at', 'datetime-local', defaultStart, 'required') +
          inputField('报名截止时间', 'deadline', 'datetime-local', defaultDeadline, 'required') +
          inputField('人数上限', 'capacity', 'number', '16', 'required min="2" max="512"') +
          inputField('团体总分上限（团体赛选填）', 'team_rating_cap', 'number', '', 'min="1000" max="20000"') +
          inputField('赛务费（元，用于场地用球保险）', 'fee_yuan', 'number', '30', 'required min="0" max="2000"') +
          inputField('单日意外险（元/人，周赛以上 ≥ 1）', 'insurance_yuan', 'number', '3', 'required min="0" max="100"') +
          selectField('奖励设置（周/月/市赛禁用现金）', 'reward_type', [
            { value: 'supplies', label: '比赛用球 / 器材与练球券' },
            { value: 'honor', label: '荣誉证书 / 奖牌' },
            { value: 'tickets', label: '省市大赛晋级门票' },
            { value: 'sponsored_cash', label: '赞助商现金奖（仅省赛/总决赛）' },
          ], 'supplies') +
          inputField('赞助商名称（现金奖必填）', 'sponsor_name', 'text', '', 'maxlength="80"') +
          inputField('赞助奖金总额（仅省赛/总决赛）', 'cash_pool_yuan', 'number', '0', 'min="0" max="1000000"'),
        data => api('events', { ...data, starts_at: new Date(data.starts_at).toISOString(), deadline: new Date(data.deadline).toISOString() }),
        '确认发布比赛'
      );
    }

    case 'join': {
      const ev = events.find(e => e.id === id);
      const needIns = ev?.tierMeta?.requireInsurance !== false;
      return openForm(
        `报名参加 · ${ev?.title || ''}`,
        `<p>您当前的报名核定分：<strong>${ev?.entryRating ?? me.entryRating} 分</strong></p>` +
          (needIns
            ? `<label class="check-row"><input type="checkbox" name="insurance_agreed" value="1" required><span>我同意赛务费中包含 <strong>¥${ev?.insurance_yuan ?? 3}</strong> 单日赛事意外险（保障打球安全）。</span></label>
               <label class="check-row"><input type="checkbox" name="waiver_agreed" value="1" required><span>我确认自己近期身体健康、无心脏病/严重高血压等不适宜打球的情况，并同意安全免责声明。</span></label>`
            : '<p class="muted">本场为馆内友好交流，确认后即可报名。</p>'),
        data => api(`events/${id}/join`, { insurance_agreed: Boolean(data.insurance_agreed), waiver_agreed: Boolean(data.waiver_agreed) }),
        '确认勾选并报名'
      );
    }

    case 'leave':
      return openForm('确认退赛', '<p>报名截止前可随时退出，您的名额会自动让给其他球友。</p>', () => api(`events/${id}/leave`, {}), '确认退赛');

    case 'auto-pair':
      return openForm('一键智能排赛', '<p>系统将按选手水平高低自动错开配对首轮对阵，无需手动一个个选人。</p>', () =>
        api(`events/${id}/auto-pair`, {}), '开始智能排赛'
      );

    case 'pair': {
      const roster = await api(`events/${id}/roster`);
      if (roster.length < 2) return notify('至少需要两位已报名球友。');
      const opts = roster.map(p => ({ value: p.id, label: `${p.nickname} · ${p.rating}分` }));
      return openForm('手动安排对阵', selectField('选手一', 'a', opts) + selectField('选手二', 'b', opts), data =>
        api(`events/${id}/pair`, { a: Number(data.a), b: Number(data.b) })
      );
    }

    case 'team-match': {
      const roster = await api(`events/${id}/roster`);
      if (roster.length < 2) return notify('已报名球友不足。');
      const clubOpts = clubs.map(c => ({ value: c.id, label: c.name }));
      const pOpts = roster.map(p => ({ value: p.id, label: `${p.nickname} (${p.rating}分 · ${p.club_name || '无俱乐部'})` }));
      return openForm(
        '安排三盘团体对抗赛',
        selectField('主队俱乐部', 'club_a_id', clubOpts) +
          selectField('客队俱乐部', 'club_b_id', clubOpts) +
          selectField('第 1 盘 主队选手', 'a1', pOpts) +
          selectField('第 1 盘 客队选手', 'b1', pOpts) +
          selectField('第 2 盘 主队选手', 'a2', pOpts) +
          selectField('第 2 盘 客队选手', 'b2', pOpts) +
          selectField('第 3 盘 主队选手', 'a3', pOpts) +
          selectField('第 3 盘 客队选手', 'b3', pOpts),
        data =>
          api(`events/${id}/team-matches`, {
            club_a_id: Number(data.club_a_id),
            club_b_id: Number(data.club_b_id),
            total_rubbers: 3,
            pairs: [
              { a: Number(data.a1), b: Number(data.b1) },
              { a: Number(data.a2), b: Number(data.b2) },
              { a: Number(data.a3), b: Number(data.b3) },
            ],
          })
      );
    }

    case 'award-qp': {
      const roster = await api(`events/${id}/roster`);
      if (!roster.length) return notify('本场暂无已报名球友。');
      const pOpts = roster.map(p => ({ value: p.id, label: `${p.nickname}` }));
      const plOpts = (meta?.qpPlacements || []).map(p => ({ value: p.code, label: p.label }));
      return openForm(
        '颁发本场赛季总分',
        selectField('获奖球友', 'player_id', pOpts) + selectField('获得名次', 'placement', plOpts, 'champion'),
        data => api(`events/${id}/award-qp`, { player_id: Number(data.player_id), placement: data.placement })
      );
    }

    case 'report':
    case 'correct': {
      const match = matches.find(m => m.id === id);
      if (match) return scoreForm(action, match);
      break;
    }

    case 'confirm':
      return openForm('确认比分并自动涨跌分', '<p>确认无误后，系统将立即结算双方水平分并更新排行榜。</p>', () =>
        api(`matches/${id}/confirm`, {}), '确认并计分'
      );
  }
}

document.addEventListener('click', async event => {
  const target = event.target.closest('button[data-action]');
  if (!target) return;
  try {
    await handle(target.dataset.action, Number(target.dataset.id), target.dataset.extra);
  } catch (error) {
    notify(error.message);
  }
});

document.addEventListener('change', event => {
  if (event.target.id === 'rank-city-select') {
    state.rankCity = event.target.value;
    void refresh();
  }
});

$('theme-toggle').addEventListener('click', toggleTheme);
$('font-toggle').addEventListener('click', toggleFont);
$('close').addEventListener('click', () => dialog.close());
$('account').addEventListener('click', () => (state.me ? (location.hash = 'profile') : auth(false)));

form.addEventListener('submit', async event => {
  event.preventDefault();
  $('submit').disabled = true;
  $('form-error').textContent = '';
  try {
    const raw = Object.fromEntries(new FormData(form));
    await runForm(raw);
    dialog.close();
    notify('操作已保存');
    await refresh();
  } catch (error) {
    $('form-error').textContent = error.message;
  } finally {
    $('submit').disabled = false;
  }
});

addEventListener('hashchange', () => {
  if (state.meta) render();
  void refresh();
});
addEventListener('focus', () => {
  if (!dialog.open) void refresh();
});

initPrefs();
refresh();
