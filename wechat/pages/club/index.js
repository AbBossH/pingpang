const api = require('../../api');
const theme = require('../../theme');

const labels = {
  login: '登录',
  register: '登记领水平分',
  profile: '保存资料',
  logout: '退出登录',
  publish: '发布新比赛',
  autoPair: '一键智能排赛',
  pair: '手动排赛',
  join: '我要报名参赛',
  leave: '已报名 · 点击退赛',
  approve: '审核通过',
  reject: '退回修改',
  reapply: '修改并重新提交',
  reviewStatus: '查看审核进度',
  report: '填写比分',
  confirm: '确认计分',
  correct: '更正比分',
  createClub: '申请入驻俱乐部',
  bindClub: '设为主战俱乐部',
  awardQp: '颁发赛季总分',
};
const states = {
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
const orgTypes = { venue: '认证球馆', club: '俱乐部/球队', partner: '城市协会' };
const rewardLabels = {
  honor: '荣誉奖牌',
  supplies: '用球/器材与练球券',
  tickets: '省市大赛门票',
  sponsored_cash: '商家赞助奖金',
};
const friendlyTierMap = {
  T0: '馆内交流',
  T1: '认证周赛',
  T2: '认证月赛',
  T3: '城市联赛',
  T4: '省级巡回赛',
  T5: '全国总决赛',
};
const friendlyDivMap = {
  '精英公开组 Open': '公开组 · 不限分数',
  '高手组 U1900': '高手组 · 1600至1899分',
  '进阶组 U1600': '进阶组 · 1300至1599分',
  '新秀组 U1300': '新秀组 · 1299分及以下',
};
const friendlyDivShort = {
  all: '全部组别',
  '精英公开组 Open': '公开组(不限)',
  '高手组 U1900': '高手组(1600-1899)',
  '进阶组 U1600': '进阶组(1300-1599)',
  '新秀组 U1300': '新秀组(1299以下)',
};

const pad = n => String(n).padStart(2, '0');
function stamp(value) {
  const d = new Date(value);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}
const starsText = n => '★'.repeat(n || 1) + '☆'.repeat(Math.max(0, 5 - (n || 1)));

function decorateMatch(m, me) {
  const mine = me && (m.a === me.id || m.b === me.id);
  const canManage = me && (me.isPlatformAdmin || me.role !== 'player');
  const actions = [];
  if (canManage && m.event_id) {
    if (m.status === 'scheduled') actions.push('report');
    if (m.status === 'reported') actions.push('confirm');
    if (m.status === 'confirmed') actions.push('correct');
  }
  const delta = mine && m.status === 'confirmed' ? (me.id === m.a ? m.a_delta : m.b_delta) : null;
  const deltaPrefix = delta !== null ? '水平分变化：' + (delta >= 0 ? '+' : '') + delta + ' 分' : '';
  return {
    ...m,
    mine: Boolean(mine),
    actions,
    state: states[m.status] || m.status,
    when: stamp(m.starts_at),
    tierDisplay: friendlyTierMap[m.event_tier] || '认证赛',
    score: (m.games || []).map(g => g.join(' 比 ')).join('，'),
    deltaText: deltaPrefix,
  };
}

const field = (key, label, kind = 'text', value = '') => ({ key, label, kind, value });
const select = (key, label, options) => ({ key, label, options, value: '', display: '' });

async function applicationFields(player = {}, clubs = []) {
  const levels = (await api('starting-levels')).map(l => ({ id: l.points, nickname: l.points + ' 分 · ' + l.label }));
  const tier = select('initial_rating', '平时水平自评（打几场会自动调准）', levels);
  const selected = levels.find(l => l.id === player.initial_rating);
  if (selected) {
    tier.value = selected.id;
    tier.display = selected.nickname;
  }
  const genderOpt = [
    { id: 'M', nickname: '男' },
    { id: 'F', nickname: '女' },
  ];
  const genderField = { ...select('gender', '性别', genderOpt), value: player.gender === 'F' ? 'F' : 'M', display: player.gender === 'F' ? '女' : '男' };
  const clubOpt = clubs.map(c => ({ id: c.id, nickname: c.name + ' (' + c.city + ')' }));
  const clubField = { ...select('club_id', '常去的俱乐部（可选）', clubOpt), optional: true };
  if (player.club_id) {
    const found = clubOpt.find(c => c.id === player.club_id);
    if (found) {
      clubField.value = found.id;
      clubField.display = found.nickname;
    }
  }
  return [
    field('real_name', '真实姓名（实名报名防冒名）', 'text', player.real_name || ''),
    { ...field('phone', '手机号码（11位）', 'number', player.phone || ''), placeholder: '请输入 11 位手机号' },
    genderField,
    field('city', '所在城市', 'text', player.city || '徐州市'),
    tier,
    clubField,
  ];
}

function schedule(prefix, label, at) {
  const [day, time] = stamp(at).split(' ');
  return [field(prefix + 'Day', label + '日期', 'date', day), field(prefix + 'Time', label + '时间', 'time', time)];
}
function instant(data, key) {
  const [y, m, d] = data[key + 'Day'].split('-').map(Number);
  const [h, min] = data[key + 'Time'].split(':').map(Number);
  return new Date(y, m - 1, d, h, min).toISOString();
}

Page({
  data: {
    themeOptions: theme.labels,
    themeIndex: 0,
    themeMenu: false,
    themeLabel: theme.labels[0],
    largeFont: false,
    fontLabel: '标准字',
    tabs: ['赛事', '排行', '俱乐部', '我的'],
    tab: '赛事',
    rankMode: 'qr',
    rankTrack: 'all',
    trackOptions: [
      { key: 'all', label: friendlyDivShort.all },
      { key: '精英公开组 Open', label: friendlyDivShort['精英公开组 Open'] },
      { key: '高手组 U1900', label: friendlyDivShort['高手组 U1900'] },
      { key: '进阶组 U1600', label: friendlyDivShort['进阶组 U1600'] },
      { key: '新秀组 U1300', label: friendlyDivShort['新秀组 U1300'] },
    ],
    labels,
    events: [],
    history: [],
    matches: [],
    visible: [],
    ranksQr: [],
    ranksQp: [],
    clubs: [],
    reviews: [],
    me: null,
    editor: null,
    busy: false,
    loading: true,
    loaded: false,
    loadError: '',
    error: '',
    fieldError: null,
    expandedEvent: null,
    showHistory: false,
    insuranceAgreed: false,
    waiverAgreed: false,
  },

  onLoad() {
    this.onKeyboardHeight = ({ height }) => {
      this.keyboardHeight = height;
      if (!height && this.errorScroll) this.scrollToFormError();
    };
    wx.onKeyboardHeightChange && wx.onKeyboardHeightChange(this.onKeyboardHeight);
  },
  onShow() {
    theme.apply(this);
    this.refresh();
  },
  onUnload() {
    wx.offKeyboardHeightChange && wx.offKeyboardHeightChange(this.onKeyboardHeight);
  },
  revealFormError(selector) {
    if (!this.data.editor) return;
    this.errorScroll = selector;
    if (this.keyboardHeight > 0) wx.hideKeyboard({ fail: () => this.scrollToFormError() });
    else this.scrollToFormError();
  },
  scrollToFormError() {
    const selector = this.errorScroll;
    this.errorScroll = null;
    if (!this.data.editor || !selector) return;
    wx.pageScrollTo({ selector, offsetTop: -16, duration: 200 });
  },
  toggleTheme() {
    this.setData({ themeMenu: !this.data.themeMenu });
  },
  toggleFont() {
    theme.toggleFont(this);
  },
  changeTheme(event) {
    theme.select(this, event.currentTarget.dataset.index);
    this.setData({ themeMenu: false });
  },
  async onPullDownRefresh() {
    try { await this.refresh(); } finally { wx.stopPullDownRefresh(); }
  },
  switchRankMode(e) {
    this.setData({ rankMode: e.currentTarget.dataset.mode });
  },
  async switchRankTrack(e) {
    const track = e.currentTarget.dataset.track;
    this.setData({ rankTrack: track });
    await this.refresh();
  },
  toggleInsurance() {
    this.setData({ insuranceAgreed: !this.data.insuranceAgreed, error: '' });
  },
  toggleWaiver() {
    this.setData({ waiverAgreed: !this.data.waiverAgreed, error: '' });
  },

  async refresh() {
    const revision = (this.revision = (this.revision || 0) + 1);
    const tab = this.data.tab;
    this.setData({ loading: true, loadError: '' });
    try {
      const rankPath = 'rankings?track=' + encodeURIComponent(this.data.rankTrack);
      const paths =
        tab === '赛事'
          ? ['me', 'events', 'matches', 'clubs']
          : tab === '排行'
            ? [rankPath]
            : tab === '俱乐部'
              ? ['me', 'clubs']
              : ['me', 'matches', 'clubs', rankPath];

      const settled = await Promise.allSettled(paths.map(p => api(p)));
      if (revision !== this.revision) return;

      const results = {};
      paths.forEach((p, idx) => {
        const key = p.startsWith('rankings') ? 'rankings' : p;
        results[key] = settled[idx];
      });
      const required = tab === '赛事' ? 'events' : tab === '排行' ? 'rankings' : tab === '俱乐部' ? 'clubs' : 'me';
      if (results[required].status === 'rejected') throw results[required].reason;

      const meRaw = results.me ? results.me.value || null : this.data.me;
      const me = meRaw
        ? {
            ...meRaw,
            confidenceLabel: meRaw.confidence ? meRaw.confidence.label : '正在定级',
            clubDisplay: meRaw.club_name || '暂未绑定主战俱乐部',
          }
        : null;
      const events = results.events && results.events.value ? results.events.value : [];
      const matches = results.matches && results.matches.value ? results.matches.value : [];
      const clubsRaw = results.clubs && results.clubs.value ? results.clubs.value : this.data.clubs;
      const rankObj = results.rankings && results.rankings.value ? results.rankings.value : null;
      const ranksQrRaw = rankObj ? rankObj.qr || [] : this.data.ranksQr;
      const ranksQpRaw = rankObj ? rankObj.qp || [] : this.data.ranksQp;
      const reviews = me && me.isPlatformAdmin && tab === '我的' ? await api('reviews').catch(() => null) : [];
      if (revision !== this.revision) return;

      const clubs = clubsRaw.map(c => ({
        ...c,
        orgLabel: orgTypes[c.org_type] || c.org_type,
        starsText: starsText(c.starLevel),
        isMine: Boolean(me && me.club_id === c.id),
      }));

      const ranksQr = ranksQrRaw.map(p => ({
        ...p,
        confLabel: p.confidence ? p.confidence.label : '正在定级',
        clubDisplay: p.club_name || '自由球友',
      }));
      const ranksQp = ranksQpRaw.map(p => ({
        ...p,
        trackDisplay: friendlyDivShort[p.track] || p.track,
      }));

      const decorated = matches.map(m => decorateMatch(m, me));
      const byEvent = new Map();
      for (const m of decorated) {
        if (m.event_id == null) continue;
        const k = String(m.event_id);
        if (!byEvent.has(k)) byEvent.set(k, []);
        byEvent.get(k).push(m);
      }

      const now = Date.now();
      const eventCards = events.map(event => {
        const elapsed = Date.parse(event.starts_at) < now;
        const closed = Date.parse(event.deadline) <= now;
        const full = event.enrolled >= event.capacity;
        const pairings = byEvent.get(String(event.id)) || [];
        const canManage = Boolean(
          me && (me.isPlatformAdmin || me.role === 'city_partner' || (me.role === 'club_admin' && me.club_id === event.club_id))
        );
        const action = closed
          ? canManage && event.enrolled >= 2
            ? 'autoPair'
            : ''
          : event.joined
            ? 'leave'
            : full
              ? ''
              : me && me.review_status !== 'approved'
                ? 'reviewStatus'
                : event.eligible === false
                  ? ''
                  : 'join';
        const needIns = !event.tierMeta || event.tierMeta.requireInsurance !== false;
        return {
          ...event,
          when: stamp(event.starts_at),
          cutoff: stamp(event.deadline),
          pairings,
          action,
          canManage,
          elapsed,
          closed,
          formatLabel: event.format === 'team' ? '限分团体赛' : '单打比赛',
          tierLabel: friendlyTierMap[event.tier] || event.tier,
          divLabel: friendlyDivMap[event.division] || event.division,
          rewardLabel: rewardLabels[event.reward_type] || '用球器材与练球券',
          needIns,
          eligibilityNote:
            !closed && !event.joined && me && me.review_status === 'approved' && event.eligible === false
              ? event.ineligibleReason || '您当前的核定分不符合本组别'
              : '',
          entryStatus: elapsed
            ? '已开赛'
            : closed
              ? event.joined
                ? '已报名 · 截止'
                : '报名截止'
              : event.joined
                ? '已报名'
                : full
                  ? '名额已满'
                  : '正在报名',
        };
      });

      const upcoming = eventCards.filter(e => !e.elapsed);
      const history = eventCards.filter(e => e.elapsed);
      const ownQr = me && ranksQr.find(p => p.id === me.id);

      this.setData({
        me,
        own: ownQr || null,
        reviews,
        reviewLabel: me ? reviewLabels[me.review_status] : '',
        loaded: true,
        ranksQr,
        ranksQp,
        clubs,
        matches: decorated,
        ...(tab === '赛事' ? { events: upcoming, history } : {}),
      });
      this.filter();
    } catch (e) {
      if (revision === this.revision) this.setData({ loadError: e.message });
    } finally {
      if (revision === this.revision) this.setData({ loading: false });
    }
  },

  filter() {
    const { tab, matches } = this.data;
    this.setData({ visible: matches.filter(m => tab === '我的' && m.mine) });
  },

  async switchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    if (this.data.busy || tab === this.data.tab || !(await this.canLeaveEditor())) return;
    this.setData({ tab, editor: null, error: '', loaded: false });
    this.filter();
    await this.refresh();
  },

  async canLeaveEditor() {
    if (!this.data.editor || !this.data.editor.dirty) return true;
    const result = await wx.showModal({ title: '放弃已填写内容？', content: '离开后本次填写会丢失。', confirmText: '放弃', cancelText: '继续填写' });
    return result.confirm;
  },

  toggleHistory() {
    this.setData({ showHistory: !this.data.showHistory });
  },
  togglePairings(e) {
    const { id } = e.currentTarget.dataset;
    this.setData({ expandedEvent: this.data.expandedEvent === id ? null : id });
  },
  async cancel() {
    if (await this.canLeaveEditor()) this.setData({ editor: null, error: '' });
  },
  change(e) {
    this.setData({ ['editor.fields[' + e.currentTarget.dataset.index + '].value']: e.detail.value, 'editor.dirty': true, fieldError: null });
  },
  pick(e) {
    const i = e.currentTarget.dataset.index;
    const p = this.data.editor.fields[i].options[e.detail.value];
    this.setData({
      ['editor.fields[' + i + '].value']: p.id,
      ['editor.fields[' + i + '].display']: p.nickname,
      'editor.dirty': true,
      fieldError: null,
    });
  },
  changeScore(e) {
    const { game, side } = e.currentTarget.dataset;
    this.setData({ ['editor.games[' + game + '].scores[' + side + ']']: e.detail.value, 'editor.dirty': true, fieldError: null });
  },

  async act(e) {
    if (this.data.busy) return;
    let { action, id } = e.currentTarget.dataset;
    const { me, matches, clubs } = this.data;
    if (!me && !['login', 'register'].includes(action)) action = 'login';
    const event = [...this.data.events, ...this.data.history].find(item => String(item.id) === String(id)) || null;
    const match = matches.find(m => m.id === Number(id));

    if (action === 'logout') {
      await api('logout', {});
      this.setData({ me: null, editor: null });
      await this.refresh();
      wx.showToast({ title: '已退出登录', icon: 'none' });
      return;
    }

    if (action === 'bindClub') {
      const club = clubs.find(c => String(c.id) === String(id));
      const res = await wx.showModal({
        title: '设为主战俱乐部',
        content: '绑定「' + (club ? club.name : '') + '」后，90 天内不可更换。',
      });
      if (!res.confirm) return;
      await api('me/club', { club_id: Number(id) });
      await this.refresh();
      wx.showToast({ title: '绑定成功', icon: 'none' });
      return;
    }

    if (action === 'autoPair') {
      await api('events/' + id + '/auto-pair', {});
      await this.refresh();
      wx.showToast({ title: '智能排赛完成', icon: 'none' });
      return;
    }

    let fields = [];
    let path = action;
    let summary = [];
    let games = null;

    this.setData({ busy: true, error: '', insuranceAgreed: false, waiverAgreed: false });
    try {
      if (['login', 'register'].includes(action)) {
        fields = [
          { ...field('email', '邮箱（登录账号）'), placeholder: 'name@example.com' },
          { ...field('password', '密码', 'password'), placeholder: action === 'register' ? '至少 8 位数字或字母' : '' },
        ];
        if (action === 'register') fields.push(field('nickname', '球场昵称'), ...(await applicationFields({}, clubs)));
      } else if (action === 'reviewStatus') {
        this.setData({ tab: '我的', loaded: false });
        this.filter();
        await this.refresh();
        return;
      } else if (action === 'reapply') {
        fields = await applicationFields(me, clubs);
      } else if (action === 'approve' || action === 'reject') {
        path = 'reviews/' + id + '/' + action;
        const app = this.data.reviews.find(item => String(item.id) === String(id));
        if (app) summary = [app.real_name + ' · ' + app.nickname, '自评起步分 ' + app.initial_rating + ' 分'];
        if (action === 'approve') fields = [{ ...field('override_rating', '历史参考校准分（可选）', 'number', ''), optional: true, placeholder: '留空则按自评分' }];
        else fields = [field('reason', '退回原因')];
      } else if (action === 'profile') {
        fields = [field('nickname', '球场昵称', 'text', me.nickname), field('city', '常驻城市', 'text', me.city || '徐州市')];
      } else if (action === 'createClub') {
        path = 'clubs';
        const orgOpts = [
          { id: 'venue', nickname: '认证球馆（有球台场地）' },
          { id: 'club', nickname: '民间球队/单位协会（无需球馆）' },
          { id: 'partner', nickname: '城市合作方' },
        ];
        fields = [
          field('name', '俱乐部/球馆名称'),
          { ...select('org_type', '类型', orgOpts), value: 'club', display: '民间球队/单位协会（无需球馆）' },
          field('city', '所在城市', 'text', me.city || '徐州市'),
          { ...field('district', '区/县', 'text', '睢宁县'), optional: true },
          { ...field('table_count', '球台数量（非球馆填0）', 'number', '0'), optional: true },
        ];
      } else if (action === 'publish') {
        const meta = await api('meta');
        const tierOpts = meta.eventTiers.map(t => ({ id: t.code, nickname: friendlyTierMap[t.code] || t.label }));
        const divOpts = meta.divisions.map(d => ({ id: d.name, nickname: d.friendlyName || d.name }));
        const clubOpts = clubs.map(c => ({ id: c.id, nickname: c.name }));
        const start = Date.now() + 86400000;
        path = 'events';
        fields = [
          field('title', '比赛名称'),
          { ...select('club_id', '主办俱乐部', clubOpts), value: me.club_id || (clubOpts[0] && clubOpts[0].id) || '', display: me.club_name || (clubOpts[0] && clubOpts[0].nickname) || '' },
          { ...select('tier', '比赛规格', tierOpts), value: 'T1', display: friendlyTierMap.T1 },
          { ...select('division', '参赛分组', divOpts), value: divOpts[0].id, display: divOpts[0].nickname },
          field('venue', '地点', 'text', '广盛家具城乒乓球中心'),
          field('city', '城市', 'text', me.city || '徐州市'),
          ...schedule('start', '开赛', start),
          ...schedule('end', '报名截止', start - 3600000),
          field('capacity', '人数上限', 'number', '16'),
          field('fee_yuan', '赛务费（元）', 'number', '30'),
          field('insurance_yuan', '单日意外险（元）', 'number', '3'),
        ];
      } else if (action === 'pair') {
        const people = await api('events/' + id + '/roster');
        if (people.length < 2) throw Error('至少需要两位已报名球友');
        path = 'events/' + id + '/pair';
        fields = [select('a', '选手一', people), select('b', '选手二', people)];
      } else if (action === 'awardQp') {
        const people = await api('events/' + id + '/roster');
        if (!people.length) throw Error('本场暂无已报名球友');
        const plOpts = [
          { id: 'champion', nickname: '冠军' },
          { id: 'runner_up', nickname: '亚军' },
          { id: 'semifinal', nickname: '四强' },
          { id: 'quarterfinal', nickname: '八强' },
          { id: 'participant', nickname: '完赛参与' },
        ];
        path = 'events/' + id + '/award-qp';
        fields = [select('player_id', '获奖球友', people), { ...select('placement', '获得名次', plOpts), value: 'champion', display: '冠军' }];
      } else if (['join', 'leave'].includes(action)) {
        path = 'events/' + id + '/' + action;
        if (action === 'join' && event) {
          summary = [
            '您当前的报名核定分：' + (event.entryRating || me.entryRating) + ' 分',
            '赛务费 ¥' + event.fee_yuan + (event.needIns ? '（含 ¥' + event.insurance_yuan + ' 单日意外险）' : ''),
          ];
        }
      } else {
        path = 'matches/' + id + '/' + action;
        summary = [match.a_name + ' 对阵 ' + match.b_name];
        if (match.score) summary.push((action === 'correct' ? '原比分：' : '比分：') + match.score);
        if (action === 'report' || action === 'correct') {
          const totalGames = match.best_of === 5 ? 5 : 3;
          games = Array.from({ length: totalGames }, (_, i) => ({ number: i + 1, scores: ((match.games && match.games[i]) || ['', '']).map(String) }));
        }
        if (action === 'correct') fields.push(field('reason', '更正原因（必填）'));
      }

      this.setData({
        fieldError: null,
        editor: {
          title: action === 'register' ? '新球友实名登记' : labels[action] || action,
          path,
          action,
          fields,
          summary,
          games,
          matchNames: games ? [match.a_name, match.b_name] : null,
          event,
        },
      });
      wx.pageScrollTo({ scrollTop: 0, duration: 0 });
    } catch (err) {
      this.setData({ error: err.message });
    } finally {
      this.setData({ busy: false });
    }
  },

  async submit() {
    if (this.data.busy || !this.data.editor) return;
    this.errorScroll = null;
    const { path, action, fields, games, event } = this.data.editor;
    this.setData({ busy: true, error: '', fieldError: null });
    try {
      const data = {};
      for (const [index, f] of fields.entries()) {
        const value = String(f.value === undefined || f.value === null ? '' : f.value).trim();
        let message;
        if (!value && !f.optional) message = f.options ? '请选择' + f.label : '请填写' + f.label;
        else if (value && f.key === 'phone' && !/^1[3-9]\d{9}$/.test(value)) message = '请输入有效的 11 位手机号';
        else if (action === 'register' && f.key === 'password' && String(f.value).length < 8) message = '密码至少需要 8 位';
        if (message) {
          this.setData({ fieldError: { index, message } }, () => this.revealFormError('#field-' + index));
          return;
        }
        if (value) data[f.key] = f.kind === 'password' ? f.value : typeof f.value === 'string' ? value : f.value;
      }

      if (data.startDay) data.starts_at = instant(data, 'start');
      if (data.endDay) data.deadline = instant(data, 'end');

      if (action === 'join' && (!event || event.needIns)) {
        if (!this.data.insuranceAgreed || !this.data.waiverAgreed) {
          throw Error('请先勾选单日赛事意外险并确认健康安全声明');
        }
        data.insurance_agreed = true;
        data.waiver_agreed = true;
      }

      if (games) {
        const minReq = games.length === 5 ? 3 : 2;
        data.games = games
          .map(g => g.scores)
          .filter(([a, b], i) => i < minReq || a !== '' || b !== '')
          .map(([a, b], i) => {
            if (!/^\d+$/.test(a) || !/^\d+$/.test(b)) throw Error('请把第 ' + (i + 1) + ' 局双方比分填完整');
            return [Number(a), Number(b)];
          });
      }

      if (this.keyboardHeight > 0) wx.hideKeyboard();
      await api(path, data);
      this.setData({ editor: null, tab: action === 'register' || action === 'reapply' ? '我的' : this.data.tab });
      await this.refresh();
      wx.showToast({ title: '操作已保存', icon: 'none' });
    } catch (e) {
      this.setData({ error: e.message }, () => this.revealFormError('#editor-error'));
    } finally {
      this.setData({ busy: false });
    }
  },
});
