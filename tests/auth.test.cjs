'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const auth = require('../scripts/auth.cjs');
const { getSession, makeClient } = require('../scripts/ourschool.cjs');

const phone = '13800000000', code = '123456';
const token = 'fixture-token-only';
const oldSession = { role: 'parent', token: 'previous-fixture-token', schoolId: '20', childId: '10' };
const child = { id: 11, name: '示例孩子', school: { id: 21, name: '示例学校' } };
const curl = `curl 'https://d.ourschool.cc${auth.LIST}?page=3&type=1' \\\n  -H 'Token: ${token}' \\\n  -H 'School-Id: 21' -H 'Child-Id: 11' -b 'unrelated-cookie=ignored' --compressed`;

async function workspace(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ourschool-auth-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return { session: path.join(directory, 'private', 'session.json') };
}

function mockAPI(t, replies) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const call = { url: new URL(url), ...options, json: options.body ? JSON.parse(options.body) : undefined };
    calls.push(call);
    const next = replies.shift();
    assert.ok(next, 'unexpected network request');
    if (next.error) throw next.error;
    assert.equal(call.url.origin, 'https://d.ourschool.cc');
    assert.equal(call.url.pathname, next.path);
    assert.equal(options.redirect, 'error');
    return new Response(JSON.stringify({ status: next.status ?? 200, msg: next.msg, data: next.data }), { status: next.http ?? 200 });
  });
  t.after(() => assert.equal(replies.length, 0, 'expected API call did not happen'));
  return calls;
}

function loginReplies(children = [child]) {
  return [
    { path: '/api/login/sms/send', data: { decision: 'allow' } },
    { path: '/api/login/sms/verify', data: { verification_token: 'one-use-fixture' } },
    { path: '/api/login/sms/login', data: { token } },
    { path: '/api/parent/children_list', data: children },
    ...(children.length === 1 ? [{ path: auth.LIST, data: { list: [] } }] : [])
  ];
}

test('browser cURL imports only required headers and supports bash quoting', () => {
  const expected = { role: 'parent', token, schoolId: '21', childId: '11' };
  assert.deepEqual(auth.parseCurl(curl), expected);
  assert.deepEqual(auth.parseCurl(curl.replace("'Token:", () => "$'Token:").replace('-H \'School-Id: 21\'', '--header="school-id: 21"')), expected);
  assert.deepEqual(auth.parseCurl(curl + " -b $'a=1\\u0021\\x21' --insecure"), expected);
  assert.equal(auth.parseCurl(curl.replace(`'Token: ${token}'`, () => "$'Token: a\\u0021b'")).token, 'a!b');
  for (const invalid of [
    curl + " -b $'\\uzz'",
    curl + '; touch /tmp/ourschool-should-never-exist',
    curl + ' $(whoami)',
    curl.replace('https://d.ourschool.cc', 'https://example.com'),
    curl.replace('https://d.ourschool.cc', 'https://d.ourschool.cc@other.example'),
    curl.replace(auth.LIST, '/api/login/sms/send'),
    curl + ' -X POST',
    curl + ' -H "Token: different"',
    curl.replace("'Child-Id: 11'", "'Child-Id: 0'"),
    curl + ' --header @/tmp/secret',
    curl + ' -o /tmp/ignored',
    curl + " -H 'unfinished"
  ]) assert.throws(() => auth.parseCurl(invalid));
});

test('import verifies the account, saves minimal private session and can be reused', async t => {
  const options = await workspace(t);
  const calls = mockAPI(t, [{ path: auth.LIST, data: { list: [] } }, { path: '/api/parent/children_list', data: [child] }]);
  const result = await auth.importCurl(curl, options);
  assert.equal(result.status, 'saved');
  assert.ok(!JSON.stringify(result).includes(token));
  assert.equal(calls[0].url.searchParams.get('page'), '1');
  assert.equal(calls[0].headers.Token, token);
  assert.ok(!Object.keys(calls[0].headers).some(key => key.toLowerCase() === 'cookie'));
  const saved = JSON.parse(await fs.readFile(options.session, 'utf8'));
  assert.deepEqual(Object.keys(saved).sort(), ['version', 'role', 'token', 'schoolId', 'childId', 'childName', 'savedAt'].sort());
  assert.deepEqual(await getSession(options), { role: 'parent', token, schoolId: '21', childId: '11', childName: '示例孩子' });
  if (process.platform !== 'win32') {
    assert.equal((await fs.stat(options.session)).mode & 0o777, 0o600);
    assert.equal((await fs.stat(path.dirname(options.session))).mode & 0o777, 0o700);
  }
  const status = spawnSync(process.execPath, ['scripts/ourschool.cjs', 'auth', 'status', '--session', options.session], { cwd: path.join(__dirname, '..'), encoding: 'utf8' });
  assert.equal(status.status, 0, status.stderr);
  assert.equal(JSON.parse(status.stdout).selectedChild, true);
  assert.ok(!status.stdout.includes(token));
});

