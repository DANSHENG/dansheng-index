import test from 'node:test';
import assert from 'node:assert/strict';
import { collectSource } from '../src/adapters.js';
import { findMaterials, folderTitle } from '../src/materials.js';
import { normalizeCandidate, mergeRecords } from '../src/normalize.js';
import { buildFeed } from '../src/publish.js';

const blob = (path, sha = path) => ({ type: 'blob', path, sha, size: 100 });
const list = (paths, pattern) => findMaterials(paths.map(path => blob(path)), { marks: pattern && { notes: pattern } }).found.map(item => item.entry?.path ?? `${item.folder}/ ${item.count}`);

const kinds = (paths, options) => findMaterials(paths.map(path => blob(path)), options).found.map(item => [item.kinds?.join('+') ?? item.kind, item.entry?.path ?? `${item.folder}/`]);
const inCourse = dirs => ({ depth: dirs.length ? 1 : 0, known: dirs.length > 0, lab: /实验/.test(dirs[0] || '') });

test('materials are known by name; papers, talks, programs and published books are not among them', () => {
  assert.deepEqual(kinds([
    '微观经济学/重点整理.pdf', '微观经济学/第三次作业.pdf', '操作系统/Lab1 说明.pdf', '微观经济学/第一章.pdf',
    '微观经济学/2023期末试卷（开卷）.pdf', '微观经济学/真题整理.pdf', '微观经济学/第一章小测.pdf', '操作系统/final exam.pdf', '微观经济学/README.md',
    '微观经济学/作业展示.pptx', '操作系统/期末pre.pptx', '.claude/review.md',
    '操作系统/算法导论 课后习题 (Z-Library).pdf', '微观经济学/微观经济学 第八版 课件.pdf', '微观经济学/微观经济学 第八版 课后习题答案.pdf',
  ], { courseOf: inCourse }).sort((a, b) => a[1].localeCompare(b[1], 'en')), [
    ['homework', '微观经济学/微观经济学 第八版 课后习题答案.pdf'], ['notes', '微观经济学/重点整理.pdf'], ['homework', '微观经济学/第三次作业.pdf'],
    ['slides', '微观经济学/第一章.pdf'], ['lab', '操作系统/Lab1 说明.pdf'],
  ].sort((a, b) => a[1].localeCompare(b[1], 'en')));
});

test('review material stays by itself wherever it lies, except in a lab', () => {
  assert.deepEqual(kinds(['微观经济学/作业/知识点.pdf', '操作系统/课件/总复习.pptx', '操作系统/lab2/note.md']), [['notes', '微观经济学/作业/知识点.pdf'], ['notes', '操作系统/课件/总复习.pptx']]);
});

test('a folder is one material, a few files are listed, papers inside stay papers', () => {
  assert.deepEqual(list(['经济史/复习笔记/1.pdf', '经济史/复习笔记/2.pdf', '经济史/复习笔记/图/3.pdf', '经济史/复习笔记/4.md', '经济史/复习笔记/2023期末.pdf', '经济史/复习笔记/真题/2022.pdf']), ['经济史/复习笔记/ 4']);
  assert.deepEqual(list(['经济史/笔记/9月24日.pdf', '经济史/笔记/源码.tex']), ['经济史/笔记/9月24日.pdf']);
  assert.deepEqual(list(['经济史/作业/1.pdf', '经济史/作业/2.pdf', '经济史/作业/3.pdf', '经济史/历年试题与练习/1.pdf']), ['经济史/作业/ 3']);
});

