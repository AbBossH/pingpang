import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';
import { winner, ratingDelta, divisions, eligible, startingLevels, ratingGuide, ratingProgress } from './rules.js';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const derive = promisify(scrypt);
const digest = value => createHash('sha256').update(value).digest('hex');
const sessionAge = 7 * 86400;
const secure = process.env.COOKIE_SECURE === 'true' ? '; Secure' : '';
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const row = async (db, sql, args = []) => (await db.query(sql, args)).rows[0];
const rows = async (db, sql, args = []) => (await db.query(sql, args)).rows;
const clean = (value, label, max = 100) => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail(400, `请输入有效的${label}`);
  return value.trim();
};
const integer = value => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 2147483647) fail(400, '请输入有效编号或人数');
  return n;
};
const date = value => {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) fail(400, '请输入有效时间');
  return new Date(value);
};
const checkGames = games => {
  if (winner(games) === null) fail(400, '请输入有效的三局两胜比分');
  return JSON.stringify(games);
};
function application(data) {
  const name = clean(data.real_name, '姓名', 40);
  const phone = clean(data.phone, '手机号', 11);
  if (!/^1[3-9][0-9]{9}$/.test(phone)) fail(400, '请输入 11 位手机号');
  const points = Number(data.initial_rating);
  if (!startingLevels.some(level => level.points === points)) fail(400, '请选择初始积分档');
  return [name, phone, points];
}

async function transaction(run) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const result = await run(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}
async function body(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, '请使用 JSON');
  let bytes = 0;
  const chunks = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 16384) fail(413, '请求过大');
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString());
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error();
    return data;
  } catch {
    fail(400, '请求格式错误');
  }
}
async function issueSession(req, res, playerId) {
  const token = randomBytes(32).toString('hex');
  await pool.query('INSERT INTO sessions VALUES ($1,$2,now() + make_interval(secs => $3))', [digest(token), playerId, sessionAge]);
  if (req.headers['x-club-client'] === 'miniprogram') return { ok: true, sessionToken: token };
  res.setHeader('Set-Cookie', `club_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${sessionAge}${secure}`);
  return { ok: true };
}
async function settle(db, match) {
  const winning = winner(match.games) === 0 ? match.a : match.b;
  const losing = winning === match.a ? match.b : match.a;
  const ratings = await rows(db, 'SELECT id,rating FROM players WHERE id IN ($1,$2)', [winning, losing]);
  const w = ratings.find(p => p.id === winning).rating;
  const l = ratings.find(p => p.id === losing).rating;
  const delta = ratingDelta(w, l);
  await db.query('INSERT INTO rating_ledger VALUES ($1,$2,$3,$4),($1,$5,$6,$7)', [match.id, winning, w, w + delta, losing, l, l - delta]);
  await db.query('UPDATE players SET rating = CASE WHEN id=$1 THEN $3::integer ELSE $4::integer END WHERE id IN ($1,$2)', [winning, losing, w + delta, l - delta]);
}

