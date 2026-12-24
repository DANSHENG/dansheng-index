import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCandidate, normalizeCourse, mergeRecords, buildCoverage } from '../src/normalize.js';

const candidate = (overrides = {}) => ({
  sourceId: 'fixture', title: '2025期末试卷.pdf', courseRaw: '数据结构',
  pageUrl: 'https://github.com/example/repo/blob/main/exam.pdf',
  fileUrl: 'https://raw.githubusercontent.com/example/repo/main/exam.pdf',
  path: '数据结构/2025期末试卷.pdf', size: 1024, ...overrides,
});

test('the actual lxh filename is searchable without guessing the teacher name', () => {
  const record = normalizeCandidate(candidate({
    title: 'lxh2022大物B(上)期中+答案.pdf', courseRaw: '大学物理B（上）',
  }));
  assert.equal(record.course, '大学物理B上');
  assert.equal(record.year, 2022);
  assert.equal(record.examType, 'midterm');
  assert.equal(record.materialType, 'exam');
  assert.deepEqual(record.teacherInitials, ['lxh']);
  assert.deepEqual(record.teacherNames, []);
  assert.equal(record.origins[0].access.status, 'unchecked');
});

test('course aliases preserve levels, semesters, and department distinctions', () => {
  assert.equal(normalizeCourse('大学物理B（上）'), '大学物理B上');
  assert.equal(normalizeCourse('高数b（下）'), '高等数学B下');
  assert.equal(normalizeCourse('数学分析B'), '数学分析B');
  assert.equal(normalizeCourse('统计学基础Ⅰ 数理统计'), '统计学基础I:数理统计');
  assert.equal(normalizeCourse('算法设计与分析-COMP130011'), '算法设计与分析');
  assert.notEqual(normalizeCourse('数学分析A(数学系)'), normalizeCourse('数学分析B'));
  assert.notEqual(normalizeCourse('概率论(数学系)'), normalizeCourse('概率论与数理统计'));
  assert.notEqual(normalizeCourse('高等数学A（上）'), normalizeCourse('高等数学A（下）'));
});

test('a broad physics course is refined only by explicit title level and part', () => {
  assert.equal(normalizeCandidate(candidate({
    courseRaw: '大学物理', title: '2024大物B（下）期末试卷.pdf',
  })).course, '大学物理B下');
  assert.equal(normalizeCandidate(candidate({
    courseRaw: '大学物理', title: '2008大学物理(上)期末试卷.pdf',
  })).course, '大学物理上');
});

test('explicit title course level overrides a conflicting directory and retains evidence', () => {
  const record = normalizeCandidate(candidate({ title: '18年数学分析A(上)期末考试.pdf', courseRaw: '数学分析B' }));
  assert.equal(record.course, '数学分析A上');
  assert.equal(record.courseRaw, '数学分析B');
  assert.ok(record.evidence.some((entry) => entry.field === 'courseRaw' && entry.value === '数学分析B'));
  assert.equal(normalizeCandidate(candidate({ title: '高等数学期末A卷.pdf', courseRaw: '高等数学B下' })).course, '高等数学B下');
  assert.equal(normalizeCandidate(candidate({ title: '高等数学A卷期末试题.pdf', courseRaw: '高等数学B下' })).course, '高等数学B下');
  assert.equal(normalizeCandidate(candidate({ title: '大物下期末试卷.pdf', courseRaw: '大学物理B上' })).course, '大学物理B下');
});

test('answers, mock papers, recollections, and fragments remain distinct', () => {
  const cases = [
    ['2020期末试卷答案.docx', 'answer'],
    ['2020期末试卷及答案.docx', 'exam'],
    ['2022年秋离散数学期末试卷暨参考答案(B卷).pdf', 'exam'],
    ['2025期末回忆.pdf', 'recollection'],
    ['GEEC10072模拟卷.pdf', 'mock'],
    ['2018-2019高等代数II期末第六题及四种解法', 'partial'],
    ['2019 Midterm Exam Answer.pdf', 'answer'],
  ];
  for (const [title, expected] of cases) assert.equal(normalizeCandidate(candidate({ title })).materialType, expected, title);
});

test('explicit answer hints do not require an exam keyword or known date', () => {
  for (const title of ['解答', 'A卷', 'Solutions.pdf']) {
    const record = normalizeCandidate(candidate({ title, materialHint: 'answer', path: null }));
    assert.equal(record.materialType, 'answer', title);
    assert.equal(record.year, null);
  }
});

