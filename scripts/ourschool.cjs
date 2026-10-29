#!/usr/bin/env node
'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const auth = require('./auth.cjs');
const { LIST, DETAIL } = auth;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const decode = b => b[0] === 0 ? b.subarray(1).toString('utf16le') : b.subarray(1).toString('latin1');

function profileCandidates(platform=process.platform, home=os.homedir(), env=process.env) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const root = platform === 'win32' ? (env.APPDATA || p.join(home,'AppData','Roaming'))
    : platform === 'darwin' ? p.join(home,'Library','Application Support')
    : (env.XDG_CONFIG_HOME || p.join(home,'.config'));
  return ['ourschool-electron','Our School','ourschool'].map(name=>p.join(root,name));
}
async function selectProfile(explicit) {
  if (explicit) return path.resolve(explicit.startsWith('~/') ? path.join(os.homedir(),explicit.slice(2)) : explicit);
  const found=[];
  for(const candidate of profileCandidates()) {
    try { await fs.access(path.join(candidate,'Local Storage','leveldb','CURRENT')); found.push(candidate); }
    catch(error) { if(!['ENOENT','ENOTDIR'].includes(error.code)) throw error; }
  }
  if(found.length===1)return found[0];
  if(found.length>1)throw new Error('发现多个客户端配置目录，请用 --profile 指定要使用的目录。');
  throw new Error('未找到 Our School 客户端登录目录。请登录客户端，或在 Chrome/Edge 登录 https://app.ourschool.cc 后用 --profile 指定该浏览器的用户配置目录。');
}
async function clientSession(profile) {
  const { ClassicLevel } = require('classic-level');
  const source = path.join(await selectProfile(profile), 'Local Storage', 'leveldb');
  const scratch = path.resolve(process.env.OURSCHOOL_WORK_DIR || path.join(process.cwd(),'work'));
  await fs.mkdir(scratch, { recursive: true });
  const copy = await fs.mkdtemp(path.join(scratch, 'ourschool-session-'));
  let db;
  try {
    for (const f of await fs.readdir(source)) {
      if (/^(CURRENT|MANIFEST-\d+|\d+\.(ldb|log|sst))$/.test(f)) {
        await fs.copyFile(path.join(source, f), path.join(copy, f));
      }
    }
    db = new ClassicLevel(copy, { keyEncoding: 'buffer', valueEncoding: 'buffer', createIfMissing:false });
    const key = Buffer.concat([
      Buffer.from('_https://app.ourschool.cc\0'), Buffer.from([1]), Buffer.from('persist:__OURSCHOOL_STORE')
    ]);
    let value = await db.get(key);
    if (!value) {
      const utf16Key=Buffer.concat([Buffer.from('_https://app.ourschool.cc\0'),Buffer.from([0]),Buffer.from('persist:__OURSCHOOL_STORE','utf16le')]);
      value=await db.get(utf16Key);
    }
    if (!value) throw new Error('该配置目录没有 Our School 登录记录；请登录 https://app.ourschool.cc 并确认选中了正确的浏览器个人资料。');
    let info;
    try { const store=JSON.parse(decode(value)); info=typeof store.appInfo==='string'?JSON.parse(store.appInfo):store.appInfo; }
    catch { throw new Error('登录记录格式已改变，需要更新读取逻辑。'); }
    if(!info || typeof info!=='object')throw new Error('登录记录缺少 appInfo。');
    if (info.env && info.env !== 'prod') throw new Error('当前客户端不是正式环境，停止读取。');
    const session = { ...info, ...info.scopes?.normal };
    if (session.role !== 'parent') throw new Error('当前不是家长账号，请切换到家长身份。');
    if (!session.token || !session.schoolId || !session.childId) throw new Error('登录状态不完整，请先在客户端选择孩子。');
    return { token: session.token, schoolId: session.schoolId, childId: session.childId };
  } finally {
    try { if (db) await db.close(); }
    finally {
      // Only delete this invocation's newly created temporary directory.
      if (path.dirname(copy) === scratch && path.basename(copy).startsWith('ourschool-session-')) {
        await fs.rm(copy, { recursive: true, force: true });
      }
    }
  }
}

async function getSession(options={}) {
  const token = process.env.OURSCHOOL_TOKEN;
  if (options.profile && options.session) throw new Error('--profile 与 --session 只能选择一种。');
  if (options.session) {
    const saved = await auth.loadSession(options);
    if (!saved) throw new Error('指定的 session 不存在，请先登录或导入 cURL。');
    return saved;
  }
  if (options.profile && token) throw new Error('同时提供 --profile 和环境变量 Token，无法确定账号；请只保留一种认证方式。');
  if (options.profile) return clientSession(options.profile);
  if (token) {
    return auth.validateSession({ role: 'parent', token, schoolId: process.env.OURSCHOOL_SCHOOL_ID, childId: process.env.OURSCHOOL_CHILD_ID });
  }
  if (process.env.OURSCHOOL_USER_DATA_DIR) return clientSession(process.env.OURSCHOOL_USER_DATA_DIR);
  const saved = await auth.loadSession(options);
  if (saved) return saved;
  if (process.env.OURSCHOOL_SESSION_FILE) throw new Error('OURSCHOOL_SESSION_FILE 指定的 session 不存在，请先登录或导入 cURL。');
  return clientSession();
}

