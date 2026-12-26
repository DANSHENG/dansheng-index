import test from 'node:test';
import assert from 'node:assert/strict';
import { collectSource } from '../src/adapters.js';
import { squareCandidate } from '../src/square.js';
import { normalizeCandidate } from '../src/normalize.js';
import { buildFeed } from '../src/publish.js';
import { onGithub } from '../src/cli.js';

const source = { id: 'square', label: '旦生社区', kind: 'square', url: 'https://square.example/', api: 'https://api.square.example/v1/public/submissions' };
const sha = letter => letter.repeat(40);
const file = (letter, extra = {}) => ({ name: '期末.pdf', size: 1200, sha: sha(letter), url: `https://files.example/${letter}.pdf`, ...extra });
const item = (id, extra = {}) => ({
  id, url: `https://square.example/#/paper/${id}`, title: '线性代数 2025 秋 期末回忆题', course: '线性代数', kind: 'recollection', year: 2025, semester: 'autumn',
  exam: 'final', teachers: ['张三'], link: null, ai: false, updated_at: 1, author: { handle: 'someone', name: '某人' }, files: [], excerpt: '1. 求特征值', ...extra,
});
const client = pages => ({ asked: [], async getJson(url) { this.asked.push(url); const page = pages[this.asked.length - 1]; if (page instanceof Error) throw page; return page; } });

test('the whole list is read, page after page', async () => {
  const web = client([{ items: [item(9), item(8)], next: 8 }, { items: [item(3)], next: 3 }, { items: [], next: null }]);
  const { candidates, stats } = await collectSource(source, web);
  assert.deepEqual(web.asked.map(url => new URL(url).search), ['?limit=50', '?limit=50&before=8', '?limit=50&before=3']);
  assert.deepEqual([candidates.length, stats.skipped, stats.warnings], [3, 0, []]);
  const records = candidates.map(normalizeCandidate);
  assert.equal(new Set(records.map(record => record.id)).size, 3);
  const { title, course, year, semester, examType, materialType, teacherNames } = records[0];
  assert.deepEqual([title, course, year, semester, examType, materialType, teacherNames], ['2025 秋 期末回忆题', '线性代数', 2025, 'autumn', 'final', 'recollection', ['张三']]);
});

test('a list that breaks off is an error, so that what was read before stays', async () => {
  for (const pages of [[{ items: [item(9)], next: 9 }, new Error('HTTP 500')], [{ items: [item(9)], next: 9 }, { items: [item(9)], next: 9 }], [{ error: {} }], [{ items: [], next: '1' }], [{ items: [] }]]) {
    await assert.rejects(collectSource(source, client(pages)));
  }
  await assert.rejects(collectSource({ ...source, api: 'http://api.square.example/' }, client([])));
});

test('files, pages and links go where the index shows them', () => {
  const one = squareCandidate(item(1, { files: [file('a')] }), source);
  assert.deepEqual([one.fileUrl, one.blobSha, one.pageUrl], ['https://files.example/a.pdf', sha('a'), 'https://square.example/#/paper/1']);
  const many = squareCandidate(item(1, { files: [file('a'), file('b')] }), source);
  assert.deepEqual([many.title, many.fileUrl, many.hashes], ['2025 秋 期末回忆题（2 个文件）', undefined, [sha('a'), sha('b')]]);
  assert.deepEqual(normalizeCandidate(many).origins[0].hashes, many.hashes);
  const link = 'https://github.com/a/b/blob/main/c.pdf';
  assert.equal(squareCandidate(item(1, { link, excerpt: '' }), source).pageUrl, link);
  assert.equal(squareCandidate(item(1, { link }), source).pageUrl, 'https://square.example/#/paper/1');
});

test('nothing but the facts of a submission is published', () => {
  const record = normalizeCandidate(squareCandidate(item(1, { files: [file('a')] }), source));
  const feed = buildFeed({ records: [record], sourceStatuses: [{ id: 'square', label: '旦生社区', url: source.url }] });
  assert.deepEqual(feed.exams[0].links, [{ source: 'square', page: 'https://square.example/#/paper/1', file: 'https://files.example/a.pdf', format: 'pdf', size: 1200, archive: undefined, entry: undefined, scans: undefined, login: undefined }]);
  assert.ok(!/someone|某人|求特征值/.test(JSON.stringify(feed)));
});

test('entries that cannot be shown are left out', () => {
  for (const bad of [null, {}, item(1, { url: 'javascript:alert(1)' }), item(1, { url: 'http://a.example/' }), item(1, { kind: 'constructor' }), item(1, { course: ' ' })]) assert.equal(squareCandidate(bad, source), null);
  const odd = squareCandidate(item(1, { files: [file('a', { url: 'http://a.example/a' }), file('b', { sha: 'x' })], link: 'javascript:alert(1)', excerpt: '', teachers: null, exam: null, year: null, semester: null }), source);
  assert.deepEqual([odd.fileUrl, odd.pageUrl, odd.title, odd.teacherRaw], [undefined, 'https://square.example/#/paper/1', '回忆题', []]);
});

test('a course named after a season or a year does not change when the exam was', () => {
  const record = normalizeCandidate(squareCandidate(item(1, { course: '《春秋》导读 1949', year: 2026, semester: 'summer' }), source));
  assert.deepEqual([record.year, record.semester], [2026, 'summer']);
});

test('the scheduled run reads the community too', () => assert.equal(onGithub(source), true));
