import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { buildQueries, discoverSources } from '../src/search.js';

async function fixture(t) {
  const parent = resolve(tmpdir());
  const root = await mkdtemp(join(parent, 'fdu-search-'));
  t.after(async () => {
    if (!resolve(root).startsWith(parent + sep) || !root.includes('fdu-search-')) throw new Error('Unsafe test cleanup path');
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(join(root, 'data'));
  await writeFile(join(root, 'targets.txt'), 'aa — 实分析\nbb — 大学物理B上');
  await writeFile(join(root, 'sources.json'), '[]');
  return root;
}

test('queries prioritize missing courses and do not assume initials are full teacher names', () => {
  const queries = buildQueries([{ course: '大学物理B上', teacherInitials: 'lxh' }, { course: '实分析', teacherInitials: 'wk' }], [{ course: '大学物理B上', status: 'matched' }, { course: '实分析', status: 'missing' }]);
  assert.equal(queries[2].course, '实分析');
  assert.ok(!queries.some(q => /lxh|wk/.test(q.query)));
});

test('GitHub discovery is bounded, rotates queries, retains provenance, and skips unrelated repositories', async t => {
  const root = await fixture(t);
  const calls = [];
  const client = { getJson: async url => {
    calls.push(url);
    return { total_count: 25, items: [
      { html_url: 'https://github.com/test/Fudan-exams', full_name: 'test/Fudan-exams', description: '复旦课程试卷' },
      { html_url: 'https://github.com/test/other-exams', full_name: 'test/other-exams', description: 'Other university exams' },
      { html_url: 'file:///secret', full_name: 'Fudan exam', description: '复旦试卷' }
    ] };
  } };
  const first = await discoverSources({ root, client, options: { maxQueries: 1 }, log: () => {} });
  const second = await discoverSources({ root, client, options: { maxQueries: 1 }, log: () => {} });
  assert.equal(calls.length, 2);
  assert.notEqual(calls[0], calls[1]);
  assert.equal(first.sources.length, 1);
  assert.equal(first.sources[0].repo, 'test/Fudan-exams');
  assert.equal(second.candidates.find(c => c.repo === 'test/Fudan-exams').provenance.length, 2);
  assert.equal(second.candidates.find(c => c.repo === 'test/other-exams').kind, 'candidate');
  assert.ok(second.report.queries[0].truncated);
});

test('provider failure retains previous results and stops further requests', async t => {
  const root = await fixture(t);
  await writeFile(join(root, 'data/search-results.json'), JSON.stringify({ candidates: [{ url: 'https://github.com/test/Fudan-exams', title: '复旦试卷', kind: 'github', repo: 'test/Fudan-exams', provenance: [] }] }));
  let count = 0;
  const data = await discoverSources({ root, client: { getJson: async () => { count++; throw new Error('HTTP 429'); } }, log: () => {} });
  assert.equal(count, 1);
  assert.equal(data.report.failed, 1);
  assert.equal(data.candidates.length, 1);
  const state = JSON.parse(await readFile(join(root, 'data/search-state.json'), 'utf8'));
  assert.equal(Object.values(state.queries)[0].status, 'error');
});

test('Brave requires an explicit key and never includes it in URLs or persisted data', async t => {
  const root = await fixture(t);
  await assert.rejects(discoverSources({ root, client: {}, options: { provider: 'brave', braveApiKey: '' } }), /BRAVE_SEARCH_API_KEY/);
  const key = 'fixture-secret-key';
  const result = await discoverSources({ root, client: {}, options: { provider: 'brave', braveApiKey: key, maxQueries: 1, course: '实分析', fetchImpl: async (url, options) => {
    assert.equal(new URL(url).hostname, 'api.search.brave.com');
    assert.ok(!url.includes(key));
    assert.equal(options.headers['X-Subscription-Token'], key);
    assert.equal(options.redirect, 'error');
    return new Response(JSON.stringify({ web: { results: [
      { url: 'https://example.org/exam', title: '复旦实分析期末试卷', description: '2023 年真题' },
      { url: 'http://127.0.0.1/private', title: '复旦试卷' },
      { url: 'https://localhost/private', title: '复旦试卷' },
      { url: 'https://other.org/exam', title: '其他学校实分析试卷' }
    ] } }));
  } }, log: () => {} });
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0].adapter, 'generic');
  assert.equal(result.sources[0].course, '实分析');
  assert.equal(result.sources[0].description, '2023 年真题');
  for (const name of ['search-state.json', 'search-results.json']) assert.ok(!(await readFile(join(root, 'data', name), 'utf8')).includes(key));
});