async function api(req, res, path) {
  const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1] ??
    req.headers.cookie?.match(/(?:^|;\s*)club_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  const me = token ? await row(pool, `
    SELECT p.id,p.nickname,p.rating,p.admin,p.review_status,p.review_reason,p.real_name,p.phone,p.initial_rating FROM sessions s JOIN players p ON p.id=s.player_id
    WHERE s.token_hash=$1 AND s.expires_at>now()
  `, [digest(token)]) : null;

  if (req.method === 'GET') {
    if (path === '/api/starting-levels') return startingLevels;
    if (path === '/api/rating-guide') return ratingGuide;
    if (path === '/api/reviews') {
      if (!me?.admin) fail(403, '需要管理员权限');
      return rows(pool, "SELECT id,nickname,real_name,phone,initial_rating FROM players WHERE review_status='pending' ORDER BY id");
    }
    if (path === '/api/divisions') return divisions.map(d => d.name);
    if (path === '/api/me') return me ? { ...me, ...ratingProgress(me.rating) } : null;
    if (path === '/api/events') {
      const events = await rows(pool, `
      SELECT e.*,count(r.player_id)::int AS enrolled,
        coalesce(bool_or(r.player_id=$1),false) AS joined
      FROM events e LEFT JOIN registrations r ON r.event_id=e.id
      GROUP BY e.id ORDER BY starts_at
      `, [me?.id ?? null]);
      return events.map(event => ({
        ...event,
        eligible: me ? eligible(divisions.find(group => group.name === event.division) ?? divisions[0], me.rating) : null
      }));
    }
    if (path === '/api/rankings') {
      const standings = await rows(pool, `
      SELECT p.id,p.nickname,p.rating,rank() OVER (ORDER BY p.rating DESC)::int AS rank,
        count(*)::int AS played,
        greatest(max(l.before_rating), max(l.after_rating)) AS peak,
        count(*) FILTER (WHERE (m.a=p.id AND results.a_wins=2) OR (m.b=p.id AND results.a_wins<2))::int AS wins
      FROM players p JOIN rating_ledger l ON l.player_id=p.id JOIN matches m ON m.id=l.match_id
      CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE (g->>0)::int > (g->>1)::int) AS a_wins
        FROM jsonb_array_elements(m.games) AS games(g)) results
      GROUP BY p.id ORDER BY p.rating DESC,p.id
      `);
      return standings.map(p => ({ ...p, ...ratingProgress(p.rating), winRate: Math.round(100 * p.wins / p.played) }));
    }
    if (path === '/api/matches') return rows(pool, `
      SELECT m.id,m.event_id,m.a,m.b,m.starts_at,m.venue,m.status,m.games,
        CASE WHEN $2 OR $1 IN (m.a,m.b) THEN m.reporter END AS reporter,
        CASE WHEN $2 OR $1 IN (m.a,m.b) THEN m.dispute END AS dispute,
        a.nickname AS a_name,b.nickname AS b_name,e.title AS event_title,
        la.after_rating-la.before_rating AS a_delta,lb.after_rating-lb.before_rating AS b_delta
      FROM matches m JOIN players a ON a.id=m.a JOIN players b ON b.id=m.b
      LEFT JOIN events e ON e.id=m.event_id
      LEFT JOIN rating_ledger la ON la.match_id=m.id AND la.player_id=m.a
      LEFT JOIN rating_ledger lb ON lb.match_id=m.id AND lb.player_id=m.b
      WHERE m.status='confirmed' OR m.event_id IS NOT NULL
      ORDER BY m.starts_at DESC,m.id DESC
    `, [me?.id ?? null, me?.admin ?? false]);
    const roster = path.match(/^\/api\/events\/(\d+)\/roster$/);
    if (roster && me?.admin) return rows(pool, 'SELECT p.id,p.nickname FROM registrations r JOIN players p ON p.id=r.player_id WHERE r.event_id=$1 ORDER BY p.nickname,p.id', [integer(roster[1])]);
    fail(404, '页面不存在');
  }
  if (req.method !== 'POST') fail(405, '请求方式错误');
  const data = await body(req);
  if (path === '/api/register' || path === '/api/login') {
    const email = clean(data.email, '邮箱', 254).toLowerCase();
    const password = data.password;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== 'string' || password.length < 8 || password.length > 128) {
      fail(400, '请输入有效邮箱及 8 至 128 位的密码');
    }
    const player = await row(pool, 'SELECT * FROM players WHERE email=$1', [email]);
    if (path.endsWith('/login')) {
      const [salt, hash] = player?.password_hash.split(':') ?? ['unregistered-user', '0'.repeat(128)];
      const actual = await derive(password, salt, 64);
      if (!timingSafeEqual(actual, Buffer.from(hash, 'hex')) || !player) fail(401, '邮箱或密码错误');
      return issueSession(req, res, player.id);
    } else {
      if (player) fail(409, '邮箱已注册');
      const nickname = clean(data.nickname, '昵称', 30);
      const details = application(data);
      const salt = randomBytes(16).toString('hex');
      const hash = (await derive(password, salt, 64)).toString('hex');
      const created = await row(pool, 'INSERT INTO players(email,nickname,password_hash,real_name,phone,initial_rating,rating) VALUES ($1,$2,$3,$4,$5,$6,$6) RETURNING id', [email, nickname, `${salt}:${hash}`, ...details]);
      return issueSession(req, res, created.id);
    }
  }
  if (!me) fail(401, '请先登录');
  if (path === '/api/logout') {
    await pool.query('DELETE FROM sessions WHERE token_hash=$1', [digest(token)]);
    res.setHeader('Set-Cookie', `club_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
    return { ok: true };
  }
  if (path === '/api/profile') {
    await pool.query('UPDATE players SET nickname=$1 WHERE id=$2', [clean(data.nickname, '昵称', 30), me.id]);
    return { ok: true };
  }
  const admin = () => { if (!me.admin) fail(403, '需要管理员权限'); };
  if (path === '/api/reapply') {
    const updated = await row(pool, `UPDATE players SET real_name=$2,phone=$3,initial_rating=CASE WHEN EXISTS (SELECT 1 FROM rating_ledger WHERE player_id=$1) THEN initial_rating ELSE $4 END,
      rating=CASE WHEN EXISTS (SELECT 1 FROM rating_ledger WHERE player_id=$1) THEN rating ELSE $4 END,
      review_status='pending',review_reason=NULL,reviewed_at=NULL,reviewed_by=NULL
      WHERE id=$1 AND review_status IN ('incomplete','rejected') RETURNING id`, [me.id, ...application(data)]);
    if (!updated) fail(409, '当前状态无法重新申请');
    return {ok:true};
  }
  const review = path.match(/^\/api\/reviews\/(\d+)\/(approve|reject)$/);
  if (review) {
    admin();
    if (integer(review[1]) === me.id) fail(403, '不可审核自己的申请');
    const approved = review[2] === 'approve';
    const reason = approved ? null : clean(data.reason, '退回原因', 300);
    const updated = await row(pool, `UPDATE players SET review_status=$2,review_reason=$3,reviewed_by=$4,reviewed_at=now()
      WHERE id=$1 AND review_status='pending' RETURNING id`, [integer(review[1]), approved ? 'approved' : 'rejected', reason, me.id]);
    if (!updated) fail(409, '申请已处理或不存在');
    return {ok:true};
  }
  if (path === '/api/events') {
    admin();
    const starts = date(data.starts_at);
    const deadline = date(data.deadline);
    if (deadline <= new Date() || deadline > starts) fail(400, '报名截止须在当前时间之后且不晚于开赛');
    const capacity = integer(data.capacity);
    if (capacity < 2) fail(400, '人数上限至少为 2');
    const division = data.division ?? '公开组';
    if (!divisions.some(d => d.name === division)) fail(400, '积分组别无效');
    await pool.query('INSERT INTO events(title,venue,starts_at,deadline,capacity,division) VALUES ($1,$2,$3,$4,$5,$6)',
      [clean(data.title, '赛事名称'), clean(data.venue, '地点'), starts, deadline, capacity, division]);
    return { ok: true };
  }
  const eventAction = path.match(/^\/api\/events\/(\d+)\/(join|leave|pair)$/);
  if (eventAction) {
    const [, rawId, action] = eventAction;
    if (action === 'pair') admin();
    return transaction(async db => {
      const id = integer(rawId);
      const event = await row(db, 'SELECT * FROM events WHERE id=$1 FOR UPDATE', [id]);
      if (!event) fail(404, '赛事不存在');
      const closed = event.deadline <= new Date();
      if (action === 'pair') {
        if (!closed) fail(409, '报名截止后才能安排对阵');
        const a = integer(data.a);
        const b = integer(data.b);
        const roster = await rows(db, 'SELECT player_id FROM registrations WHERE event_id=$1 AND player_id IN ($2,$3)', [id, a, b]);
        if (roster.length !== 2) fail(400, '请选择两位不同的已报名选手');
        if (data.allow_rematch === false) {
          const existing = await row(db, `SELECT id FROM matches WHERE event_id=$1 AND status <> 'void'
            AND ((a=$2 AND b=$3) OR (a=$3 AND b=$2)) LIMIT 1`, [id, a, b]);
          if (existing) fail(409, '这两位选手已有对阵，请返回刷新后确认是否再安排');
        }
        await db.query("INSERT INTO matches(event_id,a,b,starts_at,venue,status) VALUES ($1,$2,$3,$4,$5,'scheduled')", [id, a, b, event.starts_at, event.venue]);
      } else {
        if (closed) fail(409, '报名已截止');
        if (action === 'leave') {
          await db.query('DELETE FROM registrations WHERE event_id=$1 AND player_id=$2', [id, me.id]);
        } else {
          if (me.review_status !== 'approved') fail(403, '注册审核通过后才能报名');
          const state = await row(db, 'SELECT count(*)::int AS total, bool_or(player_id=$2) AS joined FROM registrations WHERE event_id=$1', [id, me.id]);
          if (state.joined) return { ok: true };
          const division = divisions.find(d => d.name === event.division);
          const player = await row(db, 'SELECT rating FROM players WHERE id=$1 FOR SHARE', [me.id]);
          if (!eligible(division, player.rating)) fail(409, '当前积分不符合本场报名组别');
          if (state.total >= event.capacity) fail(409, '赛事已满员');
          await db.query('INSERT INTO registrations VALUES ($1,$2)', [id, me.id]);
        }
      }
      return { ok: true };
    });
  }

  const matchAction = path.match(/^\/api\/matches\/(\d+)\/(report|confirm|correct)$/);
  if (!matchAction) fail(404, '页面不存在');
  const [, rawId, action] = matchAction;
  return transaction(async db => {
    if (['confirm', 'resolve', 'correct'].includes(action)) await db.query('SELECT pg_advisory_xact_lock(821615)');
    const match = await row(db, 'SELECT * FROM matches WHERE id=$1 FOR UPDATE', [integer(rawId)]);
    if (!match?.event_id) fail(404, '比赛不存在');
    const verify = (allowed, status) => {
      if (!allowed) fail(403, '没有操作这场比赛的权限');
      if (match.status !== status) fail(409, '比赛状态已变化，请刷新');
    };
    switch (action) {
      case 'report':
        verify(me.admin, 'scheduled');
        await db.query("UPDATE matches SET status='reported', games=$2,reporter=$3 WHERE id=$1", [match.id, checkGames(data.games), me.id]);
        break;
      case 'confirm': {
        verify(me.admin, 'reported');
        const games = JSON.stringify(match.games);
        const confirmed = await row(db, "UPDATE matches SET status='confirmed',confirmed_order=nextval('confirmation_order'),games=$2 WHERE id=$1 RETURNING *", [match.id, games]);
        await settle(db, confirmed);
        break;
      }
      case 'correct':
        verify(me.admin, 'confirmed');
        await db.query('INSERT INTO corrections(match_id,admin_id,old_games,new_games,reason) VALUES ($1,$2,$3,$4,$5)',
          [match.id, me.id, JSON.stringify(match.games), checkGames(data.games), clean(data.reason, '更正原因', 500)]);
        await db.query('UPDATE matches SET games=$2 WHERE id=$1', [match.id, JSON.stringify(data.games)]);
        await db.query(`UPDATE players p SET rating=x.before_rating FROM (
          SELECT DISTINCT ON (l.player_id) l.player_id,l.before_rating FROM rating_ledger l
          JOIN matches m ON m.id=l.match_id WHERE m.confirmed_order >= $1
          ORDER BY l.player_id,m.confirmed_order
        ) x WHERE p.id=x.player_id`, [match.confirmed_order]);
        await db.query('DELETE FROM rating_ledger l USING matches m WHERE l.match_id=m.id AND m.confirmed_order >= $1', [match.confirmed_order]);
        for (const next of await rows(db, 'SELECT * FROM matches WHERE confirmed_order >= $1 ORDER BY confirmed_order', [match.confirmed_order])) {
          await settle(db, next);
        }
        break;
    }
    return { ok: true };
  });
}

const assets = new Map([['/', ['index.html', 'text/html']], ['/style.css', ['style.css', 'text/css']], ['/app.js', ['app.js', 'text/javascript']]]);
await pool.query(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'));
createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (req.method === 'GET' && assets.has(path)) {
      const [file, mime] = assets.get(path);
      res.setHeader('Content-Type', `${mime}; charset=utf-8`);
      res.end(await readFile(new URL(`./public/${file}`, import.meta.url)));
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(await api(req, res, path)));
  } catch (error) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.statusCode = error.status ?? (error.code === '23505' ? 409 : 500);
    if (res.statusCode === 500) console.error(error);
    res.end(JSON.stringify({ error: error.status ? error.message : res.statusCode === 409 ? '记录已存在' : '服务器暂时无法处理请求' }));
  }
}).listen(Number(process.env.PORT || 3000), process.env.HOST || '0.0.0.0', () => {
  console.log(`乒乓球比赛网已启动，端口 ${process.env.PORT || 3000}`);
});
