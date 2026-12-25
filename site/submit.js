import { blobSha, issueUrl, problems, similar } from './draft.js';
import { nextLine, parse } from './markdown.js';
import { KIND, courses, details, fold } from './search.js';

const $ = id => document.getElementById(id);
const SAVED = ['course', 'kind', 'exam', 'year', 'semester', 'teacher', 'content', 'link'];
const KEY = 'dansheng-draft';
const text = $('content');
let exams = [];
let files = [];
let tried = false;

const TEMPLATE = `## 题型和分值

- 选择题 10 题，每题 2 分

## 题目

1. 

## 其他

- 开卷还是闭卷、能不能带计算器
- 哪些章节考得多
`;

function build([tag, props, ...children]) {
  const node = Object.assign(document.createElement(tag), props);
  if (tag === 'a') Object.assign(node, { target: '_blank', rel: 'noopener noreferrer nofollow' });
  node.append(...children.map(child => (typeof child === 'string' ? child : build(child))));
  return node;
}

const draft = () => ({
  ...Object.fromEntries(SAVED.map(id => [id, $(id).value.trim()])),
  when: [$('year').value.trim(), $('semester').value].filter(Boolean).join(' '),
  files,
});

// ---- the text

/** Replaces the selection the way typing does, so that it can be undone. */
function type(value, start = text.selectionStart, end = text.selectionEnd) {
  text.focus();
  text.setSelectionRange(start, end);
  if (!document.execCommand('insertText', false, value)) text.setRangeText(value, start, end, 'end');
  changed();
}

function around(before, after = before, sample = '') {
  const { selectionStart: start, selectionEnd: end } = text;
  const chosen = text.value.slice(start, end);
  if (chosen.startsWith(before) && chosen.endsWith(after) && chosen.length > before.length + after.length) {
    type(chosen.slice(before.length, -after.length || undefined));
    return;
  }
  const inside = chosen || sample;
  type(before + inside + after);
  text.setSelectionRange(start + before.length, start + before.length + inside.length);
}

function eachLine(change) {
  const start = text.value.lastIndexOf('\n', text.selectionStart - 1) + 1;
  const stop = text.value.indexOf('\n', text.selectionEnd);
  const end = stop < 0 ? text.value.length : stop;
  const value = text.value.slice(start, end).split('\n').map(change).join('\n');
  type(value, start, end);
}

const block = value => type(`${text.selectionStart && text.value[text.selectionStart - 1] !== '\n' ? '\n\n' : ''}${value}\n`);
const strip = line => line.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)、]\s+|>\s?)/, '');
const TOOLS = [
  ['标题', '标题', () => eachLine(line => (/^##\s/.test(line) ? strip(line) : `## ${strip(line)}`))],
  ['粗体', '粗体（Ctrl+B）', () => around('**', '**', '粗体'), 'b'],
  ['斜体', '斜体（Ctrl+I）', () => around('*', '*', '斜体'), 'i'],
  ['列表', '项目列表', () => eachLine(line => (/^[-*+]\s/.test(line) ? strip(line) : `- ${strip(line)}`))],
  ['编号', '编号列表', () => eachLine((line, i) => (/^\d+\.\s/.test(line) ? strip(line) : `${i + 1}. ${strip(line)}`))],
  ['引用', '引用', () => eachLine(line => (/^>/.test(line) ? strip(line) : `> ${line}`))],
  ['公式', '公式（Ctrl+M）', () => around('$', '$', 'x^2'), 'm'],
  ['代码', '代码', () => (text.value.slice(text.selectionStart, text.selectionEnd).includes('\n') ? around('```\n', '\n```') : around('`', '`', '代码'))],
  ['链接', '链接（Ctrl+K）', () => around('[', '](https://)', '文字'), 'k'],
  ['表格', '表格', () => block('| 题型 | 题数 | 分值 |\n| --- | --- | --- |\n| 选择题 |  |  |')],
];
$('tools').append(...TOOLS.map(([label, title, run]) => build(['button', { type: 'button', title, onclick: run }, label])));

text.addEventListener('keydown', event => {
  if (event.isComposing) return;
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
    const tool = TOOLS.find(([, , , key]) => key === event.key.toLowerCase());
    if (tool) { event.preventDefault(); tool[2](); }
    return;
  }
  if (event.key !== 'Enter' || event.shiftKey || text.selectionStart !== text.selectionEnd) return;
  const at = text.selectionStart;
  const start = text.value.lastIndexOf('\n', at - 1) + 1;
  const next = nextLine(text.value.slice(start, at));
  if (!next) return;
  event.preventDefault();
  next.clear ? type('', start, at) : type(next.insert);
});

function show(preview) {
  $('view').setAttribute('aria-pressed', String(preview));
  $('view').textContent = preview ? '继续写' : '预览';
  $('preview').hidden = !preview;
  text.hidden = preview;
  $('tools').inert = preview;
  if (preview) $('preview').replaceChildren(...(text.value.trim() ? parse(text.value).map(build) : ['还没有写正文']));
}
$('view').addEventListener('click', () => show(text.hidden === false));
$('template').addEventListener('click', () => { show(false); block(TEMPLATE.trimEnd()); });

// ---- checks

function check() {
  const now = draft();
  $('count').textContent = `${[...now.content.replace(/\s/g, '')].length} 字`;
  $('problems').replaceChildren(...(tried ? problems(now) : problems(now).filter(line => line.includes('好像有'))).map(line => build(['li', {}, line])));
  const known = exams.some(exam => fold(exam.course) === fold(now.course));
  const near = known ? similar(exams, now) : [];
  $('near').replaceChildren(...(near.length ? [
    build(['p', {}, `索引里已有相近的 ${near.length} 份：`]),
    build(['ul', { className: 'notes' }, ...near.slice(0, 5).map(exam => ['li', {}, ['a', { href: exam.links[0].page ?? exam.links[0].file ?? exam.links[0].archive }, exam.title], ` ${details(exam)}`])]),
  ] : []));
}

function changed() {
  const now = draft();
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(SAVED.map(id => [id, $(id).value])))); } catch { /* Private windows keep nothing. */ }
  if (!now.content) $('said').textContent = '';
  check();
}
$('draft').addEventListener('input', changed);