test('actual ICS mid-exam solution filenames are answers rather than extra exam papers', () => {
  const paper = normalizeCandidate(candidate({ title: 'ICS.2014.Mid.Exam.docx', courseRaw: '计算机系统基础' }));
  const solution = normalizeCandidate(candidate({ title: 'ICS.2014.Mid.Exam.Sol.docx', courseRaw: '计算机系统基础' }));
  assert.equal(paper.materialType, 'exam');
  assert.equal(solution.materialType, 'answer');
  assert.equal(paper.examType, 'midterm');
  assert.equal(solution.examType, 'midterm');
});

test('exam parent directories do not turn homework and slides into exam papers', () => {
  for (const title of ['Homework 1.pdf', 'Lecture notes.pdf', '期末复习资料.pdf', '期末考试要求.docx', '2025期末情况分析', 'README.md']) {
    assert.equal(normalizeCandidate(candidate({ title, path: `Homework & Exam/历年试卷/${title}` })), null, title);
  }
  assert.equal(normalizeCandidate(candidate({ title: '2009A卷.pdf', path: '大学物理/历年试卷/2009A卷.pdf' })).materialType, 'exam');
});

test('zero-length, executable, and unrelated admission materials are excluded', () => {
  assert.equal(normalizeCandidate(candidate({ size: 0 })), null);
  assert.equal(normalizeCandidate(candidate({ title: '期末工具.exe' })), null);
  assert.equal(normalizeCandidate(candidate({ title: '复旦考研数学真题.pdf' })), null);
  assert.equal(normalizeCandidate(candidate({ title: '入学教育考试题.pdf' })), null);
});

test('exam year comes from the title, never the web publication date', () => {
  const record = normalizeCandidate(candidate({
    title: '复旦大学高等数学C下2018期末考试试卷',
    context: '发布日期 2024/12/22 17:49:32', courseRaw: '高等数学C下',
  }));
  assert.equal(record.year, 2018);
  assert.equal(record.semester, null);
  assert.equal(record.academicYear, null);
});

test('download timestamps and extraction dates do not override short exam years', () => {
  const cases = [
    ['22程设期中-20231021-142725.pdf', 2022],
    ['22春-电路基础-期末考试(密码:dian314159)文档提取2023.04.20 19.31.pdf', 2022],
    ['期末试卷-20231021-142725.pdf', null],
    ['22期中考试-笔试wxf.pdf', 2022],
    ['14期末.pdf', 2014],
    ['21线代期中(有答案).pdf', 2021],
    ['22数分BI期末.pdf', 2022],
    ['10道期末试题.pdf', null],
    ['期末试卷(密码20231021).pdf', null],
  ];
  for (const [title, year] of cases) assert.equal(normalizeCandidate(candidate({ title })).year, year, title);
});

test('academic years retain their span and calendar year follows explicit semester', () => {
  const spring = normalizeCandidate(candidate({ title: '2024-2025学年第二学期期末试卷.pdf' }));
  assert.equal(spring.academicYear, '2024-2025');
  assert.equal(spring.year, 2025);
  assert.equal(spring.semester, 'spring');
  const autumn = normalizeCandidate(candidate({ title: '2024～2025学年第一学期期末试卷.pdf' }));
  assert.equal(autumn.academicYear, '2024-2025');
  assert.equal(autumn.year, 2024);
  assert.equal(autumn.semester, 'autumn');
  assert.equal(normalizeCandidate(candidate({ title: '21秋期中考试.pdf' })).year, 2021);
  assert.equal(normalizeCandidate(candidate({ title: '2009-2024历年试卷.pdf' })).year, null);
});

test('same initials are not expanded to or merged with an invented identity', () => {
  const first = normalizeCandidate(candidate({ title: 'zyq2023偏微分方程期末.pdf', courseRaw: '偏微分方程' }));
  const second = normalizeCandidate(candidate({ title: 'zyq2023面向对象程序设计期末.pdf', courseRaw: '面向对象程序设计' }));
  assert.deepEqual(first.teacherInitials, ['zyq']);
  assert.deepEqual(second.teacherInitials, ['zyq']);
  assert.deepEqual(first.teacherNames, []);
  assert.deepEqual(second.teacherNames, []);
  const named = normalizeCandidate(candidate({ title: '2025大物下期中胡光喜试卷和答案.pdf' }));
  assert.deepEqual(named.teacherNames, ['胡光喜']);
  assert.deepEqual(named.teacherInitials, ['hgx']);
});

test('explicit source teacher fields retain names and evidence', () => {
  const record = normalizeCandidate(candidate({ teacherRaw: '张楠、某位教师', courseRaw: '统计计算' }));
  assert.deepEqual(record.teacherNames, ['张楠', '某位教师']);
  assert.deepEqual(record.teacherInitials, ['zn']);
  assert.ok(record.evidence.some((entry) => entry.field === 'teacherNames' && entry.basis === 'explicit source teacher field'));
});

