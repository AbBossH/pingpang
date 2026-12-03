import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import pg from 'pg';

const database = process.env.TEST_DATABASE_URL;
test('PostgreSQL：报名并发、官方赛事计分、关闭约战与更正', { skip: !database, timeout: 30000 }, async t => {
  const schema = 'test_' + randomBytes(8).toString('hex');
  const pool = new pg.Pool({ connectionString: database });
  await pool.query('CREATE SCHEMA ' + schema);
  const scoped = new URL(database);
  scoped.searchParams.set('options', '-c search_path=' + schema);
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const child = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, DATABASE_URL: scoped.href, HOST:'127.0.0.1', PORT: String(port) },
    stdio:['ignore','pipe','inherit']
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    await pool.query('DROP SCHEMA ' + schema + ' CASCADE');
    await pool.end();
  });
  const [output] = await Promise.race([once(child.stdout, 'data'), once(child, 'exit')]);
  assert.match(String(output), /已启动/);
  const base = 'http://127.0.0.1:' + port;
  async function api(path, data, cookie, expected = 200) {
    const headers = cookie ? { Cookie: cookie } : {};
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(base + '/api/' + path, {
      method: data === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(data)
    });
    const result = await response.json();
    if (expected !== null) assert.equal(response.status, expected, path + ' ' + JSON.stringify(result));
    return { result, response };
  }
  const details = {real_name:'测试选手',phone:'13900000000',initial_rating:1500};
  async function register(nickname, points=1500) {
    const { response } = await api('register', { ...details, initial_rating:points, nickname, email: nickname + '@example.test', password: 'local-password' });
    const cookie = response.headers.get('set-cookie').split(';')[0];
    const { result } = await api('me', undefined, cookie);
    assert.equal(result.review_status,'pending');
    assert.equal(result.rating,points);
    return { cookie, id: result.id };
  }
  assert.match(await (await fetch(base)).text(), /乒乓球俱乐部/);
  assert.deepEqual((await api('starting-levels')).result.map(level=>level.points), [600,900,1200,1500,1800]);
  assert.ok((await api('rating-guide')).result.some(section => section.lines.some(line => line.includes('获胜加 24 分'))));
  for(const invalid of [{initial_rating:1600},{phone:'123'},{real_name:''}]) {
    await api('register',{...details,...invalid,nickname:'test',email:'invalid@example.test',password:'local-password'},undefined,400);
  }
  const admin = await register('admin');
  const a = await register('alpha',600);
  const b = await register('beta');
  const c = await register('gamma');
  await pool.query('UPDATE ' + schema + '.players SET admin=true WHERE id=$1', [admin.id]);
  await api('profile', { nickname:'阿甲' }, a.cookie);
  await api('events', {}, a.cookie, 403);
  await api('events', { title:'周末单打', venue:'一号台', capacity:2,
    deadline:new Date(Date.now()+60000), starts_at:new Date(Date.now()+120000) }, admin.cookie);
  const [event] = (await api('events')).result;
  assert.equal(event.eligible, null);
  assert.equal((await api('events', undefined, a.cookie)).result[0].eligible, true);
  const reviewPath = 'reviews/'+a.id;
  await api('events/'+event.id+'/join',{},a.cookie,403);
  await api('reviews',undefined,a.cookie,403);
  await api(reviewPath+'/approve',{},a.cookie,403);
  assert.ok((await api('reviews',undefined,admin.cookie)).result.some(p=>p.id===a.id && p.initial_rating===600 && p.phone===details.phone));
  await api(reviewPath+'/reject',{reason:'请核对档位'},admin.cookie);
  assert.equal((await api('me',undefined,a.cookie)).result.review_reason,'请核对档位');
  await api('events/'+event.id+'/join',{},a.cookie,403);
  await api('reapply',details,a.cookie);
  assert.equal((await api('me',undefined,a.cookie)).result.pointsToNext,200);
  const decisions=await Promise.all([0,1].map(()=>api(reviewPath+'/approve',{},admin.cookie,null)));
  assert.deepEqual(decisions.map(r=>r.response.status).sort(),[200,409]);
  await api('reapply',{...details,initial_rating:1800},a.cookie,409);
  for(const p of [b,c]) await api('reviews/'+p.id+'/approve',{},admin.cookie);
  const junior=await register('junior',900);
  await api('reviews/'+junior.id+'/approve',{},admin.cookie);
  assert.equal((await api('me',undefined,junior.cookie)).result.rating,900);
  await api('events/' + event.id + '/join', {}, a.cookie);
  const race = await Promise.all([b,c].map(p => api('events/' + event.id + '/join', {}, p.cookie, null)));
  assert.deepEqual(race.map(r => r.response.status).sort(), [200,409]);
  const opponent = race[0].response.ok ? b : c;
  const eliminated = opponent === b ? c : b;
  await api('events/' + event.id + '/leave', {}, opponent.cookie);
  await api('events/' + event.id + '/join', {}, opponent.cookie);
  assert.equal((await api('events', undefined, a.cookie)).result[0].enrolled, 2);
  const pair = { a:a.id, b:opponent.id };
  await api('events/' + event.id + '/pair', pair, admin.cookie, 409);
  await pool.query('UPDATE ' + schema + ".events SET deadline=now()-interval '1 minute'");
  await api('events/' + event.id + '/join', {}, eliminated.cookie, 409);
  await api('events/' + event.id + '/pair', pair, admin.cookie);
  const [official] = (await api('matches')).result;
  const act = (match, action, player, data = {}, expected = 200) =>
    api('matches/' + match.id + '/' + action, data, player.cookie, expected);
  const win = { games:[[11,8],[12,10]] };
  const loss = { games:[[8,11],[10,12]] };
  await act(official, 'report', admin, { games:[[11,10],[11,8]] }, 400);
  await act(official, 'report', admin, win);
  assert.equal((await api('rankings')).result.length, 0);
  await act(official, 'confirm', a, {}, 403);
  await act(official, 'confirm', admin);
  assert.deepEqual((await api('rankings')).result.map(p => [p.rating,p.wins]), [[1516,1],[1484,0]]);

  await api('matches', {b:opponent.id,venue:'练习馆',starts_at:new Date()}, a.cookie,404);
  await act(official,'accept',opponent,{},404);
  await api('events/'+event.id+'/pair',{a:pair.b,b:pair.a,allow_rematch:false},admin.cookie,409);
  await api('events/'+event.id+'/pair',{...pair,allow_rematch:true},admin.cookie);
  const second=(await api('matches')).result.find(m=>m.id!==official.id);
  await act(second,'report',admin,win);
  const attempts=await Promise.all([act(second,'confirm',admin,{},null),act(second,'confirm',admin,{},null)]);
  assert.deepEqual(attempts.map(r=>r.response.status).sort(),[200,409]);

  await act(official, 'correct', admin, { ...loss, reason:'双方比分录反' });
  const rankings = (await api('rankings')).result;
  assert.deepEqual(rankings.map(p => [p.id,p.rating,p.played,p.wins]), [[a.id,1501,2,1],[opponent.id,1499,2,1]]);
  assert.deepEqual(rankings.map(p => [p.peak,p.winRate,p.level]), [[1501,50,'实力球手'],[1516,50,'进阶球手']]);
  const publicGames = (await api('matches')).result;
  assert.equal(publicGames.find(m => m.id === second.id).a_delta, 17);
  const { rows } = await pool.query('SELECT old_games,new_games,reason FROM ' + schema + '.corrections');
  assert.deepEqual(rows, [{ old_games:win.games, new_games:loss.games, reason:'双方比分录反' }]);
  await api('logout', {}, a.cookie);
  assert.equal((await api('me', undefined, a.cookie)).result, null);
  const webLogin = await api('login', { email:'alpha@example.test',password:'local-password' });
  assert.deepEqual(webLogin.result, {ok:true});

  await t.test('小程序云调用在无 Cookie 的链路上可以登录、鉴权和退出', async () => {
    const storage = new Map();
    const wx = {
      getStorageSync: key => storage.get(key),
      setStorageSync: (key, value) => storage.set(key, value),
      removeStorageSync: key => storage.delete(key),
      cloud: { async callContainer({ config, path, method, header, data }) {
        assert.equal(config.env, 'test-env');
        assert.equal(header['X-WX-SERVICE'], 'pingpang-api');
        const res = await fetch(base + path, {method, headers:header, body:JSON.stringify(data)});
        return { statusCode:res.status, data:await res.json() };
      } }
    };
    const client = { exports: {} };
    const source = await readFile(new URL('../wechat/api.js', import.meta.url), 'utf8');
    runInNewContext(source, { wx, module:client, require:() => ({cloudEnv:'test-env',cloudService:'pingpang-api'}) });
    const request = client.exports;
    assert.equal(await request('me'), null);
    await request('login', {email:'alpha@example.test',password:'local-password'});
    assert.equal((await request('me')).id, a.id);
    const token = storage.get('clubSession:test-env:pingpang-api');
    await assert.rejects(request('events', {}), /管理员权限/);
    await request('logout', {});
    assert.equal(storage.size, 0);
    const stale = await fetch(base + '/api/me', {headers:{Authorization:'Bearer '+token}});
    assert.equal(await stale.json(), null);
  });
});