let hashes;
$('files').addEventListener('change', async () => {
  const chosen = [...$('files').files];
  files = chosen.map(({ name }) => ({ name }));
  check();
  hashes ??= fetch('v1/hashes.json').then(response => (response.ok ? response.json() : {})).catch(() => ({}));
  const known = await hashes;
  const notes = await Promise.all(chosen.map(async file => {
    if (file.size > 25e6) return `${file.name}：超过 25 MB，GitHub 不收，可以拆开或者放网盘后填链接`;
    const id = known[await blobSha(await file.arrayBuffer())];
    const exam = id && exams.find(item => item.id === id);
    return exam ? `${file.name}：索引里已经有了，${exam.course}，${exam.title}` : `${file.name}：索引里还没有`;
  }));
  $('checked').replaceChildren(...notes.map(note => build(['li', {}, note])));
});

// ---- sending

async function copy(value) {
  try { await navigator.clipboard.writeText(value); return true; } catch {
    show(false); text.focus(); text.select();
    return document.execCommand('copy');
  }
}
$('copy').addEventListener('click', async () => { $('said').textContent = await copy(text.value) ? '正文已复制' : '没有复制成功，请手动全选复制'; });
$('clear').addEventListener('click', () => {
  if (!confirm('清空这份草稿？')) return;
  for (const id of SAVED) $(id).value = id === 'kind' ? KIND.recollection : '';
  $('files').value = ''; files = []; tried = false;
  $('checked').replaceChildren();
  show(false); changed();
});

$('draft').addEventListener('submit', async event => {
  event.preventDefault();
  tried = true;
  check();
  const now = draft();
  if (problems(now).length) { $('problems').scrollIntoView({ block: 'center' }); return; }
  const { url, paste } = issueUrl(now);
  // Opened first: after waiting for the clipboard, browsers take it for a pop-up.
  const copied = paste ? copy(text.value) : true;
  window.open(url, '_blank', 'noopener');
  const todo = [paste && ((await copied) ? '正文较长，已经复制，请粘贴到「正文」一栏' : '正文较长，请回来点「复制正文」，再粘贴到「正文」一栏'), files.length && '把文件拖到「附件」一栏', '勾选确认后提交'].filter(Boolean).join('；');
  $('said').replaceChildren(`在打开的 GitHub 页面里：${todo}。`, build(['a', { href: url }, '没有打开的话点这里']));
});

// ---- start

$('kind').append(...Object.values(KIND).map(label => build(['option', {}, label])));
$('kind').value = KIND.recollection;
try {
  const saved = JSON.parse(localStorage.getItem(KEY)) ?? {};
  for (const id of SAVED) if (typeof saved[id] === 'string') $(id).value = saved[id];
} catch { /* No draft, or one that cannot be read. */ }
const asked = new URLSearchParams(location.search).get('course');
if (asked) $('course').value = asked.slice(0, 60);
if (!$('kind').value) $('kind').value = KIND.recollection;
check();
try {
  const feed = await (await fetch('v1/exams.json')).json();
  exams = feed.exams;
  $('courses').append(...courses(exams).map(([name]) => build(['option', { value: name }])));
  check();
} catch { /* Writing works without the index. */ }
