import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { FIELDS, blobSha, issueUrl, privateIn, problems, readWhen, similar, titleOf } from '../site/draft.js';
import { inline, nextLine, parse } from '../site/markdown.js';
import { KIND } from '../site/search.js';
import { attachments, itemOf, parseForm, report, withItem } from '../src/submission.js';
import { gitBlobSha } from '../src/archive.js';
import { normalizeCandidate } from '../src/normalize.js';
import { collectSource } from '../src/adapters.js';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const draft = (extra = {}) => ({ course: '线性代数', kind: '回忆题', when: '2025 秋', exam: '期末', teacher: '', link: '', content: '1. 求特征值', files: [], ...extra });
const form = answers => FIELDS.map(([id, label]) => `### ${label}\n\n${answers[id] || '_No response_'}`).join('\n\n') + '\n\n### 确认\n\n- [x] 这是我写的';
const issue = { number: 7, html_url: 'https://github.com/DANSHENG/dansheng-index/issues/7' };

test('the issue form asks for the fields that are read back, and names every kind', async () => {
  const template = await read('.github/ISSUE_TEMPLATE/submit.yml');
  const asked = [...template.matchAll(/- type: (?:input|textarea)\n\s+id: (\w+)\n\s+attributes:\n\s+label: (.+)/g)].map(([, id, label]) => [id, label]);
  assert.deepEqual(asked, FIELDS);
  assert.ok([...template.match(/^name: (.+)$/m)[1]].length >= 3, 'GitHub refuses a form with a shorter name');
  for (const label of Object.values(KIND)) assert.ok(template.includes(label), label);
});

test('years and semesters are read and written the same way', () => {
  assert.deepEqual(readWhen('2025 秋'), { year: 2025, academicYear: undefined, semester: 'autumn' });
  assert.deepEqual(readWhen('2025-2026学年 春季学期'), { year: 2026, academicYear: '2025-2026', semester: 'spring' });
  assert.deepEqual(readWhen('2025-26'), { year: 2025, academicYear: '2025-2026', semester: undefined });
  assert.deepEqual(readWhen(''), {});
  for (const bad of ['去年', '2025-2027', '25秋', '2025 秋 <b>']) assert.equal(readWhen(bad), null, bad);
  assert.equal(titleOf(draft()), '2025 秋 期末回忆题');
  assert.equal(titleOf(draft({ when: '', exam: '', kind: '笔记' }), 3), '笔记（3 个文件）');
});

test('a draft is held back until it can be filed and holds nobody’s number', () => {
  assert.deepEqual(problems(draft()), []);
  assert.equal(problems(draft({ course: ' ', kind: '小说', when: '去年', exam: '月考', content: '' })).length, 5);
  assert.deepEqual(problems(draft({ content: '', files: [{ name: '23300240002_作业.pdf' }] })), ['内容或文件名里好像有学号或手机号，请删掉']);
  assert.deepEqual(privateIn('联系 13812345678 或 a.b@m.fudan.edu.cn'), ['学号或手机号', '邮箱']);
  for (const name of ['张三_23300240002.pdf', '作业-23300240002', 'a.23300240002']) assert.deepEqual(privateIn(name), ['学号或手机号'], name);
  assert.deepEqual(privateIn('答案 3.14159265358，见 https://example.org/23300240002/a'), []);
  for (const link of ['javascript:alert(1)', 'http://a.org/1', 'https://a.org/1 和另一个']) assert.deepEqual(problems(draft({ link })), ['链接要以 https:// 开头，只填一个']);
});

test('a long text is pasted instead of put in the address', () => {
  const short = issueUrl(draft());
  assert.equal(short.paste, false);
  const query = new URL(short.url).searchParams;
  assert.deepEqual([query.get('template'), query.get('course'), query.get('content')], ['submit.yml', '线性代数', '1. 求特征值']);
  const long = issueUrl(draft({ content: '题'.repeat(2000) }));
  assert.equal(long.paste, true);
  assert.ok(long.url.length < 8000);
});

test('an issue is read back, headings in the text included', () => {
  const content = '## 题目\n\n### 附件\n\n### 课程\n\n假的\n\n1. 证明';
  const fields = parseForm(form({ ...draft(), content, files: '[卷子.pdf](https://github.com/user-attachments/files/123/a.pdf)' }));
  assert.deepEqual([fields.course, fields.kind, fields.teacher, fields.content], ['线性代数', '回忆题', '', content]);
  assert.deepEqual(fields.files, [{ name: '卷子.pdf', url: 'https://github.com/user-attachments/files/123/a.pdf' }]);
  assert.deepEqual(attachments('[x](https://evil.example/a.pdf) <img width="1" src="https://github.com/user-attachments/assets/ab-1">').map(file => file.url), ['https://github.com/user-attachments/assets/ab-1']);
  assert.equal(parseForm('随便写的').course, undefined);
  assert.equal(report(parseForm('随便写的')).ok, false);
});

