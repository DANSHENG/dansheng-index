import test from 'node:test';
import assert from 'node:assert/strict';
import { collectSource } from '../src/adapters.js';
import { findNotes } from '../src/notes.js';
import { normalizeCandidate, mergeRecords } from '../src/normalize.js';
import { buildFeed } from '../src/publish.js';

const blob = (path, sha = path) => ({ type: 'blob', path, sha, size: 100 });
const list = (paths, pattern) => findNotes(paths.map(path => blob(path)), pattern).found.map(item => item.entry?.path ?? `${item.folder}/ ${item.count}`);

test('notes are known by name; papers, homework, courseware and textbooks are not notes', () => {
  assert.deepEqual(list([
    '微观经济学/重点整理.pdf', '微观经济学/期末复习.pdf', '操作系统/Review.pptx',
    '微观经济学/2023期末试卷（开卷）.pdf', '微观经济学/真题整理.pdf', '微观经济学/第一章.pdf', '微观经济学/README.md',
    '微观经济学/作业/知识点.pdf', '操作系统/lab2/note.md', '操作系统/课件/总复习.pptx', '操作系统/教材与参考书/复习指导.pdf', '.claude/review.md',
  ]), ['微观经济学/重点整理.pdf', '微观经济学/期末复习.pdf', '操作系统/Review.pptx']);
});

test('a folder of notes is one material, a few files are listed, papers inside stay papers', () => {
  assert.deepEqual(list(['经济史/复习笔记/1.pdf', '经济史/复习笔记/2.pdf', '经济史/复习笔记/图/3.pdf', '经济史/复习笔记/4.md', '经济史/复习笔记/2023期末.pdf', '经济史/复习笔记/真题/2022.pdf']), ['经济史/复习笔记/ 4']);
  assert.deepEqual(list(['经济史/笔记/9月24日.pdf', '经济史/笔记/源码.tex']), ['经济史/笔记/9月24日.pdf']);
});

test('sources.json can mark folders and files whose names do not tell', () => {
  assert.deepEqual(list(['人工智能/1 搜索.ipynb', '人工智能/2 搜索.ipynb', '人工智能/3 搜索.ipynb', '人工智能/人工智能.md', '计算机视觉/计算机视觉.md', '人工智能/2023期末.pdf'], '^[^/]+/'), ['人工智能/ 4', '计算机视觉/计算机视觉.md']);
  assert.deepEqual(list(['期中开卷.md', '其他.md'], '^[^/]*开卷[^/]*$'), ['期中开卷.md']);
});

test('note folders of a repository link to the newest folder and copies merge', async () => {
  const collect = async repo => {
    const api = `https://api.github.com/repos/${repo}`;
    const json = {
      [api]: { default_branch: 'main', full_name: repo }, [`${api}/commits/main`]: { sha: 'c1', commit: { tree: { sha: 't1' } } },
      [`${api}/git/trees/t1?recursive=1`]: { truncated: false, tree: [
        { type: 'tree', path: '数据库/笔记', sha: 'a'.repeat(40) },
        ...['1', '2', '3', '4'].map(name => blob(`数据库/笔记/${name}.md`)), blob('数据库/期末真题.pdf', 'b'.repeat(40)),
      ] },
    };
    const { candidates } = await collectSource({ id: repo.replace('/', '-'), kind: 'github', repo }, { getJson: async url => json[url], getText: async () => '' });
    return candidates.map(normalizeCandidate);
  };
  const first = await collect('a/x');
  assert.deepEqual(first.map(record => [record.materialType, record.course, record.title]), [['exam', '数据库', '期末真题.pdf'], ['notes', '数据库', '笔记(4 个文件)']]);
  assert.equal(first[1].origins[0].pageUrl, `https://github.com/a/x/tree/main/${encodeURIComponent('数据库')}/${encodeURIComponent('笔记')}`);
  assert.equal(mergeRecords([...first, ...await collect('b/y')]).length, 2);
});

test('a whole site can be one entry, and the feed says it is notes', async () => {
  const source = { id: 'guide', label: '新生指南', kind: 'page', course: '攻略与指南', url: 'https://example.org/guide/' };
  const { candidates } = await collectSource(source, {});
  const { exams } = buildFeed({ generatedAt: '2026-01-01T00:00:00Z', records: candidates.map(normalizeCandidate), sourceStatuses: [source] });
  assert.deepEqual(exams.map(({ id, ...exam }) => exam), [{
    course: '攻略与指南', title: '新生指南', year: undefined, academicYear: undefined, semester: undefined, exam: undefined,
    kind: 'notes', teachers: undefined, initials: undefined,
    links: [{ source: 'guide', page: 'https://example.org/guide/', file: undefined, format: undefined, size: undefined, archive: undefined, entry: undefined, scans: undefined }],
  }]);
});
