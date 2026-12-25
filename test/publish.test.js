import test from 'node:test';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { buildFeed } from '../src/publish.js';
import { normalizeCandidate } from '../src/normalize.js';
import { MATERIAL_KINDS } from '../src/words.js';
import { onGithub, verificationQueue } from '../src/cli.js';
import { KIND, courses, details, find, fold, inOrder } from '../site/search.js';

const origin = (extra = {}) => ({ sourceId: 'a', pageUrl: 'https://example.org/p', fileUrl: 'https://example.org/2022.pdf', path: '2022.pdf', size: 2_500_000, access: { status: 'unchecked' }, ...extra });
const record = (extra = {}) => ({ id: '1', title: '2022期末.pdf', course: '大学物理B上', year: 2022, academicYear: null, semester: null, examType: 'final', materialType: 'exam', teacherNames: [], teacherInitials: ['lxh'], evidence: [], origins: [origin()], ...extra });
const dataset = (...records) => ({ generatedAt: '2026-01-01T00:00:00Z', records, sourceStatuses: [{ id: 'a', label: 'A', url: 'https://example.org' }, { id: 'b', label: 'B', url: 'https://b.org' }] });

test('the feed is compact and leaves out unknown values', () => {
  const feed = JSON.parse(JSON.stringify(buildFeed(dataset(record({ examType: 'unknown' })))));
  assert.deepEqual(feed, {
    version: 1, generatedAt: '2026-01-01T00:00:00Z', sources: [{ id: 'a', name: 'A', url: 'https://example.org/' }],
    exams: [{ id: '1', course: '大学物理B上', title: '2022期末', year: 2022, kind: 'exam', initials: ['lxh'], links: [{ source: 'a', page: 'https://example.org/p', file: 'https://example.org/2022.pdf', format: 'pdf', size: 2500000 }] }],
  });
});

test('dead files and unsafe addresses are not published', () => {
  const dead = record({ origins: [origin({ access: { status: 'unavailable' } })] });
  const script = record({ origins: [origin({ pageUrl: 'javascript:alert(1)', fileUrl: 'https://user:pw@example.org/x.pdf' })] });
  assert.equal(buildFeed(dataset(dead, script)).exams.length, 0);
  const mirrored = record({ origins: [origin({ access: { status: 'unavailable' } }), origin({ sourceId: 'b' })] });
  assert.deepEqual(buildFeed(dataset(mirrored)).exams[0].links.map(l => l.source), ['b']);
});

test('scans and archive members say how to open them', () => {
  const scans = record({ title: '大学物理 大物期中(扫描图组,完整性待核实)', origins: [origin({ fileUrl: null, assets: [{ url: 'https://example.org/1.jpg' }, { url: 'https://example.org/2.jpg' }] })] });
  const zip = record({ origins: [origin({ fileUrl: null, archiveUrl: 'https://example.org/a.zip', archiveEntry: '期末/2022.docx' })] });
  const [a, b] = buildFeed(dataset(scans, zip)).exams;
  assert.equal(a.title, '大学物理 大物期中');
  assert.equal(a.links[0].scans.length, 2);
  assert.match(details(a), /扫描件 2 页/);
  assert.deepEqual([b.links[0].archive, b.links[0].entry, b.links[0].format], ['https://example.org/a.zip', '期末/2022.docx', 'docx']);
});

test('a post that needs an account says so and is not checked; blog pages are https', () => {
  const post = normalizeCandidate({ sourceId: 'a', title: '精华区考题（40 篇，2006 到 2007 年发帖）', courseRaw: '毛概', pageUrl: 'https://bbs.fudan.edu.cn/bbs/con?bid=220&f=1', materialType: 'recollection', teacherRaw: '陈果', login: '日月光华' });
  const blog = record({ origins: [origin({ pageUrl: 'http://www.cnblogs.com/torsor/p/1.html', fileUrl: null, path: null })] });
  const feed = buildFeed(dataset(post, blog));
  assert.equal(feed.exams[0].links[0].login, '日月光华');
  assert.equal(feed.exams[0].year, undefined); // when it was posted is not when the exam was
  assert.equal(details(feed.exams[0]), '年份不详 · 回忆题 · 陈果 · 需登录日月光华');
  assert.equal(feed.exams[1].links[0].page, 'https://www.cnblogs.com/torsor/p/1.html');
  assert.deepEqual(verificationQueue([post, blog]).map(o => o.sourceId + o.pageUrl), ['ahttp://www.cnblogs.com/torsor/p/1.html']);
});

