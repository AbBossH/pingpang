const $ = id => document.getElementById(id);
const view = $('view');
const dialog = $('dialog');
const form = $('action-form');
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const format = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
const time = value => format.format(new Date(value));
const signed = value => value > 0 ? `+${value}` : String(value);
const status = { invited:'待接受', scheduled:'待比赛', reported:'待确认', disputed:'有异议', confirmed:'已计分', void:'已作废' };
const reviewLabels = { incomplete:'待补充资料', pending:'等待管理员审核', rejected:'申请已退回', approved:'审核已通过' };
let state = {};
let runForm;
let noticeTimer;
let loadVersion = 0;

async function api(path, data) {
  const response = await fetch('/api/' + path, data === undefined ? {} : {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}
function notify(message) {
  $('notice').textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => $('notice').textContent = '', 4500);
}
async function refresh() {
  const version = ++loadVersion;
  try {
    const [me, events, matches, rankings] = await Promise.all(['me','events','matches','rankings'].map(path => api(path)));
    const reviews = me?.admin && location.hash === '#reviews' ? await api('reviews') : [];
    const guide = location.hash === '#rules' ? await api('rating-guide') : [];
    if (version !== loadVersion) return;
    state = { me, events, matches, rankings, reviews, guide };
    render();
  } catch (error) {
    if (version === loadVersion) view.innerHTML = `<p class="empty">${escape(error.message)} <button data-action="reload">重试</button></p>`;
  } finally {
    if (version === loadVersion) view.removeAttribute('aria-busy');
  }
}
const button = (label, action, id = '', extra = '', secondary = true) =>
  `<button type="button" data-action="${action}" data-id="${id}" data-extra="${extra}" class="${secondary ? 'secondary' : ''}">${label}</button>`;
const empty = message => `<p class="empty">${message}</p>`;
const cards = (list, renderCard, message) => list.length ? `<div class="grid">${list.map(renderCard).join('')}</div>` : empty(message);
const playerLink = (id, name) => `<a href="#player/${id}">${escape(name)}</a>`;
const heading = (title, action = '', level = 'h2') => `<div class="heading"><${level}>${title}</${level}>${action}</div>`;
const rulesLink = '<a class="rules-link" href="#rules">积分规则</a>';

function eventCard(event) {
  const { me } = state;
  const open = Date.parse(event.deadline) > Date.now();
  const full = event.enrolled >= event.capacity;
  let action = '';
  if (open && event.joined) action = button('退赛', 'leave', event.id);
  else if (open && !full && me && me.review_status !== 'approved') action = button(reviewLabels[me.review_status], 'review-status');
  else if (open && !full) action = button('我要报名', 'join', event.id, '', false);
  else if (!open && me?.admin) action = button('安排对阵', 'pair', event.id);
  return `<article class="card">
    <span class="tag">${event.joined ? '已报名' : open ? full ? '已满员' : '报名中' : '报名已截止'}</span>
    <h3>${escape(event.title)}</h3><p>${time(event.starts_at)} · ${escape(event.venue)}</p>
    <p class="division">${escape(event.division || '公开组')} · 男女混合单打</p><details><summary>参赛规程</summary><p>按报名时的本站 Elo 分组，首次注册自选积分档，审核通过后可报名。截止前可退赛，截止后由主办方安排对阵。</p><p>每场三局两胜，每局 11 分，10 平后须领先 2 分。逐局记录比分，赛果确认后更新积分。</p>${rulesLink}</details><p>报名截止 ${time(event.deadline)}</p><p>报名人数 ${event.enrolled} / ${event.capacity}</p>
    ${action ? `<div class="actions">${action}</div>` : ''}
  </article>`;
}
function matchCard(match, profileId) {
  const { me } = state;
  const participant = me && [match.a, match.b].includes(me.id);
  const action = (label, operation) => button(label, operation, match.id);
  const actions = [];
  if (me?.admin && match.event_id) {
    if (match.status === 'scheduled') actions.push(action('录入比分','report'));
    if (match.status === 'reported') actions.push(action('确认并计分','confirm'));
    if (match.status === 'confirmed') actions.push(action('更正赛果','correct'));
  }
  const delta = profileId === match.a ? match.a_delta : profileId === match.b ? match.b_delta : null;
  const games = match.games?.map(([a,b]) => `${a}–${b}`).join(' / ');
  return `<article class="card">
    <span class="tag">${escape(match.event_title ?? '历史比赛')} · ${status[match.status]}</span>
    <h3>${playerLink(match.a, match.a_name)} 对 ${playerLink(match.b, match.b_name)}</h3>
    <p>${time(match.starts_at)} · ${escape(match.venue)}</p>
    ${games ? `<p class="score">逐局比分 ${games}</p>` : ''}
    ${delta != null ? `<strong class="delta">${signed(delta)} Elo</strong>` : ''}
    ${match.status === 'disputed' && (participant || me?.admin) ? `<p>异议：${escape(match.dispute)}</p>` : ''}
    ${actions.length ? `<div class="actions">${actions.join('')}</div>` : ''}
  </article>`;
}
function render() {
  const { me, events, matches, rankings } = state;
  const [page, id] = (location.hash.slice(1) || 'events').split('/');
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === '#' + page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  $('account').textContent = me?.nickname ?? '登录 / 注册';
  if (page === 'reviews' && me?.admin) {
    view.innerHTML = heading('注册审核', '', 'h1') + cards(state.reviews, applicant =>
      `<article class="card"><h3>${escape(applicant.real_name)} · ${escape(applicant.nickname)}</h3>
      <p>手机号 ${escape(applicant.phone)}</p><p>初始积分 ${applicant.initial_rating}</p>
      <div class="actions">${button('通过','approve',applicant.id,'',false)}${button('退回','reject',applicant.id)}</div></article>`, '暂无待审核申请。');
  } else if (page === 'rules') {
    view.innerHTML = heading('积分规则', '<a href="#events">查看赛事</a>', 'h1') +
      state.guide.map(section => `<section class="card guide"><h2>${escape(section.title)}</h2>${section.lines.map(line => '<p>'+escape(line)+'</p>').join('')}</section>`).join('');
  } else if (page === 'rankings') {
    view.innerHTML = heading('Elo 排行榜', rulesLink, 'h1') + '<p class="muted">首场赛果确认后上榜，同分并列。</p>' + (rankings.length ? `
      <div class="table-wrap"><table><thead><tr><th scope="col">排名</th><th scope="col">选手</th><th scope="col">积分</th><th scope="col">胜</th><th scope="col">负</th><th scope="col">胜率</th></tr></thead>
      <tbody>${rankings.map(p => `<tr><td>${p.rank}</td><td>${playerLink(p.id,p.nickname)}</td><td class="delta">${p.rating}</td><td>${p.wins}</td><td>${p.played-p.wins}</td><td>${p.winRate}%</td></tr>`).join('')}</tbody></table></div>` : empty('暂无已计分的比赛。'));
  } else if (page === 'player' || page === 'profile') {
    const selected = page === 'profile' ? me?.id : Number(id);
    const self = selected === me?.id && Boolean(me);
    const ranked = rankings.find(p => p.id === selected);
    const record = matches.filter(m => m.status === 'confirmed' && [m.a,m.b].includes(selected));
    const knownMatch = matches.find(m => [m.a,m.b].includes(selected));
    const fallbackName = knownMatch?.a === selected ? knownMatch?.a_name : knownMatch?.b_name;
    const player = self ? me : ranked ?? (fallbackName ? {nickname:fallbackName,rating:'—'} : null);
    view.innerHTML = player ? heading(escape(player.nickname), self ? button('编辑昵称','nickname') + ' ' + button('退出登录','logout') : '', 'h1') +
      (player.level ? `<section class="card"><h2><strong class="delta">${player.rating} 分</strong> · ${escape(player.level)}</h2>
        <p>${ranked ? '第 '+ranked.rank+' 名 · '+ranked.wins+' 胜 '+(ranked.played-ranked.wins)+' 负 · 胜率 '+ranked.winRate+'%' : '首场赛果确认后上榜'}</p>
        <p>历史最高 ${ranked?.peak ?? player.rating} 分${player.nextLevel ? ' · 距'+escape(player.nextLevel)+'还差 '+player.pointsToNext+' 分' : ' · 已达最高档'}</p>${rulesLink}</section>` : '') +
      (self ? '<div class="card"><h3>'+escape(reviewLabels[me.review_status])+'</h3>'+
        (me.review_reason ? '<p>'+escape(me.review_reason)+'</p>' : '')+
        (['incomplete','rejected'].includes(me.review_status) ? button('提交注册资料','reapply') : '')+
        (me.admin ? '<a href="#reviews">处理注册申请</a>' : '')+'</div>' : '')+
      heading('历史战绩') + cards(record, m => matchCard(m, selected), '暂无已计分的战绩。') :
      empty(page === 'profile' ? '登录后查看个人主页。' : '未找到选手。');
  } else {
    view.innerHTML = `<section class="hero"><div class="court" aria-hidden="true"></div><div class="ball" aria-hidden="true"></div>
      <div class="hero-copy"><h1>睢宁乒乓球<br>积分赛</h1><p>卡派主办 · 举办场地：广盛家具城 · 单打积分赛</p>
      <a class="entry" href="#rankings">查看积分榜</a>　${rulesLink}</div></section>` +
      '<section>' + heading('官方赛事', me?.admin ? button('发布赛事','create-event','','',false) : '') + cards(events, eventCard, '暂无已发布的赛事。') + '</section>' +
      '<section>' + heading('官方对阵与赛果') + cards(matches.filter(m => m.event_id), m => matchCard(m, me?.id), '暂无官方对阵。') + '</section>';
  }
}
function openForm(title, fields, submit, label = '确认') {
  $('dialog-title').textContent = title;
  $('fields').innerHTML = fields;
  $('form-error').textContent = '';
  $('submit').textContent = label;
  runForm = submit;
  if (!dialog.open) dialog.showModal();
}
const input = (label, name, type = 'text', value = '', attrs = '') =>
  `<label>${label}<input required name="${name}" type="${type}" value="${escape(value)}" ${attrs}></label>`;
const select = (label, name, people, selected) =>
  `<label>${label}<select name="${name}" required><option value="">请选择</option>${people.map(p => `<option value="${p.id}" ${p.id === selected ? 'selected' : ''}>${escape(p.nickname)}${typeof p.id === 'number' ? ' · #'+p.id : ''}</option>`).join('')}</select></label>`;
async function applicationFields(player = {}) {
  const levels = await api('starting-levels');
  const options = levels.map(level => `<option value="${level.points}" ${player.initial_rating === level.points ? 'selected' : ''}>${level.points} · ${escape(level.label)}</option>`).join('');
  return input('真实姓名（供审核）','real_name','text',player.real_name,'maxlength="40"') +
    input('手机号（供审核）','phone','tel',player.phone,'maxlength="11" pattern="1[3-9][0-9]{9}"') +
    '<label>初始积分档<select required name="initial_rating"><option value="">请选择自己的水平</option>'+options+'</select></label>' +
    '<p class="muted">提交后可在个人主页查看审核进度，审核通过后即可报名。已有计分战绩的选手保留原积分。</p>';
}
async function auth(register = false, prefill = '') {
  openForm(register ? '注册球台账号' : '登录球台', input('邮箱','email','email',prefill,'autocomplete="email" maxlength="254"') +
    input('密码','password','password','','minlength="8" maxlength="128" autocomplete="' + (register ? 'new-password' : 'current-password') + '"') +
    (register ? input('公开昵称','nickname','text','','maxlength="30"') + await applicationFields() : '') +
    `<p>${button(register ? '已有账号，去登录' : '没有账号，去注册',register ? 'login' : 'register')}</p>`, async data => {
    await api(register ? 'register' : 'login', data);
    if (register) location.hash = 'profile';
  }, register ? '提交注册申请' : '登录');
}
const dateValue = value => new Date(value).toISOString();
const reason = '<label>原因<textarea name="reason" required maxlength="500" rows="3"></textarea></label>';
function scoreForm(operation, match) {
  const titles = { report:'录入比分', resolve:'核实并计分', correct:'更正赛果' };
  openForm(titles[operation], `<p class="muted">每局按 ${escape(match.a_name)} – ${escape(match.b_name)} 的顺序填写。比分示例 11-8, 9-11, 12-10。</p>` +
    input('逐局比分','score','text',match.games?.map(g => g.join('-')).join(', ') ?? '', 'maxlength="150"') +
    (operation === 'correct' ? reason : ''), async data => {
      const games = data.score.trim().split(/[,，]/).map(part => {
        const score = part.trim().match(/^(\d+)\s*[-–:]\s*(\d+)$/);
        return score ? score.slice(1).map(Number) : [];
      });
      await api(`matches/${match.id}/${operation}`, { games, reason:data.reason });
    });
}
async function handle(action, id) {
  const { me, matches } = state;
  if (action === 'reload') return refresh();
  if (action === 'login' || action === 'register') return auth(action === 'register', form.elements.email?.value);
  if (!me) return auth();
  const match = matches.find(m => m.id === id);
  switch (action) {
    case 'review-status':
      location.hash = 'profile'; return;
    case 'reapply':
      return openForm('提交注册资料', await applicationFields(me), data => api('reapply',data));
    case 'approve':
    case 'reject': {
      const applicant = state.reviews.find(p => p.id === id);
      if (!applicant) return refresh();
      return openForm((action === 'approve' ? '通过申请 · ' : '退回申请 · ')+applicant.real_name,
        action === 'reject' ? input('退回原因','reason','text','','maxlength="300"') : '',
        data => api(`reviews/${id}/${action}`,data));
    }
    case 'logout':
      await api('logout', {});
      location.hash = 'events';
      return refresh();
    case 'nickname':
      return openForm('编辑昵称', input('公开昵称','nickname','text',me.nickname,'maxlength="30"'), data => api('profile', data));
    case 'create-event':
      return openForm('发布赛事', input('赛事名称','title') + input('地点','venue','text','广盛家具城') + select('积分组别','division',(await api('divisions')).map(name => ({ id:name, nickname:name })), '公开组') + input('开赛时间（本地）','starts_at','datetime-local') +
        input('报名截止（本地）','deadline','datetime-local') + input('人数上限','capacity','number','16','min="2" max="2147483647"'),
        data => api('events', { ...data, starts_at:dateValue(data.starts_at), deadline:dateValue(data.deadline) }), '发布');
    case 'pair': {
      const roster = await api(`events/${id}/roster`);
      if (roster.length < 2) return notify('至少需要两位已报名选手。');
      return openForm('安排对阵', select('选手一','a',roster) + select('选手二','b',roster), data => api(`events/${id}/pair`, data));
    }
    case 'join':
    case 'leave':
      return openForm(action === 'join' ? '确认报名' : '确认退赛', '', () => api(`events/${id}/${action}`, {}));
    case 'report':
    case 'correct':
      return scoreForm(action, match);
    case 'confirm':
      return openForm('确认赛果并计分', '', () => api(`matches/${id}/confirm`, {}));
  }
}

document.addEventListener('click', async event => {
  const target = event.target.closest('button[data-action]');
  if (!target) return;
  try { await handle(target.dataset.action, Number(target.dataset.id)); }
  catch (error) { notify(error.message); }
});
$('close').addEventListener('click', () => dialog.close());
$('account').addEventListener('click', () => state.me ? location.hash = 'profile' : auth());
form.addEventListener('submit', async event => {
  event.preventDefault();
  $('submit').disabled = true;
  $('form-error').textContent = '';
  try {
    await runForm(Object.fromEntries(new FormData(form)));
    dialog.close();
    notify('操作成功');
    await refresh();
  } catch (error) {
    $('form-error').textContent = error.message;
  } finally {
    $('submit').disabled = false;
  }
});
addEventListener('hashchange', () => {
  if (state.events) render();
  void refresh();
});
addEventListener('focus', () => { if (!dialog.open) void refresh(); });
refresh();
