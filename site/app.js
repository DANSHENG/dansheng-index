import { courses, details, find, inOrder } from './search.js';

const $ = id => document.getElementById(id);
const FILTERS = ['q', 'exam', 'kind', 'year'];
const PAGE = 60;
let feed;
let course = '';
let shown = PAGE;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(child => child != null));
  return node;
}

// Addresses come from other people's sites: only web links are followed.
function link(text, url, label) {
  if (!/^https?:\/\//.test(url || '')) return null;
  const node = el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text);
  if (label) node.setAttribute('aria-label', label);
  return node;
}

function address(state) {
  const query = new URLSearchParams(Object.entries(state).filter(([, value]) => value));
  return query.size ? `?${query}` : './';
}

const state = () => ({ course, ...Object.fromEntries(FILTERS.map(id => [id, $(id).value])) });

function row(exam) {
  const [first] = exam.links;
  const open = first.file || first.archive || first.scans?.[0];
  return el('li', {},
    el('div', { className: 'title' }, exam.title),
    el('div', { className: 'meta' }, details(exam) + (first.archive ? ` · 在压缩包内：${first.entry}` : '')),
    el('div', { className: 'open' },
      link(first.archive ? '下载压缩包' : '打开', open, `打开 ${exam.title}`),
      link('来源', first.page, `${exam.title} 的来源页面`)));
}

function draw() {
  const now = state();
  const found = find(feed.exams, now);
  const browsing = !now.course && !now.q.trim();
  $('back').hidden = browsing;
  document.title = `${course || '复旦往年题索引'} · 旦生`;
  if (!found.length) {
    $('heading').textContent = course || '没有找到';
    $('list').replaceChildren(el('p', { className: 'empty' }, '没有符合条件的资料。换个关键词，或者把筛选改回「全部」。'));
    return;
  }
  if (browsing) {
    const all = courses(found);
    $('heading').textContent = `${all.length} 门课`;
    $('list').replaceChildren(el('ul', { className: 'courses' }, ...all.map(([name, count]) =>
      el('li', {}, el('a', { href: address({ ...now, course: name }) }, el('span', {}, name), el('span', {}, String(count)))))));
    return;
  }
  $('heading').textContent = course ? `${course}，${found.length} 份` : `找到 ${found.length} 份`;
  const parts = [];
  let left = shown;
  for (const [name] of courses(found)) {
    if (left <= 0) break;
    const exams = found.filter(exam => exam.course === name).sort(inOrder);
    if (!course) parts.push(el('h3', {}, el('a', { href: address({ course: name }) }, name)));
    parts.push(el('ul', { className: 'exams' }, ...exams.slice(0, left).map(row)));
    left -= exams.length;
  }
  if (course) parts.push(el('p', { className: 'empty' }, '有这门课的资料？', el('a', { href: `submit.html?course=${encodeURIComponent(course)}` }, '投稿')));
  if (found.length > shown) {
    parts.push(el('button', { type: 'button', className: 'more', onclick: () => { shown += PAGE; draw(); } }, `再显示一些（还有 ${found.length - shown} 份）`));
  }
  $('list').replaceChildren(...parts);
}

function restore() {
  const query = new URLSearchParams(location.search);
  course = query.get('course') || '';
  for (const id of FILTERS) $(id).value = query.get(id) || '';
  shown = PAGE;
  draw();
}

function go(url) {
  history.pushState(null, '', url);
  restore();
  scrollTo(0, 0);
}

$('filters').addEventListener('submit', event => { event.preventDefault(); $('q').blur(); });
$('filters').addEventListener('input', () => {
  if (!feed) return;
  shown = PAGE;
  history.replaceState(null, '', address(state()));
  draw();
});
$('back').addEventListener('click', () => go('./'));
$('list').addEventListener('click', event => {
  const anchor = event.target.closest('a');
  if (!anchor || anchor.target || anchor.pathname.endsWith('/submit.html') || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  go(anchor.href);
});
addEventListener('popstate', () => { if (feed) restore(); });

try {
  const response = await fetch('v1/exams.json');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  feed = await response.json();
  const names = courses(feed.exams);
  $('summary').textContent = `${feed.exams.length} 份网上公开的试卷、回忆题、答案、笔记、作业、实验和课件，${names.length} 门课，都注明出处。`;
  $('year').append(...[...new Set(feed.exams.map(exam => exam.year).filter(Boolean))].sort((a, b) => b - a)
    .map(year => el('option', { value: String(year) }, String(year))));
  $('source-count').textContent = `${feed.sources.length} 个来源`;
  $('sources').append(...feed.sources.map(source => el('li', {}, link(source.name, source.url) ?? source.name)));
  $('updated').textContent = `更新于 ${new Date(feed.generatedAt).toLocaleDateString('zh-CN')} · `;
  restore();
} catch {
  $('heading').textContent = '读取失败';
  $('list').replaceChildren(el('p', { className: 'empty' }, '没有读到索引，请检查网络后刷新。'));
}