test('search takes short names, teachers, years and filters', () => {
  const { exams } = buildFeed(dataset(record(), record({ id: '2', course: '线性代数', year: null, title: '期中.pdf', examType: 'midterm', teacherInitials: [] })));
  const ids = options => find(exams, options).map(exam => exam.id);
  assert.deepEqual(ids({ q: '大物 2022' }), ['1']);
  assert.deepEqual(ids({ q: '大学物理B（上） LXH' }), ['1']);
  assert.deepEqual(ids({ q: '线代 期中' }), ['2']);
  assert.deepEqual(ids({ q: '线代 期末' }), []);
  assert.deepEqual(ids({ exam: 'final' }), ['1']);
  assert.deepEqual(ids({ year: '2022' }), ['1']);
  assert.deepEqual([...exams].sort(inOrder).map(exam => exam.id), ['1', '2']);
  assert.deepEqual([{ kind: 'slides', title: 'a', year: 2025 }, { kind: 'notes', title: 'b' }, { kind: 'exam', title: 'c' }, { kind: 'answer', title: 'd', year: 2020 }].sort(inOrder).map(exam => exam.title), ['d', 'c', 'b', 'a']);
  assert.deepEqual(courses(exams), [['大学物理B上', 1], ['线性代数', 1]]);
  assert.equal(fold('大学物理Ｂ（上）'), fold('大学物理B上'));
  assert.equal(details({ kind: 'homework', links: [{}] }), '作业习题');
  assert.equal(details({ kind: 'exam', links: [{}] }), '年份不详 · 试卷');
});

test('program output and entrance tests are not exams; short course names are spelled out', () => {
  const candidate = (title, courseRaw) => normalizeCandidate({ sourceId: 'a', title, courseRaw, path: `真题/${title}`, pageUrl: 'https://example.org/x' });
  assert.equal(candidate('testfinal2_output.txt', '面向对象程序设计'), null);
  assert.equal(candidate('~$期中考.doc', '线性代数'), null);
  assert.equal(candidate('2024--2025学年第二学期(24级)期末考试第七大题解答', '高等代数').year, 2025);
  assert.equal(candidate('2018级大类入学测试卷.pdf', '腾飞先导课'), null);
  assert.equal(candidate('2008级《数据结构》期末试题(A卷).pdf', '数据结构').year, null);
  assert.equal(candidate('2008级2010年期末试题.pdf', '数据结构').year, 2010);
  assert.equal(candidate('2020期末试卷.pdf', '毛概').course, '毛泽东思想和中国特色社会主义理论体系概论');
  assert.equal(candidate('大学物理学B（上）期末考试试卷.pdf', '大学物理').course, '大学物理B上');
});

test('the scheduled run reads GitHub only', () => {
  assert.equal(onGithub({ kind: 'github', repo: 'a/b' }), true);
  assert.equal(onGithub({ kind: 'archive', url: 'https://raw.githubusercontent.com/a/b/x.zip' }), true);
  assert.equal(onGithub({ kind: 'html', url: 'https://math.fudan.edu.cn/anal/' }), false);
  assert.equal(onGithub({ kind: 'pending', url: 'https://github.com/a' }), false);
  assert.equal(onGithub({ kind: 'fdmath', url: 'https://fdmathpage.com/' }), false);
  assert.equal(onGithub({ kind: 'notion', url: 'https://example.notion.site/a' }), false);
});

test('every kind has a label and a filter on the page', async () => {
  const page = await readFile(new URL('../site/index.html', import.meta.url), 'utf8');
  for (const kind of ['exam', 'answer', 'recollection', 'mock', 'partial', ...MATERIAL_KINDS]) {
    assert.ok(KIND[kind], kind);
    assert.ok(page.includes(`<option value="${kind}">`), kind);
  }
});
