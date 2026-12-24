'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');

const BASE = 'https://d.ourschool.cc';
const LIST = '/go/parent/api/homework/list_homework';
const DETAIL = '/go/parent/api/homework/get_homework';
const SEND = '/api/login/sms/send';
const VERIFY = '/api/login/sms/verify';
const LOGIN = '/api/login/sms/login';
const CHILDREN = '/api/parent/children_list';
const LIMIT = 1024 * 1024;

function sessionPath(options = {}) {
  const value = options.session || process.env.OURSCHOOL_SESSION_FILE || path.join(os.homedir(), '.config', 'ourschool', 'session.json');
  return path.resolve(value.startsWith('~/') ? path.join(os.homedir(), value.slice(2)) : value);
}

function identifier(value, label) {
  if (!/^[1-9]\d*$/.test(String(value)) || !Number.isSafeInteger(Number(value))) throw new Error(`${label} 必须为正整数。`);
  return String(value);
}

function validateSession(value, requireChild = true) {
  if (!value || value.role !== 'parent' || typeof value.token !== 'string' || !/^[\x21-\x7e]{1,8192}$/.test(value.token)) {
    throw new Error('session 缺少有效的家长登录信息，请重新登录或导入 cURL。');
  }
  const selected = value.childId != null || value.schoolId != null;
  const childName = selected && typeof value.childName === 'string' ? value.childName.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 100) : '';
  if (requireChild && !selected) throw new Error('已登录但尚未选择孩子。请运行 auth children 和 auth select-child --child ID。');
  return {
    role: 'parent', token: value.token,
    ...(selected ? { schoolId: identifier(value.schoolId, '学校 ID'), childId: identifier(value.childId, '孩子 ID') } : {}),
    ...(childName ? { childName } : {})
  };
}

async function readPrivate(file) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > LIMIT) throw new Error('登录配置必须是本地普通文件，且不超过 1 MB。');
    if (process.platform !== 'win32') await fs.chmod(file, 0o600);
    try { return JSON.parse(await fs.readFile(file, 'utf8')); }
    catch { throw new Error('本地登录配置格式损坏，请重新登录或导入。'); }
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function writePrivate(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('登录配置目标必须是普通文件。');
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await fs.rename(temporary, file);
  } finally { await fs.rm(temporary, { force: true }); }
}

async function loadSession(options = {}, requireChild = true) {
  const value = await readPrivate(sessionPath(options));
  return value === null ? null : validateSession(value, requireChild);
}

async function saveSession(session, options = {}) {
  const clean = validateSession(session, false);
  await writePrivate(sessionPath(options), { version: 1, ...clean, savedAt: new Date().toISOString() });
}

function safeMessage(message, secrets) {
  let result = String(message || '未知错误');
  for (const secret of secrets.filter(Boolean)) result = result.split(String(secret)).join('[已隐藏]');
  return result.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 200);
}

function expired() {
  return Object.assign(new Error('登录已失效，请重新登录或导入新的 cURL。'), { code: 'AUTH_EXPIRED' });
}

async function request(route, { session, payload, params, requestId = randomUUID() } = {}) {
  const reading = [LIST, DETAIL].includes(route);
  if (!reading && ![SEND, VERIFY, LOGIN, CHILDREN].includes(route)) throw new Error('不支持此接口。');
  const headers = {
    Accept: 'application/json', App: reading ? 'task' : 'login',
    From: reading ? 'pc' : 'web', 'App-Code': reading ? '111' : (session ? '101' : '999'),
    'Session-Id': requestId, Origin: 'https://app.ourschool.cc', Referer: 'https://app.ourschool.cc/'
  };
  if (session) {
    headers.Token = session.token;
    if (session.schoolId) headers['School-Id'] = String(session.schoolId);
    if (session.childId) headers['Child-Id'] = String(session.childId);
  }
  if (!reading) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(BASE + route + (params ? '?' + new URLSearchParams(params) : ''), {
      method: reading ? 'GET' : 'POST', headers,
      ...(!reading ? { body: JSON.stringify(payload || {}) } : {}),
      redirect: 'error', signal: AbortSignal.timeout(25000)
    });
  } catch { throw new Error('请求失败或超时，未自动重试；发送短信时请先确认是否已收到验证码。'); }
  if (response.status === 401) throw expired();
  if (!response.ok) throw new Error(`接口 HTTP ${response.status}，已停止。`);
  let body;
  try { body = await response.json(); }
  catch { throw new Error('接口没有返回有效 JSON。'); }
  if (body?.status === 401) throw expired();
  if (body?.status !== 200) {
    const message = safeMessage(body?.msg, [session?.token, payload?.phone, payload?.code, payload?.verification_token]);
    throw new Error(`接口返回失败：${message}`);
  }
  return body.data;
}

