'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { LIST } = require('../scripts/auth.cjs');
const { listAll, exportHomework } = require('../scripts/ourschool.cjs');
const { plainText, collectAttachments } = require('../scripts/report.cjs');

const DAY = '2026-10-28';
const at = (id, day, extra = {}) => ({ id, title: `作业${id}`, subject_name: '语文', create_time: day && `${day} 10:00:00`, ...extra });

async function setup(t, pages, details = {}) {
  const out = await fs.mkdtemp(path.join(os.tmpdir(), 'ourschool-homework-test-'));
  const exitCode = process.exitCode;
  t.after(async () => { process.exitCode = exitCode; await fs.rm(out, { recursive: true, force: true }); });
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
  const calls = { pages: [], details: [], params: [] };
  const get = async (route, params) => {
    if (route === LIST) {
      calls.pages.push(params.page); calls.params.push(params);
      return { list: pages[params.page - 1], next: params.page < pages.length ? params.page + 1 : null };
    }
    calls.details.push(params.id);
    const detail = details[params.id];
    if (detail instanceof Error) throw detail;
    return { id: params.id, ...detail };
  };
  const run = options => exportHomework(get, { from: DAY, to: DAY, out, ...options }, { child: { id: '11', name: '示例孩子' }, delay: 0 });
  return { out, get, calls, run, read: name => fs.readFile(path.join(out, name), 'utf8') };
}
const ids = data => data.homework.map(item => item.id);

test('export scans every page, writes three reports and names the child', async t => {
  const { run, read, calls } = await setup(t, [[at(1, '2026-10-01')], [at(2, DAY)]], { 2: { content: '<p>读<b>课文</b></p>', answer: '学生答案' } });
  const data = await run();
  assert.deepEqual(ids(data), [2]);
  assert.deepEqual(calls.pages, [1, 2]);
  assert.equal(data.complete, true);
  const markdown = await read('homework.md');
  assert.match(markdown, /示例孩子/);
  assert.match(markdown, /> 读课文/);
  assert.ok(!markdown.includes('学生答案'));
  assert.match(await read('homework.html'), /<pre>读课文<\/pre>/);
  assert.equal(JSON.parse(await read('homework.json')).homework[0].content, '<p>读<b>课文</b></p>');
});

test('homework without a recognisable date is reported instead of dropped', async t => {
  const { run, read } = await setup(t, [[at(1, ''), at(2, DAY)]]);
  const data = await run();
  assert.deepEqual(ids(data), [2]);
  assert.deepEqual(data.undated.map(item => item.id), [1]);
  assert.equal(data.complete, false);
  assert.match(await read('homework.md'), /日期无法识别[\s\S]*作业1/);
});

test('one failed detail keeps the others and marks the result incomplete', async t => {
  const { run, read } = await setup(t, [[at(1, DAY), at(2, DAY), at(3, DAY)]], { 2: new Error('详情异常') });
  const data = await run();
  assert.deepEqual(ids(data), [1, 3]);
  assert.equal(data.errors[0].error, '详情异常');
  assert.equal(data.complete, false);
  assert.equal(process.exitCode, 2);
  assert.match(await read('homework.html'), /结果不完整/);
});

test('expired login and repeated failures stop further requests but keep results', async t => {
  const expired = Object.assign(new Error('登录已失效'), { code: 'AUTH_EXPIRED' });
  const first = await setup(t, [[at(1, DAY), at(2, DAY), at(3, DAY)]], { 2: expired });
  const data = await first.run();
  assert.deepEqual(ids(data), [1]);
  assert.deepEqual(first.calls.details, [1, 2]);
  assert.equal(data.errors.length, 2);
});

test('three consecutive failures stop further detail requests', async t => {
  const failure = new Error('超时');
  const { run, calls } = await setup(t, [[1, 2, 3, 4, 5].map(id => at(id, DAY))], { 1: failure, 2: failure, 3: failure });
  assert.equal((await run()).errors.length, 5);
  assert.deepEqual(calls.details, [1, 2, 3]);
});

test('due and both modes find earlier homework due in the range', async t => {
  const pages = [[
    at(1, DAY, { end_time: '2026-11-02 08:00:00' }), at(2, '2026-10-20', { end_time: `${DAY} 20:00:00` }),
    at(3, '2026-10-21'), at(4, '2026-10-22'), at(5, '2026-10-23', { end_time: null }), at(6, '2025-01-01')
  ]];
  const details = { 3: { end_time: `${DAY} 18:00:00` }, 4: { end_time: '2026-11-05 18:00:00' } };
  const due = await (await setup(t, pages, details)).run({ by: 'due' });
  assert.deepEqual(ids(due), [3, 2]);
  assert.deepEqual(due.withoutDueDate.map(item => item.id), [5]);
  assert.equal(due.dueNotChecked, 1);
  t.mock.restoreAll();
  assert.deepEqual(ids(await (await setup(t, pages, details)).run({ by: 'both' })).sort(), [1, 2, 3]);
});

