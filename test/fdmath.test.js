import test from 'node:test';
import assert from 'node:assert/strict';
import { collectSource } from '../src/adapters.js';
import { normalizeCandidate } from '../src/normalize.js';

const source = { id: 'fdmath', kind: 'fdmath', url: 'https://fdmathpage.com/' };
const questions = '计算下列积分并说明理由。'.repeat(20);
const client = (courses, pages) => ({
  calls: [],
  async getJson(url) {
    this.calls.push(url);
    if (url.endsWith('/api/state')) return { courses };
    const id = url.split('/').at(-1);
    if (!pages[id]) throw new Error('timeout');
    return { documents: pages[id] };
  },
});

test('papers are found under a paper folder or by name; notes and entrance tests are not', async () => {
  const site = client([{ id: 'a', title: '实变函数' }, { id: 'b', title: '夏令营' }, { id: 'c', title: '旧课', archived: true }], { a: [
    { id: 1, title: '试卷: 实变函数(H)（英才班）', parent_id: null, tex: '' },
    { id: 2, title: '2023 秋', parent_id: 1, tex: questions },
    { id: 3, title: '2022 秋期末', parent_id: null, tex: questions },
    { id: 4, title: '第一章 测度', parent_id: null, tex: questions },
    { id: 5, title: '2021 秋期末', parent_id: null, tex: '待补' },
    { id: 6, title: '2020 秋期末', parent_id: null, tex: questions, archived: true },
  ] });
  const { candidates, stats } = await collectSource(source, site);
  assert.deepEqual(candidates.map(item => [item.title, item.courseRaw]), [['2023 秋（英才班）', '实变函数(H)'], ['2022 秋期末', '实变函数']]);
  assert.equal(stats.coursesSeen, 1);
  const [record] = candidates.map(normalizeCandidate);
  assert.equal(record.origins[0].pageUrl, 'https://fdmathpage.com/#/doc/2');
  assert.equal(record.origins[0].checkUrl, 'https://fdmathpage.com/api/documents/2');
});

test('one unreadable course is a warning, all of them are a failure', async () => {
  const courses = [{ id: 'a', title: '拓扑' }, { id: 'b', title: '几何' }];
  const { candidates, stats } = await collectSource(source, client(courses, { a: [{ id: 1, title: '2022期末', parent_id: null, tex: questions }] }));
  assert.equal(candidates.length, 1);
  assert.equal(stats.warnings.length, 1);
  await assert.rejects(collectSource(source, client(courses, {})), /timeout/);
});

test('notes and exercises are one entry each with their chapters', async () => {
  const { candidates } = await collectSource(source, client([{ id: 'a', title: '代数拓扑' }], { a: [
    { id: 1, title: '讲义: 代数拓扑（某班）', parent_id: null, tex: '' },
    { id: 2, title: '第一讲笔记', parent_id: 1, tex: questions },
    { id: 3, title: 'Review of Bott', parent_id: null, tex: questions },
    { id: 4, title: '习题: 代数拓扑讲义', parent_id: null, tex: questions },
    { id: 5, title: '提纲: 代数拓扑', parent_id: null, tex: '待补' },
    { id: 6, title: '作业 1', parent_id: 4, tex: questions },
  ] }));
  assert.deepEqual(candidates.map(item => [item.title, item.materialHint]), [
    ['讲义: 代数拓扑（某班）', 'notes'], ['Review of Bott', 'notes'], ['习题: 代数拓扑讲义', 'homework'],
  ]);
});