// Parse a single Copy as cURL (bash) command as data. Never invoke a shell.
function curlWords(input) {
  if (typeof input !== 'string' || Buffer.byteLength(input) > LIMIT) throw new Error('cURL 内容不能超过 1 MB。');
  const words = [];
  let word = '', quote = null, started = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quote === "'") {
      if (char === "'") quote = null;
      else word += char;
      continue;
    }
    if (quote === 'ansi') {
      if (char === "'") quote = null;
      else if (char === '\\') {
        const next = input[++i];
        if (next == null) throw new Error('cURL 引号或转义不完整。');
        // Chrome emits \u0021 for "!" and control characters; Firefox may emit \xHH.
        if (next === 'u' || next === 'x') {
          const hex = (next === 'u' ? /^[\da-f]{1,4}/i : /^[\da-f]{1,2}/i).exec(input.slice(i + 1, i + 5))?.[0];
          if (!hex) throw new Error('cURL 转义不完整。');
          word += String.fromCharCode(parseInt(hex, 16)); i += hex.length;
          continue;
        }
        const escapes = { n: '\n', r: '\r', t: '\t', '\\': '\\', "'": "'", '"': '"' };
        if (!(next in escapes)) throw new Error('不支持此 cURL 转义，请使用 Copy as cURL (bash)。');
        word += escapes[next];
      } else word += char;
      continue;
    }
    if (char === '\\') {
      const next = input[++i];
      if (next == null) throw new Error('cURL 转义不完整。');
      if (next === '\n') continue;
      if (next === '\r' && input[i + 1] === '\n') { i++; continue; }
      word += next; started = true; continue;
    }
    if (quote === '"') {
      if (char === '"') quote = null;
      else if (char === '`' || char === '$') throw new Error('不支持 shell 展开；请粘贴浏览器复制的字面量 cURL。');
      else word += char;
      continue;
    }
    if (char === '$' && input[i + 1] === "'") { quote = 'ansi'; started = true; i++; continue; }
    if (char === '"' || char === "'") { quote = char; started = true; continue; }
    if (/\s/.test(char)) {
      if (started) { words.push(word); word = ''; started = false; }
      continue;
    }
    if (/[;&|<>`$()]/.test(char)) throw new Error('只接受单条 cURL，不支持 shell 操作符或变量。');
    word += char; started = true;
  }
  if (quote) throw new Error('cURL 引号不完整。');
  if (started) words.push(word);
  return words;
}

function parseCurl(input) {
  const words = curlWords(input);
  if (!['curl', 'curl.exe'].includes(words.shift())) throw new Error('请提供浏览器 Copy as cURL (bash) 的完整命令。');
  const headers = new Map();
  let url, method = 'GET';
  const take = index => {
    if (index >= words.length) throw new Error('cURL 参数缺少值。');
    return words[index];
  };
  const header = value => {
    const colon = value.indexOf(':');
    if (colon < 1) throw new Error('cURL 请求头格式无效。');
    const name = value.slice(0, colon).trim().toLowerCase(), content = value.slice(colon + 1).trim();
    if (!['token', 'school-id', 'child-id'].includes(name)) return;
    if (headers.has(name) && headers.get(name) !== content) throw new Error('cURL 含有冲突的账号请求头。');
    headers.set(name, content);
  };
  for (let i = 0; i < words.length; i++) {
    const value = words[i];
    if (value === '-H' || value === '--header') header(take(++i));
    else if (value.startsWith('--header=')) header(value.slice(9));
    else if (value.startsWith('-H') && value.length > 2) header(value.slice(2));
    else if (value === '-X' || value === '--request') method = take(++i).toUpperCase();
    else if (['-b', '--cookie', '-A', '--user-agent', '-e', '--referer'].includes(value)) take(++i);
    // --insecure is accepted but not honoured: our own request always verifies TLS.
    else if (['--insecure', '-k', '-s', '-S', '-L', '--compressed', '--globoff', '--http1.1', '--http2', '--silent', '--show-error', '--location'].includes(value)) continue;
    else if (value === '--url') { if (url) throw new Error('只能导入一个请求。'); url = take(++i); }
    else if (/^https?:\/\//.test(value)) { if (url) throw new Error('只能导入一个请求。'); url = value; }
    else throw new Error('不支持此 cURL 参数，请复制作业列表 GET 请求的 cURL (bash)。');
  }
  let target;
  try { target = new URL(url); } catch { throw new Error('cURL 缺少有效的请求地址。'); }
  if (target.origin !== BASE || target.username || target.password || ![LIST, DETAIL].includes(target.pathname) || method !== 'GET') {
    throw new Error('请复制 d.ourschool.cc 的家长作业列表或详情 GET 请求。');
  }
  return validateSession({ role: 'parent', token: headers.get('token'), schoolId: headers.get('school-id'), childId: headers.get('child-id') });
}

async function checkHomework(session) {
  const data = await request(LIST, { session, params: { page: 1, type: 0 } });
  if (!Array.isArray(data?.list)) throw new Error('作业列表结构异常，未保存 session。');
}

async function importCurl(input, options = {}) {
  const session = parseCurl(input);
  await checkHomework(session);
  // The name is only a label: a failed lookup must not block a working import.
  try {
    const child = (await childrenFor({ token: session.token })).find(item => item.id === session.childId);
    if (child?.name) session.childName = child.name;
  } catch { /* keep the ID only */ }
  await saveSession(session, options);
  await fs.rm(sessionPath(options) + '.pending.json', { force: true });
  return { status: 'saved', selectedChild: true, child: { id: session.childId, name: session.childName || null }, sessionFile: sessionPath(options) };
}

function phoneNumber(value) {
  const phone = String(value || '').replace(/^(?:\+86|0086)/, '');
  if (!/^1\d{10}$/.test(phone)) throw new Error('请提供有效的中国大陆手机号。');
  return phone;
}

async function sendCode(phone, options = {}) {
  phone = phoneNumber(phone);
  const pendingFile = sessionPath(options) + '.pending.json';
  const pending = await readPrivate(pendingFile);
  if (pending && Date.now() - pending.createdAt < 60000) throw new Error('刚刚已请求短信，请等待至少 60 秒，勿重复发送。');
  const state = { phone, requestId: randomUUID(), createdAt: Date.now(), status: 'requesting' };
  // Persist before requesting so a timeout cannot cause an immediate duplicate SMS.
  await writePrivate(pendingFile, state);
  const data = await request(SEND, { payload: { phone }, requestId: state.requestId });
  if (data?.decision === 'challenge') {
    await writePrivate(pendingFile, { ...state, status: 'challenge' });
    return { status: 'challenge_required', message: '请在浏览器完成安全验证及登录，然后导入作业请求 cURL。', loginUrl: 'https://app.ourschool.cc/#/login' };
  }
  if (data?.decision !== 'allow') throw new Error('短信响应未明确允许发送，请检查网页；未自动重试。');
  await writePrivate(pendingFile, { ...state, status: 'sent' });
  return { status: 'code_sent', next: 'auth login --phone 手机号；验证码通过标准输入提供。' };
}

async function childrenFor(session) {
  const data = await request(CHILDREN, { session });
  if (!Array.isArray(data)) throw new Error('孩子列表结构改变，已停止。');
  const seen = new Set();
  return data.map(child => {
    const id = identifier(child?.id, '孩子 ID');
    if (seen.has(id)) throw new Error('孩子列表 ID 重复，已停止。');
    seen.add(id);
    return { id, name: String(child.name || ''), schoolId: identifier(child.school?.id, '学校 ID'), schoolName: String(child.school?.name || '') };
  });
}

async function login(phone, code, options = {}) {
  phone = phoneNumber(phone);
  if (!/^\d{6}$/.test(code)) throw new Error('短信验证码必须为六位数字。');
  const pendingFile = sessionPath(options) + '.pending.json';
  const pending = await readPrivate(pendingFile);
  if (!pending || pending.phone !== phone || !['sent', 'requesting'].includes(pending.status) || Date.now() - pending.createdAt > 10 * 60000) {
    throw new Error('没有对应的有效短信请求，请先运行 auth send-code；本地等待窗口为 10 分钟。');
  }
  const verified = await request(VERIFY, { payload: { phone, code }, requestId: pending.requestId });
  if (typeof verified?.verification_token !== 'string' || !verified.verification_token) throw new Error('验证码校验响应缺少 verification_token。');
  await fs.rm(pendingFile, { force: true });
  const result = await request(LOGIN, { payload: { phone, code, verification_token: verified.verification_token, type: 'parent' }, requestId: pending.requestId });
  const session = validateSession({ role: 'parent', token: result?.token }, false);
  const children = await childrenFor(session);
  if (children.length === 1) {
    session.childId = children[0].id; session.schoolId = children[0].schoolId; session.childName = children[0].name;
    await checkHomework(session);
  }
  await saveSession(session, options);
  return { status: children.length === 1 ? 'saved' : (children.length ? 'select_child' : 'no_children'), selectedChild: children.length === 1, children, sessionFile: sessionPath(options) };
}

async function requireSaved(options) {
  const session = await loadSession(options, false);
  if (!session) throw new Error('尚未保存 session，请先导入 cURL 或短信登录。');
  return session;
}

async function selectChild(id, options = {}) {
  id = identifier(id, '孩子 ID');
  const session = await requireSaved(options);
  const children = await childrenFor(session);
  const child = children.find(item => item.id === id);
  if (!child) throw new Error('该孩子不在当前家长账号的列表中，未修改 session。');
  const selected = { ...session, childId: child.id, schoolId: child.schoolId, childName: child.name };
  await checkHomework(selected);
  await saveSession(selected, options);
  return { status: 'saved', selectedChild: true, child, sessionFile: sessionPath(options) };
}

async function readInput(prompt) {
  if (process.stdin.isTTY) {
    const input = process.stdin, wasRaw = input.isRaw;
    return new Promise((resolve, reject) => {
      let code = '';
      const finish = (error) => {
        input.removeListener('data', onData);
        input.removeListener('end', onEnd);
        input.removeListener('error', onError);
        input.setRawMode(wasRaw); input.pause();
        process.stderr.write('\n');
        if (error) reject(error); else resolve(code);
      };
      const onEnd = () => finish(new Error('验证码输入已取消。'));
      const onError = () => finish(new Error('读取验证码失败。'));
      const onData = data => {
        for (const char of data.toString('utf8')) {
          if (char === '\x03' || char === '\x04') return onEnd();
          if (char === '\r' || char === '\n') return finish();
          if (char === '\x7f' || char === '\b') code = code.slice(0, -1);
          else if (/\d/.test(char) && code.length < 32) code += char;
        }
      };
      input.setRawMode(true);
      input.on('data', onData); input.once('end', onEnd); input.once('error', onError);
      process.stderr.write(prompt);
      input.resume();
    });
  }
  const chunks = []; let length = 0;
  for await (const chunk of process.stdin) {
    length += Buffer.byteLength(chunk);
    if (length > LIMIT) throw new Error('输入不能超过 1 MB。');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function runAuth(action, options) {
  if (action === 'import-curl') {
    let input;
    if (options.file && options.file !== '-') {
      const stat = await fs.stat(options.file);
      if (!stat.isFile() || stat.size > LIMIT) throw new Error('cURL 文件必须是小于 1 MB 的普通文件。');
      input = await fs.readFile(options.file, 'utf8');
    } else {
      if (process.stdin.isTTY) throw new Error('请使用 --file 路径，或通过标准输入传入完整 cURL 文本。');
      input = await readInput('');
    }
    return importCurl(input, options);
  }
  if (action === 'send-code') return sendCode(options.phone, options);
  if (action === 'login') {
    phoneNumber(options.phone);
    return login(options.phone, await readInput('短信验证码：'), options);
  }
  if (action === 'children') return { children: await childrenFor(await requireSaved(options)) };
  if (action === 'select-child') return selectChild(options.child, options);
  if (action === 'status') {
    const session = await loadSession(options, false);
    return { localSessionFound: !!session, selectedChild: !!session?.childId, child: session?.childId ? { id: session.childId, name: session.childName || null } : null, remoteTokenValidity: 'not_checked', sessionFile: sessionPath(options) };
  }
  if (action === 'logout') {
    await fs.rm(sessionPath(options), { force: true });
    await fs.rm(sessionPath(options) + '.pending.json', { force: true });
    return { status: 'local_session_removed' };
  }
  throw new Error('auth 支持 import-curl、send-code、login、children、select-child、status、logout。');
}

module.exports = { LIST, DETAIL, sessionPath, validateSession, loadSession, saveSession, request, parseCurl, importCurl, sendCode, login, selectChild, runAuth };
