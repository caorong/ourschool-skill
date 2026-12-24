'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');

const MAX_FILE = 30 * 1024 * 1024;
const MEDIA = { img: 'image', audio: 'audio', video: 'video', source: 'media' };
const TYPE_NAMES = { image: '图片', audio: '音频', video: '视频', media: '音视频', file: '文件' };
const EXTENSIONS = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp', 'image/heic': '.heic',
  'application/pdf': '.pdf', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'video/mp4': '.mp4'
};

// Attribute syntax is matched strictly so text such as "a<b 且 c>d" is not mistaken for a tag.
const ATTRIBUTES = `(?:\\s+[\\w:@.-]+(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'=<>\`]+))?)*\\s*/?`;
const tagPattern = names => new RegExp(`<(/?)(${names})(${ATTRIBUTES})>`, 'gi');
const BLOCK = 'p|div|li|ul|ol|tr|table|tbody|thead|h[1-6]|blockquote|section|article|pre|br|hr';
const INLINE = 'a|abbr|audio|b|big|center|code|del|em|font|i|img|ins|label|mark|s|small|source|span|strike|strong|sub|sup|td|th|u|video';

function decodeEntities(text) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', times: '×', divide: '÷', middot: '·', hellip: '…', mdash: '—', ndash: '–', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’' };
  return text.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (whole, entity) => {
    if (entity[0] !== '#') return named[entity.toLowerCase()] ?? whole;
    const code = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}
function plainText(value) {
  const text = String(value ?? '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(tagPattern('td|th'), (_, closing) => closing ? ' ' : '')
    .replace(tagPattern(BLOCK), (_, closing, name) => closing || /^[bh]r$/i.test(name) ? '\n' : '')
    .replace(tagPattern(INLINE), '');
  return decodeEntities(text).replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function resolveURL(value) {
  const text = String(value ?? '').trim();
  try {
    const url = new URL(text.startsWith('//') ? 'https:' + text : text);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}
function list(value) {
  if (typeof value === 'string' && value.trim()) {
    try { value = JSON.parse(value); } catch { return [{ url: value }]; }
  }
  if (Array.isArray(value)) return value;
  return value && typeof value === 'object' ? [value] : [];
}

// Attachments, media embedded in the rich text, and any {url} objects in the teacher's supplement.
function collectAttachments(item) {
  const result = [], seen = new Set();
  const add = (raw, name, type, source) => {
    const original = String(raw ?? '').trim();
    const url = resolveURL(original);
    const key = url || original;
    if (key && seen.has(key)) return;
    if (key) seen.add(key);
    result.push({ name: String(name || TYPE_NAMES[type] || '附件'), type: String(type || 'file'), source, url, ...(url ? {} : { originalUrl: original.slice(0, 500) }) });
  };
  for (const a of list(item.attachments)) {
    if (typeof a === 'string') add(a, '', '', '附件');
    else if (a && typeof a === 'object') add(a.url, a.name, a.file_type, '附件');
  }
  for (const [, closing, tag, attributes] of String(item.content ?? '').matchAll(tagPattern(Object.keys(MEDIA).join('|')))) {
    const src = !closing && /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attributes);
    if (src) add(decodeEntities(src[1] ?? src[2] ?? src[3]), '', MEDIA[tag.toLowerCase()], '正文');
  }
  const walk = (value, depth) => {
    if (!value || typeof value !== 'object' || depth > 6) return;
    if (typeof value.url === 'string' && value.url) add(value.url, value.name, value.file_type, '老师补充');
    for (const child of Object.values(value)) walk(child, depth + 1);
  };
  walk(item.ps, 0);
  return result;
}

function fileName(attachment, index, contentType) {
  const clean = value => value.replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '');
  let urlName = '';
  try { urlName = decodeURIComponent(path.posix.basename(new URL(attachment.url).pathname)); } catch { /* use the type instead */ }
  const validExtension = value => { const e = path.extname(value); return /^\.[a-z\d]{1,8}$/i.test(e) ? e : ''; };
  const name = clean(attachment.name);
  const extension = validExtension(name) || validExtension(clean(urlName)) || EXTENSIONS[contentType] || '';
  const stem = (validExtension(name) ? name.slice(0, -extension.length) : name).slice(0, 60) || '附件';
  return `${String(index + 1).padStart(2, '0')}-${stem}${extension}`;
}
async function fetchAttachment(url) {
  for (let hop = 0; hop < 4; hop++) {
    const target = new URL(url);
    const host = target.hostname.replace(/^\[|\]$/g, '');
    if (!['https:', 'http:'].includes(target.protocol) || net.isIP(host) || !host.includes('.') || /\.(local|internal|localhost)$/i.test(host)) {
      throw new Error('附件地址不是公开网站，未下载');
    }
    // Attachments may live on third-party hosts: never attach account headers.
    const response = await fetch(target, { redirect: 'manual', signal: AbortSignal.timeout(60000) });
    if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
      await response.body?.cancel();
      url = new URL(response.headers.get('location'), target).href;
      continue;
    }
    if (!response.ok) { await response.body?.cancel(); throw new Error(`HTTP ${response.status}`); }
    const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const chunks = []; let size = 0;
    for await (const chunk of response.body ?? []) {
      size += chunk.length;
      if (size > MAX_FILE) throw new Error('超过 30 MB，未下载');
      chunks.push(chunk);
    }
    if (!size) throw new Error('文件为空');
    return { contentType, bytes: Buffer.concat(chunks) };
  }
  throw new Error('重定向次数过多');
}
// Failures are recorded on the attachment; the original link is always kept.
async function downloadAttachments(attachments, root, id) {
  const folder = `attachments/${Number(id)}`;
  for (const [index, attachment] of attachments.entries()) {
    if (!attachment.url) { attachment.downloadError = '链接无法识别'; continue; }
    try {
      const { contentType, bytes } = await fetchAttachment(attachment.url);
      const name = fileName(attachment, index, contentType);
      if (['text/html', 'application/json'].includes(contentType) && !/\.(html?|json)$/i.test(name)) throw new Error('返回的是网页或错误信息，不是附件');
      await fs.mkdir(path.join(root, folder), { recursive: true });
      await fs.writeFile(path.join(root, folder, name), bytes);
      attachment.localPath = `${folder}/${name}`;
    } catch (error) {
      attachment.downloadError = error.name === 'TimeoutError' ? '下载超时' : error.message === 'fetch failed' ? '网络请求失败' : error.message;
    }
  }
}