function makeClient(session) {
  return async function get(route, params) {
    if (![LIST, DETAIL].includes(route)) throw new Error('工具仅支持已验证的两个读取接口。');
    return auth.request(route, { session, params });
  };
}

function parseArgs(args, allowed) {
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (!allowed.includes(key)) throw new Error('当前命令含有不支持的参数，请运行 --help 查看用法。');
    if (!args[i+1] || args[i+1].startsWith('--')) throw new Error(`${key} 缺少值`);
    if (Object.hasOwn(options, key.slice(2))) throw new Error(`${key} 不能重复提供`);
    options[key.slice(2)] = args[++i];
  }
  return options;
}

function dateOnly(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) throw new Error('日期格式必须为 YYYY-MM-DD');
  const d = new Date(value + 'T00:00:00Z');
  if (Number.isNaN(d.valueOf()) || d.toISOString().slice(0,10) !== value) throw new Error('日期无效');
  return value;
}
function positiveInteger(value, label) {
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value)) || Number(value) < 1) throw new Error(`${label} 必须为正整数`);
  return Number(value);
}
function shanghaiToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date());
}
const publishTime = item => item.actual_publish_time || item.will_publish_time || item.create_time || '';
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function safeLink(value) {
  try { const u = new URL(value); return ['https:','http:'].includes(u.protocol) ? u.href : null; } catch { return null; }
}
function attachmentHTML(a) {
  const url = safeLink(a.url);
  return url ? `<li><a href="${escapeHTML(url)}" target="_blank" rel="noreferrer">${escapeHTML(a.name || a.file_type || '附件')}</a></li>` : '';
}
function reportHTML(data) {
  const rows = data.homework.map(item => {
    // Preserve the exact rich text in JSON; display it as inert text in the report.
    const body = `<pre>${escapeHTML(item.content)}</pre>`;
    const ps = item.ps?.length ? `<details><summary>老师补充内容（原始字段）</summary><pre>${escapeHTML(JSON.stringify(item.ps,null,2))}</pre></details>` : '';
    return `<article><div class="meta">${escapeHTML(publishTime(item))} · ${escapeHTML(item.subject_name)} · ${escapeHTML(item.teacher_name)}</div><h2>${escapeHTML(item.title)}</h2>${body}<ul>${(item.attachments || []).map(attachmentHTML).join('')}</ul>${ps}<div class="meta">截止：${escapeHTML(item.end_time || '未指定')} · ID ${escapeHTML(item.id)}</div></article>`;
  }).join('\n');
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>作业汇总</title><style>body{font:16px/1.7 system-ui,"Microsoft YaHei",sans-serif;background:#f3f6fa;color:#243047;max-width:900px;margin:36px auto;padding:0 20px}h1{font-size:28px}h2{font-size:21px;margin:8px 0}article{background:white;border:1px solid #e1e7ef;border-radius:12px;padding:22px;margin:16px 0}.meta{font-size:13px;color:#66738a}pre{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere}a{color:#145acb}@media print{body{background:white}article{break-inside:avoid}}</style><h1>作业汇总</h1><p>${escapeHTML(data.from)} — ${escapeHTML(data.to)}，共 ${data.homework.length} 条</p>${rows || '<p>该日期范围内没有作业。</p>'}</html>`;
}

async function exportHomework(get, options) {
  const to = dateOnly(options.to || shanghaiToday());
  const from = dateOnly(options.from || new Date(Date.parse(to+'T00:00:00Z') - 6*86400000).toISOString().slice(0,10));
  if (from > to) throw new Error('开始日期不能晚于结束日期。');
  const found = new Map(), pages = new Set();
  let page = 1;
  while (page) {
    if (pages.has(page)) throw new Error('服务器返回重复页码，停止导出，避免漏项。');
    if (pages.size >= 1000) throw new Error('超过 1000 页，停止导出。');
    pages.add(page);
    const data = await get(LIST, { page, type:0 });
    if (!Array.isArray(data?.list)) throw new Error('列表结构改变，需要更新脚本。');
    for (const item of data.list) {
      const day = publishTime(item).slice(0,10);
      if (day >= from && day <= to) found.set(item.id, item);
    }
    console.error(`已读取第 ${page} 页，范围内 ${found.size} 条。`);
    // Scan all pages: do not assume the backend guarantees chronological ordering.
    if (data.next == null || data.next === false || data.next === 0 || data.next === -1 || data.next === '') break;
    page = positiveInteger(data.next, '下一页');
    await sleep(250);
  }
  const homework = [];
  for (const item of found.values()) {
    const detail = await get(DETAIL, { id:item.id, type:1 });
    if (Number(detail?.id) !== Number(item.id)) throw new Error('详情 ID 不匹配，停止导出。');
    homework.push({ ...item, ...detail });
    console.error(`已读取详情 ${homework.length}/${found.size}`);
    await sleep(250);
  }
  homework.sort((a,b)=>publishTime(b).localeCompare(publishTime(a)) || String(a.subject_name).localeCompare(String(b.subject_name)));
  const data = { exportedAt:new Date().toISOString(), timezone:'Asia/Shanghai', from, to, count:homework.length, homework };
  const dest = path.resolve(options.out || path.join(process.cwd(), 'outputs', 'ourschool', `${from}_${to}_${Date.now()}`));
  await fs.mkdir(dest, { recursive:true });
  await fs.writeFile(path.join(dest,'homework.json'),JSON.stringify(data,null,2),'utf8');
  await fs.writeFile(path.join(dest,'homework.html'),reportHTML(data),'utf8');
  console.log(`已导出 ${homework.length} 条作业：\n${path.join(dest,'homework.html')}\n${path.join(dest,'homework.json')}`);
}

async function main() {
  const [command='help', ...args] = process.argv.slice(2);
  if (['help','--help','-h'].includes(command)) {
    console.log(`ourschool 家长端作业工具（Node.js 22+）

登录与本地 session：
  node scripts/ourschool.cjs auth import-curl --file 请求文件.txt
  node scripts/ourschool.cjs auth import-curl < 请求文件.txt
  node scripts/ourschool.cjs auth send-code --phone 手机号
  node scripts/ourschool.cjs auth login --phone 手机号
    验证码在提示后输入，或通过标准输入提供，不作为命令参数。
  node scripts/ourschool.cjs auth children
  node scripts/ourschool.cjs auth select-child --child 孩子ID
  node scripts/ourschool.cjs auth status
  node scripts/ourschool.cjs auth logout

作业查询：
  node scripts/ourschool.cjs doctor
  node scripts/ourschool.cjs list --page 1 --type 0 --keywords 关键词
  node scripts/ourschool.cjs detail 作业ID
  node scripts/ourschool.cjs export --from YYYY-MM-DD --to YYYY-MM-DD --out 输出目录

auth 和查询命令均可添加 --session 文件路径。
默认 session：~/.config/ourschool/session.json（可用 OURSCHOOL_SESSION_FILE 修改）。
查询也可用 --profile 浏览器/客户端配置目录、OURSCHOOL_USER_DATA_DIR，
或 OURSCHOOL_TOKEN、OURSCHOOL_SCHOOL_ID、OURSCHOOL_CHILD_ID。
没有显式认证配置时，自动复用已保存的 session，再尝试客户端登录记录。
默认导出日期为上海时区最近七天；状态/关键词筛选仅用于 list。
不输出 Token；doctor 和 auth status 仅检查本地配置，list 才验证在线状态。
auth logout 仅删除 skill 的本地 session，不退出网页账号。`);
    return;
  }
  if (command === 'auth') {
    const action = args.shift();
    const allowed = {
      'import-curl': ['--file'], 'send-code': ['--phone'], login: ['--phone'],
      children: [], 'select-child': ['--child'], status: [], logout: []
    };
    if (!Object.hasOwn(allowed, action)) throw new Error('未知 auth 子命令，请运行 --help 查看用法。');
    const options = parseArgs(args, ['--session', ...allowed[action]]);
    console.log(JSON.stringify(await auth.runAuth(action, options), null, 2));
    return;
  }
  if (!['doctor','list','detail','export'].includes(command)) throw new Error('命令必须为 doctor、list、detail 或 export。');
  let id;
  if (command === 'detail') id=positiveInteger(args.shift(), '作业 ID');
  const allowed = { doctor: [], detail: [], list: ['--page', '--type', '--keywords'], export: ['--from', '--to', '--out'] };
  const options=parseArgs(args, ['--profile', '--session', ...allowed[command]]);
  const session=await getSession(options);
  if(command==='doctor') {
    console.log(JSON.stringify({platform:process.platform,node:process.versions.node,localSessionFound:true,selectedChild:true,remoteTokenValidity:'not_checked'},null,2));
    return;
  }
  const get=makeClient(session);
  if (command==='list') {
    const type=options.type || '0';
    if (!['0','1','2'].includes(type)) throw new Error('type 只能是 0（全部）、1（未完成）、2（需订正）。');
    const params={page:positiveInteger(options.page || 1,'页码'),type};
    if(options.keywords)params.keywords=options.keywords;
    console.log(JSON.stringify(await get(LIST,params),null,2));
  } else if(command==='detail') console.log(JSON.stringify(await get(DETAIL,{id,type:1}),null,2));
  else await exportHomework(get,options);
}
if (require.main === module) main().catch(e=>{
  const message=e.code==='MODULE_NOT_FOUND'?'缺少依赖。请在 skill 根目录执行 npm install --ignore-scripts --no-audit --no-fund。':e.message;
  console.error(`失败：${message}`);process.exitCode=1;
});
module.exports={makeClient,reportHTML,publishTime,dateOnly,profileCandidates,selectProfile,clientSession,getSession,exportHomework};