test('fast mode stops early only while the list is newest first', async t => {
  const old = ['2026-10-20', '2026-10-19', '2026-10-18', '2026-10-17'];
  const ordered = await setup(t, [[at(1, DAY)], ...old.map((day, i) => [at(i + 2, day)])]);
  const data = await ordered.run({ fast: true });
  assert.deepEqual(ordered.calls.pages, [1, 2, 3, 4]);
  assert.equal(data.scan, 'early_stop');
  assert.equal(data.complete, false);
  t.mock.restoreAll();
  const shuffled = await setup(t, [[at(1, '2026-10-01')], [at(2, '2026-10-02')], [at(3, '2026-10-01')], [at(4, DAY)]]);
  assert.deepEqual(ids(await shuffled.run({ fast: true })), [4]);
  await assert.rejects(shuffled.run({ fast: true, by: 'due' }), /--fast/);
});

test('list --all follows every page with the same filters', async t => {
  const { get, calls } = await setup(t, [[at(1, DAY)], [at(1, DAY), at(2, DAY)]]);
  const result = await listAll(get, { type: '1', keywords: '口算' }, { delay: 0 });
  assert.equal(result.count, 2);
  assert.ok(calls.params.every(params => params.type === '1' && params.keywords === '口算'));
});

test('rich text becomes readable without eating maths', () => {
  assert.equal(plainText('<p>一&amp;二</p><p class="x">三<br/>四</p>'), '一&二\n三\n四');
  assert.equal(plainText('比较 a<b 且 c>d，3 < 5'), '比较 a<b 且 c>d，3 < 5');
  assert.equal(plainText('&lt;b&gt;'), '<b>');
});

test('attachments keep unusual links and include media inside the text', () => {
  const found = collectAttachments({
    attachments: [{ name: 'a.png', url: '//cdn.example.com/a.png', file_type: 'image' }, { name: 'b', url: 'files/b.png' }, { name: 'c', url: 'javascript:alert(1)' }],
    content: '<img src="https://cdn.example.com/a.png"><img alt="x" src="https://cdn.example.com/d.png?a=1&amp;b=2">',
    ps: [{ files: [{ url: 'https://cdn.example.com/e.mp3', name: 'e' }] }]
  });
  assert.deepEqual(found.map(a => a.url), ['https://cdn.example.com/a.png', null, null, 'https://cdn.example.com/d.png?a=1&b=2', 'https://cdn.example.com/e.mp3']);
  assert.equal(found[1].originalUrl, 'files/b.png');
});

test('downloads stay in the output folder, send no login headers and record failures', async t => {
  const attachments = [
    { name: '../../evil.png', url: 'https://cdn.example.com/a.png' }, { name: '过期.jpg', url: 'https://cdn.example.com/expired' },
    { name: '内网', url: 'http://127.0.0.1/x' }, { name: '跳转', url: 'https://cdn.example.com/redirect' }
  ];
  const { run, out, read } = await setup(t, [[at(1, DAY)]], { 1: { attachments } });
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push(String(url));
    assert.equal(options.headers, undefined);
    if (String(url).endsWith('/redirect')) return new Response(null, { status: 302, headers: { location: 'http://localhost/secret' } });
    if (String(url).endsWith('/expired')) return new Response('<html>', { headers: { 'content-type': 'text/html' } });
    return new Response('PNG', { headers: { 'content-type': 'image/png' } });
  });
  const files = (await run({ download: true })).homework[0].resolvedAttachments;
  assert.ok(files[0].localPath.startsWith('attachments/1/01-'));
  const saved = path.join(out, files[0].localPath);
  assert.ok(path.resolve(saved).startsWith(path.join(out, 'attachments', '1') + path.sep));
  assert.equal(await fs.readFile(saved, 'utf8'), 'PNG');
  assert.ok(files.slice(1).every(a => a.downloadError && !a.localPath));
  assert.equal(requests.length, 3);
  assert.match(await read("homework.md"), /3 个附件的链接无法识别或下载失败/);
});

test('CLI rejects conflicting options before any request', () => {
  const run = (...args) => spawnSync(process.execPath, [path.join(__dirname, '../scripts/ourschool.cjs'), ...args], { encoding: 'utf8' });
  assert.match(run('list', '--all', '--page', '2').stderr, /只能选择一种/);
  assert.match(run('detail', '1', '--out', '/tmp/x').stderr, /--download/);
});