function dayOf(value) {
  const match = /^(\d{4}-\d{2}-\d{2})(?!\d)/.exec(String(value ?? ''));
  return match && !match[1].startsWith('0000') ? match[1] : '';
}
const publishTime = item => [item.actual_publish_time, item.will_publish_time, item.create_time].find(dayOf) || '';
const RANGE_NAMES = { publish: '发布日期', due: '截止日期', both: '发布或截止日期' };
const childLabel = child => child ? (child.name ? `${child.name}（ID ${child.id}）` : `ID ${child.id}`) : '未知';

function notices(data) {
  const lines = [];
  if (data.errors?.length) lines.push(`结果不完整：${data.errors.length} 条作业的详情读取失败。`);
  if (data.undated?.length) lines.push(`${data.undated.length} 条作业的日期缺失或无法识别，不能判断是否在范围内，请人工确认。`);
  if (data.withoutDueDate?.length) lines.push(`${data.withoutDueDate.length} 条近期作业没有截止时间，未计入截止日期结果。`);
  if (data.dueNotChecked) lines.push(`${data.dueNotChecked} 条较早发布的作业没有检查截止时间（列表未提供该字段）。`);
  const broken = data.homework.flatMap(item => item.resolvedAttachments || []).filter(a => !a.url || a.downloadError).length;
  if (broken) lines.push(`${broken} 个附件的链接无法识别或下载失败，需要在 Our School 中查看。`);
  if (data.scan === 'early_stop') lines.push('使用了快速模式，没有扫描全部历史页；补录的旧作业可能未包含。');
  return lines;
}
const leftovers = data => [
  ['详情读取失败', data.errors, item => item.error],
  ['日期无法识别', data.undated, () => ''],
  ['没有截止时间', data.withoutDueDate, () => '']
].filter(([, items]) => items?.length);
const psText = ps => (Array.isArray(ps) ? ps.length : ps) ? (typeof ps === 'string' ? plainText(ps) : JSON.stringify(ps, null, 2)) : '';
const attachmentNote = a => [TYPE_NAMES[a.type] || a.type, a.source === '附件' ? '' : `来自${a.source}`, a.url ? '' : `链接无法识别：${a.originalUrl || '空'}`, a.downloadError && a.url ? `下载失败：${a.downloadError}` : ''].filter(Boolean).join('，');