test('same Git blob deduplicates across repositories while retaining both origins', () => {
  const blobSha = 'a'.repeat(40);
  const a = normalizeCandidate(candidate({ blobSha }));
  const b = normalizeCandidate(candidate({ blobSha, sourceId: 'second', pageUrl: 'https://github.com/second/repo/blob/main/期末.pdf', fileUrl: 'https://raw.githubusercontent.com/second/repo/main/期末.pdf' }));
  const result = mergeRecords([a, b]);
  assert.equal(result.length, 1);
  assert.equal(result[0].origins.length, 2);
  assert.deepEqual(mergeRecords([b, a]), result);
  assert.deepEqual(mergeRecords(result), result);
});

test('FDU Sharing website and GitHub file deduplicate as known mirrors', () => {
  const a = normalizeCandidate(candidate({
    sourceId: 'github-sharing',
    pageUrl: 'https://github.com/victkk/FDU-Sharing/blob/master/public/resources/大学物理/2025期末试卷.pdf',
    fileUrl: 'https://raw.githubusercontent.com/victkk/FDU-Sharing/master/public/resources/大学物理/2025期末试卷.pdf',
  }));
  const b = normalizeCandidate(candidate({
    sourceId: 'sharing-site', pageUrl: 'https://fdu-sharing.vercel.app/courses/daxuewuli',
    fileUrl: 'https://fdu-sharing.vercel.app/resources/大学物理/2025期末试卷.pdf',
  }));
  assert.equal(mergeRecords([a, b]).length, 1);
  assert.equal(mergeRecords([a, b])[0].origins.length, 2);
});

test('same course page and similar names do not merge distinct attachments', () => {
  const sharedPage = 'https://example.org/courses/math';
  const a = normalizeCandidate(candidate({ pageUrl: sharedPage, fileUrl: 'https://example.org/exams/2025a.pdf' }));
  const b = normalizeCandidate(candidate({ pageUrl: sharedPage, fileUrl: 'https://example.org/exams/2025b.pdf' }));
  assert.equal(mergeRecords([a, b]).length, 2);
});

test('conflicting metadata survives deduplication as provenance evidence', () => {
  const blobSha = 'b'.repeat(40);
  const a = normalizeCandidate(candidate({ blobSha, title: '2024期末试卷.pdf' }));
  const b = normalizeCandidate(candidate({ blobSha, title: '2025期末试卷.pdf', sourceId: 'other' }));
  const merged = mergeRecords([a, b])[0];
  assert.ok(merged.evidence.some((entry) => entry.field === 'year' && Array.isArray(entry.value) && entry.value.includes(2024) && entry.value.includes(2025)));
});

test('coverage distinguishes matching teacher, unknown teacher, and missing course', () => {
  const exams = [
    normalizeCandidate(candidate({ title: 'lxh2022大物B(上)期中+答案.pdf', courseRaw: '大学物理B（上）' })),
    normalizeCandidate(candidate({ title: '2025期末回忆.pdf', courseRaw: '统计计算' })),
    normalizeCandidate(candidate({ title: '2025期末答案.pdf', courseRaw: '泛函分析' })),
  ];
  const targets = [
    { course: '大学物理B上', teacherInitials: 'lxh' },
    { course: '统计计算', teacherInitials: 'zn' },
    { course: '泛函分析', teacherInitials: 'wk' },
  ];
  assert.deepEqual(buildCoverage(exams, targets).map((row) => row.status), ['matched', 'course_only', 'missing']);
});

test('missing metadata stays unknown and unsafe links are not exported', () => {
  const record = normalizeCandidate(candidate({ title: '期末试卷.pdf', courseRaw: null, pageUrl: 'javascript:alert(1)', fileUrl: 'file:///C:/secret.pdf' }));
  assert.equal(record.course, '未确定课程');
  assert.equal(record.year, null);
  assert.equal(record.origins[0].pageUrl, null);
  assert.equal(record.origins[0].fileUrl, null);
});

test('scan groups retain page assets without exposing non-http links', () => {
  const record = normalizeCandidate(candidate({
    title: '2025期末扫描图组', fileUrl: null, materialHint: 'partial', mediaType: 'scan_group',
    assets: [{ url: 'https://example.org/1.jpg', path: '1.jpg' }, { url: 'javascript:alert(1)', path: '2.jpg' }],
  }));
  assert.equal(record.materialType, 'partial');
  assert.equal(record.mediaType, 'scan_group');
  assert.equal(record.origins[0].assets.length, 1);
  assert.equal(record.origins[0].assets[0].path, '1.jpg');
});