test('a failed child name lookup does not block a valid import', async t => {
  const options = await workspace(t);
  mockAPI(t, [{ path: auth.LIST, data: { list: [] } }, { path: '/api/parent/children_list', status: 500 }]);
  assert.deepEqual((await auth.importCurl(curl, options)).child, { id: '11', name: null });
  assert.equal((await auth.loadSession(options)).childName, undefined);
});

test('invalid or expired imported credentials never replace a working saved session', async t => {
  const options = await workspace(t);
  await auth.saveSession(oldSession, options);
  mockAPI(t, [{ path: auth.LIST, status: 401 }]);
  await assert.rejects(auth.importCurl(curl, options), /登录已失效/);
  assert.deepEqual(await auth.loadSession(options), oldSession);
});

test('SMS login preserves request identity, selects sole child and never stores the code', async t => {
  const options = await workspace(t);
  const calls = mockAPI(t, loginReplies());
  assert.equal((await auth.sendCode(phone, options)).status, 'code_sent');
  const result = await auth.login(phone, code, options);
  assert.equal(result.status, 'saved');
  assert.deepEqual(calls.slice(0, 3).map(call => call.method), ['POST', 'POST', 'POST']);
  assert.equal(new Set(calls.slice(0, 3).map(call => call.headers['Session-Id'])).size, 1);
  assert.deepEqual(calls[2].json, { phone, code, verification_token: 'one-use-fixture', type: 'parent' });
  assert.equal(calls[3].headers.Token, token);
  const saved = await fs.readFile(options.session, 'utf8');
  for (const secret of [phone, code, 'one-use-fixture']) assert.ok(!saved.includes(secret));
  for (const secret of [token, phone, code, 'one-use-fixture']) assert.ok(!JSON.stringify(result).includes(secret));
  await assert.rejects(fs.access(options.session + '.pending.json'), { code: 'ENOENT' });
});

test('multiple children require explicit selection from the server account list', async t => {
  const options = await workspace(t);
  const children = [child, { id: 12, name: '另一个孩子', school: { id: 22, name: '另一学校' } }];
  mockAPI(t, [
    ...loginReplies(children),
    { path: '/api/parent/children_list', data: children },
    { path: '/api/parent/children_list', data: children },
    { path: auth.LIST, data: { list: [] } }
  ]);
  await auth.sendCode(phone, options);
  assert.equal((await auth.login(phone, code, options)).status, 'select_child');
  await assert.rejects(getSession(options), /尚未选择孩子/);
  await assert.rejects(auth.selectChild('999', options), /不在当前家长账号/);
  assert.equal((await auth.loadSession(options, false)).childId, undefined);
  const selected = await auth.selectChild('12', options);
  assert.equal(selected.child.schoolId, '22');
  assert.equal((await getSession(options)).childId, '12');
});

test('challenge and rapid resend stop without attempting verification or login', async t => {
  const options = await workspace(t);
  mockAPI(t, [{ path: '/api/login/sms/send', data: { decision: 'challenge', challenge: { frame_url: 'https://example.com/private-challenge' } } }]);
  assert.equal((await auth.sendCode(phone, options)).status, 'challenge_required');
  await assert.rejects(auth.sendCode(phone, options), /60 秒/);
  await assert.rejects(auth.login(phone, code, options), /没有对应的有效短信请求/);
  assert.equal(await auth.loadSession(options), null);
});