function reportMarkdown(data) {
  const line = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const quote = value => value.split('\n').map(text => `> ${text}`).join('\n');
  const label = value => line(value).replace(/[\\[\]]/g, '\\$&');
  const link = value => value.split('/').map(encodeURIComponent).join('/');
  const out = ['# 作业汇总', '', `- 孩子：${line(childLabel(data.child))}`, `- 范围：${data.from} 至 ${data.to}（按${RANGE_NAMES[data.by]}）`, `- 数量：${data.homework.length} 条`];
  for (const notice of notices(data)) out.push(`- ⚠️ ${notice}`);
  if (!data.homework.length) out.push('', data.errors?.length ? '没有成功读取到作业。' : '该日期范围内没有作业。');
  let day;
  for (const item of data.homework) {
    const current = dayOf(data.by === 'due' ? item.end_time : publishTime(item)) || '日期未知';
    if (current !== day) { day = current; out.push('', `## ${day}${data.by === 'due' ? ' 截止' : ' 发布'}`); }
    out.push('', `### ${line(item.subject_name) || '未分类'}：${line(item.title)}`, '',
      `- ID ${line(item.id)}；老师：${line(item.teacher_name) || '未知'}；发布：${line(publishTime(item)) || '未知'}；截止：${line(item.end_time) || '未指定'}`,
      '', quote(plainText(item.content) || '（无文字正文）'));
    const ps = psText(item.ps);
    if (ps) out.push('', '老师补充：', '', quote(ps));
    if (item.resolvedAttachments?.length) {
      out.push('', '附件：', '');
      for (const a of item.resolvedAttachments) {
        const target = a.localPath ? link(a.localPath) : a.url;
        out.push(`- ${target ? `[${label(a.name)}](<${target}>)` : label(a.name)}（${line(attachmentNote(a))}）`);
      }
    }
  }
  for (const [title, items, note] of leftovers(data)) {
    out.push('', `## ${title}`, '', ...items.map(item => `- ID ${line(item.id)} ${line(item.subject_name)} ${line(item.title)}${note(item) ? `：${line(note(item))}` : ''}`));
  }
  return out.join('\n') + '\n';
}

const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function attachmentHTML(a) {
  const target = a.localPath ? a.localPath.split('/').map(encodeURIComponent).join('/') : a.url;
  const name = escapeHTML(a.name);
  const body = target ? `<a href="${escapeHTML(target)}" target="_blank" rel="noreferrer">${name}</a>` : name;
  const preview = a.localPath && /\.(jpe?g|png|gif|webp)$/i.test(a.localPath) ? `<br><img src="${escapeHTML(target)}" alt="${name}">` : '';
  return `<li>${body} <span class="meta">${escapeHTML(attachmentNote(a))}</span>${preview}</li>`;
}
function reportHTML(data) {
  const rows = data.homework.map(item => {
    // The exact rich text stays in JSON; the report shows readable, inert text.
    const ps = psText(item.ps);
    return `<article><div class="meta">${escapeHTML(publishTime(item))} · ${escapeHTML(item.subject_name)} · ${escapeHTML(item.teacher_name)}</div><h2>${escapeHTML(item.title)}</h2><pre>${escapeHTML(plainText(item.content))}</pre><ul>${(item.resolvedAttachments || collectAttachments(item)).map(attachmentHTML).join('')}</ul>${ps ? `<details open><summary>老师补充内容</summary><pre>${escapeHTML(ps)}</pre></details>` : ''}<div class="meta">截止：${escapeHTML(item.end_time || '未指定')} · ID ${escapeHTML(item.id)}</div></article>`;
  }).join('\n');
  const warnings = notices(data).map(text => `<p class="warning">⚠️ ${escapeHTML(text)}</p>`).join('');
  const rest = leftovers(data).map(([title, items, note]) => `<h2>${title}</h2><ul>${items.map(item => `<li>ID ${escapeHTML(item.id)} ${escapeHTML(item.subject_name)} ${escapeHTML(item.title)} ${escapeHTML(note(item))}</li>`).join('')}</ul>`).join('');
  const empty = data.errors?.length ? '没有成功读取到作业。' : '该日期范围内没有作业。';
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>作业汇总</title><style>body{font:16px/1.7 system-ui,"Microsoft YaHei",sans-serif;background:#f3f6fa;color:#243047;max-width:900px;margin:36px auto;padding:0 20px}h1{font-size:28px}h2{font-size:21px;margin:8px 0}article{background:white;border:1px solid #e1e7ef;border-radius:12px;padding:22px;margin:16px 0}.meta{font-size:13px;color:#66738a}.warning{background:#fff4d6;border-radius:8px;padding:8px 14px}pre{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere}img{max-width:100%}a{color:#145acb}@media print{body{background:white}article{break-inside:avoid}}</style><h1>作业汇总</h1><p>孩子：${escapeHTML(childLabel(data.child))}<br>${escapeHTML(data.from)} — ${escapeHTML(data.to)}（按${RANGE_NAMES[data.by] || '发布日期'}），共 ${data.homework.length} 条</p>${warnings}${rows || `<p>${empty}</p>`}${rest}</html>`;
}

module.exports = { plainText, collectAttachments, downloadAttachments, dayOf, publishTime, childLabel, notices, reportMarkdown, reportHTML };