test('offline discovery replays saved candidates without keys or requests', async t => {
  const root = await fixture(t);
  await writeFile(join(root, 'data/search-results.json'), JSON.stringify({ candidates: [{ url: 'https://github.com/test/Fudan-exams', title: '复旦试卷', kind: 'github', repo: 'test/Fudan-exams', provenance: [] }] }));
  const result = await discoverSources({ root, client: { getJson: () => { throw new Error('Must not request'); } }, options: { provider: 'brave', offline: true }, log: () => {} });
  assert.equal(result.report.attempted, 0);
  assert.equal(result.sources.length, 1);
});

test('invalid budgets and unknown providers fail before requests', async t => {
  const root = await fixture(t);
  for (const options of [{ maxQueries: 0 }, { maxQueries: 51 }, { maxResults: 21 }, { provider: 'unknown' }]) {
    await assert.rejects(discoverSources({ root, client: {}, options, log: () => {} }));
  }
});

test('completed fresh queries are not repeatedly searched and a weaker snippet keeps prior evidence', async t => {
  const root = await fixture(t);
  let count = 0;
  const client = { getJson: async () => ({ items: [{ html_url: 'https://github.com/test/fdu-collection', full_name: 'test/fdu-collection', description: count++ === 0 ? '复旦实分析试卷' : '' }], total_count: 1 }) };
  const options = { course: '实分析', maxQueries: 5 };
  const first = await discoverSources({ root, client, options, log: () => {} });
  assert.equal(first.report.attempted, 2);
  assert.equal(first.sources.length, 1);
  const second = await discoverSources({ root, client, options, log: () => {} });
  assert.equal(second.report.attempted, 0);
  assert.equal(second.report.exhausted, true);
  assert.equal(count, 2);
  assert.equal(second.candidates[0].kind, 'github');
});

test('standalone projects remain candidates and explicit exams rank ahead of note collections', async t => {
  const root = await fixture(t);
  const result = await discoverSources({ root, client: { getJson: async () => ({ items: [
    { html_url: 'https://github.com/test/FDU-Lecture-Notes', full_name: 'test/FDU-Lecture-Notes', description: '复旦课程学习笔记汇总' },
    { html_url: 'https://github.com/HuayuSha/RISC-V_PIPELINE', full_name: 'HuayuSha/RISC-V_PIPELINE', description: '复旦计算机组成结构课程项目5级流水线CPU' },
    { html_url: 'https://github.com/test/Fudan-final-project', full_name: 'test/Fudan-final-project', description: 'Fudan final project for a computer course' },
    { html_url: 'https://github.com/test/FDU-finals', full_name: 'test/FDU-finals', description: '复旦历年试卷和考试答案' },
    { html_url: 'https://github.com/test/FDU-projects-and-exams', full_name: 'test/FDU-projects-and-exams', description: '复旦课程项目与期末真题' }
  ], total_count: 5 }) }, options: { maxQueries: 1 }, log: () => {} });
  assert.deepEqual(result.sources.map(s => s.repo), ['test/FDU-finals', 'test/FDU-projects-and-exams', 'test/FDU-Lecture-Notes']);
  assert.equal(result.candidates.find(c => c.repo === 'HuayuSha/RISC-V_PIPELINE').kind, 'candidate');
  assert.equal(result.candidates.find(c => c.repo === 'test/Fudan-final-project').kind, 'candidate');
});

test('already registered search sources do not use the next source budget', async t => {
  const root = await fixture(t);
  await writeFile(join(root, 'data/search-sources.json'), JSON.stringify([{ url: 'https://github.com/test/FDU-old-exams', repo: 'test/FDU-old-exams' }]));
  const result = await discoverSources({ root, client: { getJson: async () => ({ items: [
    { html_url: 'https://github.com/test/FDU-old-exams', full_name: 'test/FDU-old-exams', description: '复旦考试资料' },
    { html_url: 'https://github.com/test/FDU-new-exams', full_name: 'test/FDU-new-exams', description: '复旦考试资料' }
  ], total_count: 2 }) }, options: { maxQueries: 1, maxSources: 1 }, log: () => {} });
  assert.equal(result.sources[0].repo, 'test/FDU-new-exams');
});
