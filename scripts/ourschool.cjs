#!/usr/bin/env node
'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const auth = require('./auth.cjs');
const report = require('./report.cjs');
const { LIST, DETAIL } = auth;
const { dayOf, publishTime, reportHTML } = report;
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
  throw new Error('未找到 Our School 客户端登录目录。尚未登录时请先用 auth import-curl 或短信登录；也可登录客户端，或用 --profile 指定已登录浏览器的用户配置目录。');
}
async function clientSession(profile) {
  const source = path.join(await selectProfile(profile), 'Local Storage', 'leveldb');
  const { ClassicLevel } = require('classic-level');
  // The copy contains the login token, so keep it out of the user's project.
  const scratch = path.resolve(process.env.OURSCHOOL_WORK_DIR || os.tmpdir());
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

function parseArgs(args, allowed, flags=[]) {
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (flags.includes(key)) {
      if (Object.hasOwn(options, key.slice(2))) throw new Error(`${key} 不能重复提供`);
      options[key.slice(2)] = true; continue;
    }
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
const shiftDay = (day, days) => new Date(Date.parse(day+'T00:00:00Z') + days*86400000).toISOString().slice(0,10);
const childOf = session => session?.childId ? { id:String(session.childId), name:session.childName || null } : null;
const brief = item => ({ id:item.id, title:item.title, subject_name:item.subject_name, publish_time:publishTime(item) || null, end_time:item.end_time ?? null });

async function* listPages(get, params={}, delay=250) {
  const pages = new Set();
  let page = 1;
  while (page) {
    if (pages.has(page)) throw new Error('服务器返回重复页码，停止读取，避免漏项。');
    if (pages.size >= 1000) throw new Error('超过 1000 页，停止读取。');
    pages.add(page);
    const data = await get(LIST, { type:0, ...params, page });
    if (!Array.isArray(data?.list) || data.list.some(item => item?.id == null)) throw new Error('列表结构改变，需要更新脚本。');
    yield { page, items:data.list };
    if (data.next == null || data.next === false || data.next === 0 || data.next === -1 || data.next === '') return;
    page = positiveInteger(data.next, '下一页');
    await sleep(delay);
  }
}
async function listAll(get, params, { child=null, delay }={}) {
  const found = new Map();
  let pages = 0;
  for await (const { page, items } of listPages(get, params, delay)) {
    pages++;
    for (const item of items) found.set(item.id, item);
    console.error(`已读取第 ${page} 页，共 ${found.size} 条。`);
  }
  return { child, complete:true, pages, count:found.size, next:null, list:[...found.values()] };
}

const DUE_LOOKBACK = 60;
async function exportHomework(get, options, { child=null, delay=250 }={}) {
  const to = dateOnly(options.to || shanghaiToday());
  const from = dateOnly(options.from || shiftDay(to, -6));
  if (from > to) throw new Error('开始日期不能晚于结束日期。');
  const by = options.by || 'publish';
  if (!['publish','due','both'].includes(by)) throw new Error('--by 只能是 publish（发布日期）、due（截止日期）或 both（任一符合）。');
  if (options.fast && by !== 'publish') throw new Error('--fast 只能用于按发布日期查询；较早发布的作业也可能在范围内截止。');
  const inRange = day => day >= from && day <= to;
  const wantPublish = by !== 'due', wantDue = by !== 'publish';
  const lookback = shiftDay(from, -DUE_LOOKBACK);
  const found = new Map(), undated = new Map(), withoutDue = new Map(), unchecked = new Set();
  let scan = 'full', newestFirst = true, previous = null, olderPages = 0;
  for await (const { page, items } of listPages(get, {}, delay)) {
    for (const item of items) {
      const published = dayOf(publishTime(item)), due = dayOf(item.end_time);
      if (!published || (previous && published > previous)) newestFirst = false;
      previous = published || previous;
      const recent = !published || (published >= lookback && published <= to);
      if ((wantPublish && inRange(published)) || (wantDue && inRange(due))) { found.set(item.id, item); continue; }
      if (wantPublish && !published) undated.set(item.id, item);
      if (!wantDue || due) continue;
      // Some list responses may omit end_time; only the detail can then decide.
      if (!Object.hasOwn(item, 'end_time')) {
        if (recent) found.set(item.id, item); else unchecked.add(item.id);
      } else if (item.end_time && !/^0000/.test(item.end_time)) undated.set(item.id, item);
      else if (recent && by === 'due') withoutDue.set(item.id, item);
    }
    console.error(`已读取第 ${page} 页，待读取详情 ${found.size} 条。`);
    olderPages = items.length && items.every(item => { const day = dayOf(publishTime(item)); return day && day < from; }) ? olderPages + 1 : 0;
    // Opt-in only: the backend does not document its ordering, so any disorder forces a full scan.
    if (options.fast && newestFirst && olderPages >= 3) { scan = 'early_stop'; break; }
  }
  const dest = path.resolve(options.out || path.join(process.cwd(), 'outputs', 'ourschool', `${from}_${to}_${Date.now()}`));
  const homework = [], errors = [];
  let done = 0, failures = 0, stopped = null;
  for (const item of found.values()) {
    done++;
    if (stopped) { errors.push({ ...brief(item), error:stopped }); continue; }
    try {
      const detail = await get(DETAIL, { id:item.id, type:1 });
      if (detail?.id == null || Number(detail.id) !== Number(item.id)) throw new Error('详情 ID 不匹配。');
      failures = 0;
      const merged = { ...item, ...Object.fromEntries(Object.entries(detail).filter(([, value]) => value != null)) };
      const due = dayOf(merged.end_time);
      if ((wantPublish && inRange(dayOf(publishTime(merged)))) || (wantDue && inRange(due))) {
        undated.delete(item.id);
        merged.resolvedAttachments = report.collectAttachments(merged);
        if (options.download) await report.downloadAttachments(merged.resolvedAttachments, dest, item.id);
        homework.push(merged);
      } else if (!due && by === 'due') withoutDue.set(item.id, merged);
    } catch (error) {
      errors.push({ ...brief(item), error:error.message });
      if (error.code === 'AUTH_EXPIRED') stopped = '登录已失效，未读取。';
      else if (++failures >= 3) stopped = '连续 3 条读取失败，已停止，未读取。';
    }
    console.error(`已处理详情 ${done}/${found.size}`);
    if (!stopped) await sleep(delay);
  }
  const bySubject = (a,b) => String(a.subject_name).localeCompare(String(b.subject_name));
  homework.sort(by === 'due'
    ? (a,b) => String(a.end_time).localeCompare(String(b.end_time)) || bySubject(a,b)
    : (a,b) => dayOf(publishTime(b)).localeCompare(dayOf(publishTime(a))) || bySubject(a,b) || publishTime(b).localeCompare(publishTime(a)));
  const data = {
    exportedAt:new Date().toISOString(), timezone:'Asia/Shanghai', child, by, from, to, count:homework.length,
    complete:!errors.length && !undated.size && !unchecked.size && scan === 'full', scan, errors,
    undated:[...undated.values()].map(brief), withoutDueDate:[...withoutDue.values()].map(brief), dueNotChecked:unchecked.size, homework
  };
  await fs.mkdir(dest, { recursive:true });
  await fs.writeFile(path.join(dest,'homework.json'),JSON.stringify(data,null,2),'utf8');
  await fs.writeFile(path.join(dest,'homework.md'),report.reportMarkdown(data),'utf8');
  await fs.writeFile(path.join(dest,'homework.html'),reportHTML(data),'utf8');
  const files = homework.flatMap(item => item.resolvedAttachments);
  console.log([`已导出 ${homework.length} 条作业，孩子：${report.childLabel(child)}`,
    ...(options.download ? [`附件：已下载 ${files.filter(a => a.localPath).length}/${files.length}`] : []),
    ...report.notices(data).map(text => `注意：${text}`),
    ...['homework.md','homework.html','homework.json'].map(name => path.join(dest, name))].join('\n'));
  if (errors.length) process.exitCode = 2;
  return data;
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
  node scripts/ourschool.cjs list --all --type 1
  node scripts/ourschool.cjs detail 作业ID [--download --out 输出目录]
  node scripts/ourschool.cjs export --from YYYY-MM-DD --to YYYY-MM-DD --out 输出目录
    --by publish|due|both  按发布日期（默认）、截止日期，或任一符合
    --download             下载附件到输出目录的 attachments/
    --fast                 仅限按发布日期；连续 3 页早于范围即停止，不扫描全部历史
    部分详情读取失败时仍保存成功结果，退出码为 2。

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
  const allowed = { doctor: [], detail: ['--out'], list: ['--page', '--type', '--keywords'], export: ['--from', '--to', '--out', '--by'] };
  const flags = { doctor: [], detail: ['--download'], list: ['--all'], export: ['--download', '--fast'] };
  const options=parseArgs(args, ['--profile', '--session', ...allowed[command]], flags[command]);
  if (options.all && options.page) throw new Error('--all 与 --page 只能选择一种。');
  if (command === 'detail' && options.out && !options.download) throw new Error('detail 的 --out 需与 --download 一起使用。');
  const session=await getSession(options);
  if(command==='doctor') {
    console.log(JSON.stringify({platform:process.platform,node:process.versions.node,localSessionFound:true,selectedChild:true,child:childOf(session),remoteTokenValidity:'not_checked'},null,2));
    return;
  }
  const get=makeClient(session);
  if (command==='list') {
    const type=options.type || '0';
    if (!['0','1','2'].includes(type)) throw new Error('type 只能是 0（全部）、1（未完成）、2（需订正）。');
    const params={page:positiveInteger(options.page || 1,'页码'),type};
    if(options.keywords)params.keywords=options.keywords;
    if(options.all) delete params.page;
    console.log(JSON.stringify(options.all ? await listAll(get,params,{child:childOf(session)}) : await get(LIST,params),null,2));
  } else if(command==='detail') {
    const detail=await get(DETAIL,{id,type:1});
    if(Number(detail?.id)!==id) throw new Error('详情 ID 不匹配。');
    const resolvedAttachments=report.collectAttachments(detail);
    let outputDirectory;
    if(options.download) {
      outputDirectory=path.resolve(options.out || path.join(process.cwd(),'outputs','ourschool',`detail_${id}`));
      await report.downloadAttachments(resolvedAttachments,outputDirectory,id);
    }
    console.log(JSON.stringify({...detail,resolvedAttachments,...(outputDirectory?{outputDirectory}:{})},null,2));
  } else await exportHomework(get,options,{child:childOf(session)});
}
if (require.main === module) main().catch(e=>{
  const message=e.code==='MODULE_NOT_FOUND'?'缺少依赖。请在 skill 根目录执行 pnpm install --frozen-lockfile --ignore-scripts；或改用无需依赖的 cURL/短信登录。':e.message;
  console.error(`失败：${message}`);process.exitCode=1;
});
module.exports={makeClient,reportHTML,publishTime,dateOnly,profileCandidates,selectProfile,clientSession,getSession,listAll,exportHomework};