test('numbered folders and files of one course are one entry, other loose files need more', () => {
  const options = { courseOf: inCourse };
  assert.deepEqual(kinds(['操作系统/lab1/main.c', '操作系统/lab2/main.c', '操作系统/lab3/main.c'], options), [['lab', '操作系统/']]);
  assert.deepEqual(kinds(['操作系统/lab1/main.c', '操作系统/lab1/run.c', '操作系统/lab1/说明.pdf'], options), [['lab', '操作系统/lab1/']]);
  assert.deepEqual(kinds(['操作系统/第一章 绪论.ppt', '操作系统/第二章 进程.ppt', '操作系统/第三章 内存.ppt', '操作系统/补充习题.pdf'], options), [['homework', '操作系统/补充习题.pdf'], ['slides', '操作系统/']]);
  assert.deepEqual(kinds(['操作系统/甲习题.pdf', '操作系统/乙习题.pdf', '操作系统/丙习题.pdf'], options).length, 3);
  const mixed = findMaterials(['a习题', 'b习题', 'c习题', 'd习题', 'e习题', 'f课件', 'g课件', 'h课件'].map(name => blob(`操作系统/${name}.pdf`)), options).found;
  assert.deepEqual(mixed.map(item => folderTitle(item)), ['操作系统 作业和习题、课件（8 个文件）']);
});

test('a laboratory course is one entry, its programs included', () => {
  assert.deepEqual(kinds(['基础物理实验/示波器/数据.txt', '基础物理实验/分光计.pdf', '基础物理实验/x.docx', '基础物理实验/期末复习.pdf'], { courseOf: inCourse }), [['notes', '基础物理实验/期末复习.pdf'], ['lab', '基础物理实验/']]);
});

test('names and numbers of students are not listed', () => {
  assert.deepEqual(kinds(['操作系统/23300000000 张三 第三次作业.pdf', '操作系统/23300000000/实验/1.c', '操作系统/23300000000/实验/2.c', '操作系统/23300000000/实验/3.c']), []);
});

test('folder titles leave out course codes and name a whole repository', () => {
  assert.equal(folderTitle({ kind: 'slides', folder: '数据库/课件', count: 9 }), '课件（9 个文件）');
  assert.equal(folderTitle({ kind: 'homework', folder: 'a/COMP130176.01', count: 6 }), '作业和习题（6 个文件）');
  assert.equal(folderTitle({ kind: 'lab', folder: '', count: 30 }, '操作系统 2022 秋'), '操作系统 2022 秋 实验');
});

test('sources.json can mark folders and files whose names do not tell', () => {
  assert.deepEqual(list(['人工智能/1 搜索.ipynb', '人工智能/2 搜索.ipynb', '人工智能/3 搜索.ipynb', '人工智能/人工智能.md', '计算机视觉/计算机视觉.md', '人工智能/2023期末.pdf'], '^[^/]+/').sort(), ['人工智能/ 4', '计算机视觉/计算机视觉.md'].sort());
  assert.deepEqual(list(['期中开卷.md', '其他.md'], '^[^/]*开卷[^/]*$'), ['期中开卷.md']);
  // The folder is the path up to the end of the match, wherever the match begins.
  assert.deepEqual(kinds(['资料/植物/1.pdf', '资料/植物/2.pdf', '资料/植物/3.pdf'], { marks: { slides: '/植物/' } }), [['slides', '资料/植物/']]);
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

test('a whole site can be one entry, notes unless its type says otherwise', async () => {
  const { candidates: [lab] } = await collectSource({ id: 'os', label: '操作系统 2022 秋实验', kind: 'page', type: 'lab', course: '操作系统', url: 'https://github.com/a/os' }, {});
  assert.deepEqual([normalizeCandidate(lab).materialType, normalizeCandidate(lab).course], ['lab', '操作系统']);
  const source = { id: 'guide', label: '新生指南', kind: 'page', course: '攻略与指南', url: 'https://example.org/guide/' };
  const { candidates } = await collectSource(source, {});
  const { exams } = buildFeed({ generatedAt: '2026-01-01T00:00:00Z', records: candidates.map(normalizeCandidate), sourceStatuses: [source] });
  assert.deepEqual(exams.map(({ id, ...exam }) => exam), [{
    course: '攻略与指南', title: '新生指南', year: undefined, academicYear: undefined, semester: undefined, exam: undefined,
    kind: 'notes', teachers: undefined, initials: undefined,
    links: [{ source: 'guide', page: 'https://example.org/guide/', file: undefined, format: undefined, size: undefined, archive: undefined, entry: undefined, scans: undefined, login: undefined }],
  }]);
});
