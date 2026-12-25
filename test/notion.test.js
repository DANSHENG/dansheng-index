import test from 'node:test';
import assert from 'node:assert/strict';
import { collectSource } from '../src/adapters.js';
import { rowMaterials } from '../src/notion.js';
import { normalizeCandidate, mergeRecords } from '../src/normalize.js';

let next = 0;
const block = (type, title, extra = {}) => ({ id: `block-${++next}`, type, properties: { title: [[title]], ...extra } });
const long = '第一题论述现代化理论，第二题比较两种制度的异同并举例。'.repeat(4);

test('exam files are kept, other files and names with a student number are not', () => {
  const found = rowMaterials([
    block('file', '2023期末.pdf'), block('file', '2023期末.pdf'), block('pdf', '期中真题.zip'),
    block('file', '课件.pdf'), block('file', '期中习题课.pdf'), block('file', '通知.pdf'), block('file', '2023期末 23300000000.pdf'), block('file', '2023期末.mp4'), block('file', '复习提纲.docx'),
  ]);
  assert.deepEqual(found.map(item => [item.title, item.hint]), [['2023期末.pdf', 'exam'], ['期中真题（压缩包）', 'exam'], ['课件.pdf', 'slides'], ['期中习题课.pdf', 'homework'], ['复习提纲.docx', 'notes']]);
});

test('remembered questions stand alone, short remarks beside a file do not', () => {
  assert.deepEqual(rowMaterials([block('text', '2023年期末回忆'), block('text', long)]).map(item => [item.title, item.hint]), [['2023年期末 考题回忆', 'recollection']]);
  assert.deepEqual(rowMaterials([block('file', '2022期末.pdf'), block('text', '老师说和往年差不多')]).map(item => item.title), ['2022期末.pdf']);
  assert.equal(rowMaterials([block('text', '2008年金融危机后的世界格局？'), block('text', long)])[0].title, '考题回忆');
  assert.deepEqual(rowMaterials([block('image', '')]).map(item => [item.title, item.hint]), [['试卷照片', 'partial']]);
});

test('what somebody copied from the forum to a public page is read like the rest', () => {
  assert.deepEqual(rowMaterials([block('text', '来自树洞'), block('text', long), block('file', '2023期末.pdf')]).map(item => item.title), ['2023期末.pdf']);
});

test('a public database is read by row, and links lead to the block', async () => {
  const rootId = '0123456789abcdef0123456789abcdef';
  const rootDashed = '01234567-89ab-cdef-0123-456789abcdef';
  const row = (id, course, teacher) => ({ id, properties: { title: [[course]], tt: [[teacher]] } });
  const rows = [row('11111111-1111-1111-1111-111111111111', '🧮 概率论 (1)', '张三'), row('22222222-2222-2222-2222-222222222222', '宏观经济学', '李四、王五')];
  const file = (id, title) => ({ id, type: 'file', properties: { title: [[title]] } });
  const pages = {
    [rootDashed]: [{ id: 'db', type: 'collection_view_page', view_ids: ['v1', 'v2'], format: { collection_pointer: { id: 'c', spaceId: 's' } } }],
    [rows[0].id]: [file('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '2023期末.pdf'), file('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '2022期末.pdf')],
    [rows[1].id]: [file('cccccccc-cccc-cccc-cccc-cccccccccccc', '2021期末.pdf')],
  };
  const map = list => Object.fromEntries(list.map(item => [item.id, { value: { value: item } }]));
  const client = { async postJson(url, body) {
    if (url.endsWith('loadPageChunk')) return { recordMap: { block: map(pages[body.pageId]) }, cursor: { stack: [] } };
    const shown = body.collectionView.id === 'v1' ? rows.slice(0, 1) : rows; // v1 is filtered
    return {
      result: { reducerResults: { collection_group_results: { blockIds: shown.map(item => item.id) } } },
      recordMap: { block: map(shown), collection: { c: { value: { value: { schema: { title: { type: 'title', name: '课程' }, tt: { type: 'text', name: '任课教师' } } } } } } },
    };
  } };
  const { candidates } = await collectSource({ id: 'n', kind: 'notion', url: `https://x.notion.site/${rootId}` }, client);
  assert.deepEqual(candidates.map(item => [item.courseRaw, item.title, item.teacherRaw]), [
    ['概率论', '2023期末.pdf', '张三'], ['概率论', '2022期末.pdf', '张三'], ['宏观经济学', '2021期末.pdf', undefined],
  ]);
  assert.equal(candidates[0].pageUrl, `https://x.notion.site/${'1'.repeat(32)}#${'a'.repeat(32)}`);
  // Two files on one page must not merge into one record.
  assert.equal(mergeRecords(candidates.map(normalizeCandidate)).length, 3);
});
