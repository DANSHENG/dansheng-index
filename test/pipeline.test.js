import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { updateIndex, parseArgs, verificationQueue, preserveAccess } from '../src/cli.js';
import { parseTargets } from '../src/storage.js';

test('target list retains repeated initials and expands multiple courses', () => {
  assert.deepEqual(parseTargets('wy — 数学分析B、概率论与数理统计\nwy — 数学模型'), [
    { course: '数学分析B', teacherInitials: 'wy' }, { course: '概率论与数理统计', teacherInitials: 'wy' }, { course: '数学模型', teacherInitials: 'wy' }
  ]);
});

test('updating twice is idempotent and source failure retains successful data', async t => {
  const root = await mkdtemp(join(tmpdir(), 'fdu-pipeline-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'sources.json'), JSON.stringify([{ id: 'test', label: 'Test', kind: 'github', repo: 'a/b', url: 'https://github.com/a/b' }]));
  await writeFile(join(root, 'targets.txt'), 'lxh — 大学物理B上');
  const candidate = { sourceId: 'test', title: 'lxh2022大物B(上)期中+答案.pdf', courseRaw: '大学物理B（上）', pageUrl: 'https://github.com/a/b/blob/main/exam.pdf', fileUrl: 'https://example.org/exam.pdf', blobSha: 'abc123', size: 1000 };
  const args = { root, client: { metrics: {} }, log: () => {}, collector: async () => ({ candidates: [candidate], discovered: [], stats: {} }) };
  const first = await updateIndex(args);
  const second = await updateIndex(args);
  assert.equal(first.records.length, 1);
  assert.equal(second.report.added, 0);
  assert.deepEqual(second.records.map(r => r.id), first.records.map(r => r.id));
  const offline = await updateIndex({ ...args, options: { offline: true } });
  assert.equal(offline.sourceStatuses[0].status, 'cached');
  assert.equal(offline.sourceStatuses[0].lastSuccessAt, second.sourceStatuses[0].lastSuccessAt);
  assert.equal(offline.sourceStatuses[0].checkedAt, second.sourceStatuses[0].checkedAt);
  assert.ok(offline.sourceStatuses[0].rebuiltAt);
  const failed = await updateIndex({ ...args, collector: async () => { throw new Error('fixture network failure'); } });
  assert.equal(failed.records.length, 1);
  assert.equal(failed.sourceStatuses[0].status, 'error');
  assert.equal(failed.sourceStatuses[0].retainedPrevious, true);
  assert.equal('coverage' in failed, false);
  assert.match(await readFile(join(root, 'data/exams.json'), 'utf8'), /lxh2022/);
});

test('bounded verification selects different sources and invalidates changed file access', () => {
  const make = (sourceId, n) => ({ sourceId, fileUrl: `https://example.org/${sourceId}/${n}.pdf`, blobSha: 'v1', access: { status: 'accessible', checkedAt: '2026-01-01' } });
  const previous = [{ origins: [make('a', 1), make('a', 2), make('b', 1)] }];
  assert.deepEqual(verificationQueue(previous).slice(0, 2).map(o => o.sourceId), ['a', 'b']);
  const changed = [{ origins: [{ ...make('a', 1), blobSha: 'v2', access: { status: 'unchecked' } }] }];
  assert.equal(preserveAccess(changed, previous)[0].origins[0].access.status, 'unchecked');
});

test('CLI rejects unknown options and invalid verification limits', () => {
  assert.throws(() => parseArgs(['verify', '--limit', '-1']));
  assert.throws(() => parseArgs(['update', '--unknown']));
  assert.deepEqual(parseArgs(['verify', '--limit', '3', '--source', 'a,b']), { command: 'verify', limit: 3, sourceIds: ['a', 'b'] });
});

test('redirected repository aliases are not counted as an independent source', async t => {
  const root = await mkdtemp(join(tmpdir(), 'fdu-alias-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'sources.json'), JSON.stringify([
    { id: 'canonical', label: 'Current', kind: 'github', repo: 'owner/current', url: 'https://github.com/owner/current' },
    { id: 'old', label: 'Old', kind: 'github', repo: 'owner/old', url: 'https://github.com/owner/old' }
  ]));
  await writeFile(join(root, 'targets.txt'), 'lxh — 大学物理B上');
  const data = await updateIndex({ root, client: { metrics: {} }, log: () => {}, collector: async source => ({
    candidates: [{ sourceId: source.id, title: '2022期中试卷.pdf', courseRaw: '大学物理B上', pageUrl: 'https://github.com/owner/current/blob/main/exam.pdf', fileUrl: 'https://example.org/exam.pdf' }],
    discovered: [], stats: { canonicalRepo: 'owner/current' }
  }) });
  assert.equal(data.records.length, 1);
  assert.equal(data.sourceStatuses.length, 1);
  assert.equal(data.report.aliases.old, 'canonical');
});

test('HTML crawl frontier persists between online passes without dropping prior papers', async t => {
  const root = await mkdtemp(join(tmpdir(), 'fdu-frontier-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'sources.json'), JSON.stringify([{ id: 'pages', kind: 'html', label: 'Pages', url: 'https://example.org', adapter: 'generic' }]));
  await writeFile(join(root, 'targets.txt'), 'lxh — 大学物理B上');
  const candidate = year => ({ sourceId: 'pages', title: `${year}期末试卷`, courseRaw: '大学物理B上', pageUrl: `https://example.org/${year}` });
  const base = { root, client: { metrics: {} }, log: () => {} };
  await updateIndex({ ...base, collector: async () => ({ candidates: [candidate(2021)], discovered: [], stats: { warnings: ['budget'] }, nextState: { fixture: 'resume' } }) });
  const last = await updateIndex({ ...base, collector: async (source, client, options) => {
    assert.deepEqual(options.crawlState, { fixture: 'resume' });
    return { candidates: [candidate(2021), candidate(2022)], discovered: [], stats: {}, nextState: null };
  } });
  assert.equal(last.records.length, 2);
  assert.equal(JSON.parse(await readFile(join(root, '.cache/crawl/pages.json'), 'utf8')), null);
});