test('an accepted submission becomes one line, and leaves with its label', async () => {
  const file = 'https://github.com/user-attachments/files/123/a.pdf';
  const one = itemOf(parseForm(form({ ...draft({ course: '线代', kind: '试卷', content: '' }), files: `[a.pdf](${file})` })), issue);
  assert.deepEqual(one, { issue: 7, title: '2025 秋 期末试卷', course: '线性代数', url: issue.html_url, file, type: 'exam' });
  const text = itemOf(parseForm(form(draft({ teacher: '张三' }))), issue);
  assert.deepEqual([text.url, text.file, text.teacher], [issue.html_url, undefined, '张三']);
  assert.equal(itemOf(parseForm(form(draft({ content: '', link: 'https://example.org/a' }))), issue).url, 'https://example.org/a');
  const list = withItem(withItem([{ title: '手写的' }], 7, one), 7, text);
  assert.deepEqual(list.map(item => item.title), ['手写的', '2025 秋 期末回忆题']);
  assert.deepEqual(withItem(list, 7).map(item => item.title), ['手写的']);
  const record = normalizeCandidate({ sourceId: 'community', title: one.title, courseRaw: one.course, pageUrl: one.url, fileUrl: one.file, materialType: one.type });
  assert.deepEqual([record.year, record.semester, record.examType, record.materialType, record.origins[0].fileUrl], [2025, 'autumn', 'final', 'exam', file]);
});

test('the author is told what is missing, and the reviewer what is alike', () => {
  const exams = [{ course: '线性代数', title: '2025 期末', year: 2025, exam: 'final', links: [{ page: 'https://example.org/1' }] }, { course: '线性代数', title: '2024', year: 2024, links: [{}] }];
  assert.equal(similar(exams, draft()).length, 1);
  const good = report({ ...draft(), course: '线代' }, { exams });
  assert.ok(good.ok && good.text.includes('https://example.org/1') && !good.text.includes('2024'));
  assert.ok(report(draft({ course: '`@someone` [x](https://a.org)' })).text.includes('`@someone [x](https://a.org)`'));
  const bad = report(draft({ when: '去年' }), { exams });
  assert.ok(!bad.ok && bad.text.includes('- 年份写成'));
});

test('files have the fingerprint git gives them', async () => {
  const bytes = new TextEncoder().encode('复旦\n');
  assert.equal(await blobSha(bytes.buffer), gitBlobSha(Buffer.from(bytes)));
});

test('the preview knows common Markdown and makes no markup of its own', () => {
  assert.deepEqual(parse('## 题目\n\n1. 求 $x^2$\n2. **证明**\n   - 提示'), [
    ['h4', {}, '题目'],
    ['ol', { start: 1 }, ['li', {}, '求 ', ['code', { className: 'math' }, 'x^2']], ['li', {}, ['strong', {}, '证明'], ['ul', {}, ['li', {}, '提示']]]],
  ]);
  assert.deepEqual(parse('| a | b |\n| --- | --- |\n| 1 | 2 |')[0][2].slice(2), [['tr', {}, ['th', {}, 'a'], ['th', {}, 'b']], ['tr', {}, ['td', {}, '1'], ['td', {}, '2']]]);
  assert.deepEqual(parse('```\n<b>\n```'), [['pre', {}, ['code', {}, '<b>']]]);
  assert.deepEqual(inline('[点](javascript:alert(1)) <img src=x>'), ['[点](javascript:alert(1)) <img src=x>']);
  assert.deepEqual(inline('[点](https://a.org)'), [['a', { href: 'https://a.org' }, '点']]);
  // Text that opens something and never closes it still ends.
  for (const odd of ['```', '$$', '> ', '|', '- ', '#', '# ', '1.', '|\n|-|', '**', '\n\n']) assert.ok(Array.isArray(parse(odd)), odd);
  assert.deepEqual(nextLine('3. 题'), { insert: '\n4. ' });
  assert.deepEqual(nextLine('- '), { clear: true });
  assert.equal(nextLine('普通一行'), null);
});

test('every list in the repository is well formed and holds no student numbers', async () => {
  const sources = JSON.parse(await read('sources.json')).filter(source => source.kind === 'list');
  assert.deepEqual((await readdir(new URL('../lists/', import.meta.url))).map(name => `lists/${name}`).sort(), sources.map(source => source.items).sort());
  for (const source of sources) {
    const items = JSON.parse(await read(source.items));
    const seen = new Set();
    for (const item of items) {
      const where = `${source.items}: ${item.title}`;
      assert.ok(item.title?.trim() && item.course?.trim(), where);
      assert.ok(Object.hasOwn(KIND, item.type), where);
      for (const url of [item.url, ...(item.file ? [item.file] : [])]) assert.match(url, /^https:\/\/[^\s]+$/, where);
      assert.deepEqual(privateIn(`${item.title} ${item.course} ${item.teacher ?? ''}`), [], where);
      assert.ok(!seen.has(item.file ?? item.url), `${where}（重复）`);
      seen.add(item.file ?? item.url);
    }
    const { candidates } = await collectSource(source, {});
    assert.equal(candidates.map(normalizeCandidate).filter(Boolean).length, items.length, source.items);
  }
});