test('a timed-out send is not retried; a code actually received can still be verified', async t => {
  const options = await workspace(t);
  mockAPI(t, [{ error: new Error('timeout') }, ...loginReplies().slice(1)]);
  await assert.rejects(auth.sendCode(phone, options), /未自动重试/);
  await assert.rejects(auth.sendCode(phone, options), /60 秒/);
  assert.equal((await auth.login(phone, code, options)).status, 'saved');
});

test('failed verification redacts secrets and preserves the previous session', async t => {
  const options = await workspace(t);
  await auth.saveSession(oldSession, options);
  mockAPI(t, [
    { path: '/api/login/sms/send', data: { decision: 'allow' } },
    { path: '/api/login/sms/verify', status: 400, msg: `${phone} ${code} 验证失败` }
  ]);
  await auth.sendCode(phone, options);
  await assert.rejects(auth.login(phone, code, options), error => !error.message.includes(phone) && !error.message.includes(code) && error.message.includes('验证失败'));
  assert.deepEqual(await auth.loadSession(options), oldSession);
});

test('unknown child response leaves the existing account intact', async t => {
  const options = await workspace(t);
  await auth.saveSession(oldSession, options);
  const replies = loginReplies().slice(0, 4);
  replies[3].data = { list: [child] };
  mockAPI(t, replies);
  await auth.sendCode(phone, options);
  await assert.rejects(auth.login(phone, code, options), /孩子列表结构改变/);
  assert.deepEqual(await auth.loadSession(options), oldSession);
});

test('saved session selection is explicit and a missing explicit file never falls back', async t => {
  const options = await workspace(t);
  await auth.saveSession(oldSession, options);
  const names = ['OURSCHOOL_TOKEN', 'OURSCHOOL_SCHOOL_ID', 'OURSCHOOL_CHILD_ID', 'OURSCHOOL_SESSION_FILE', 'OURSCHOOL_USER_DATA_DIR'];
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  t.after(() => { for (const name of names) { if (previous[name] === undefined) delete process.env[name]; else process.env[name] = previous[name]; } });
  for (const name of names) delete process.env[name];
  process.env.OURSCHOOL_SESSION_FILE = options.session;
  assert.deepEqual(await getSession(), oldSession);
  process.env.OURSCHOOL_TOKEN = 'env-fixture-token';
  process.env.OURSCHOOL_SCHOOL_ID = '51';
  process.env.OURSCHOOL_CHILD_ID = '61';
  assert.equal((await getSession()).token, 'env-fixture-token');
  assert.deepEqual(await getSession(options), oldSession);
  await assert.rejects(getSession({ ...options, profile: '/unused' }), /只能选择一种/);
  await assert.rejects(getSession({ session: options.session + '.missing' }), /session 不存在/);
});

test('homework errors redact the token and no redirect is followed', async t => {
  mockAPI(t, [{ path: auth.LIST, status: 403, msg: `拒绝 ${token}` }]);
  await assert.rejects(makeClient({ token, schoolId: '21', childId: '11' })(auth.LIST, { page: 1 }), error => !error.message.includes(token) && error.message.includes('拒绝'));
});

test('logout removes only skill session files without any remote request', async t => {
  const options = await workspace(t);
  await auth.saveSession(oldSession, options);
  const sibling = path.join(path.dirname(options.session), 'keep.txt');
  await fs.writeFile(sibling, 'keep');
  t.mock.method(globalThis, 'fetch', () => { throw new Error('logout must not call a server'); });
  assert.equal((await auth.runAuth('logout', options)).status, 'local_session_removed');
  assert.equal(await auth.loadSession(options), null);
  assert.equal(await fs.readFile(sibling, 'utf8'), 'keep');
});

test('CLI rejects shell commands on stdin without executing them or echoing secrets', async t => {
  const options = await workspace(t);
  const marker = path.join(path.dirname(options.session), 'should-not-exist');
  const result = spawnSync(process.execPath, ['scripts/ourschool.cjs', 'auth', 'import-curl', '--session', options.session], {
    cwd: path.join(__dirname, '..'), input: curl + `; touch '${marker}'`, encoding: 'utf8'
  });
  assert.equal(result.status, 1);
  assert.ok(!result.stdout.includes(token) && !result.stderr.includes(token));
  await assert.rejects(fs.access(marker), { code: 'ENOENT' });
});
