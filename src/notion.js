import { NOTES, PAPER } from './words.js';

// A public Notion database, read as its own web page reads it, without an account.
// One row is a course with one teacher; the row's page holds files, photos or
// remembered questions. Attachment addresses expire, so links go to the page,
// at the block where the file is.
const NAMED = new RegExp(`${PAPER}|回忆|样卷|mid[-_ ]?term|final|[AB]\\s*卷|(?<!\\d)20\\d{2}(?!\\d)`, 'i');
const NOTED = new RegExp(NOTES, 'i');
const FILE = /\.(?:pdf|docx?|pptx?|zip|rar)$/i;
const IMAGE = /\.(?:png|jpe?g|webp)$/i;
const TEXT = /^(?:text|quote|callout|toggle|equation|code|(?:sub_){0,2}header|(?:numbered|bulleted)_list)$/;
const STUDENT_ID = /(?<!\d)\d{11}(?!\d)/;
const PRIVATE = /来自树洞/; // copied from a forum that needs an account

const plain = property => (property || []).map(part => part[0]).join('').trim();
const value = item => item?.value?.value ?? item?.value;
const bare = id => id.replaceAll('-', '');
const dashed = id => bare(id).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

function questionsTitle(blocks) {
  const short = blocks.map(block => block.text.replace(/[（(].*?[）)]/g, '')).filter(text => text.length <= 24);
  const dated = short.filter(text => /^(?:20\d{2}(?!\d)|\d{2}\s*[年春秋])[^？?]*$/.test(text));
  const date = dated.length === 1 ? dated[0].replace(/[：:。]+$|(?:考题|试题)?回忆(?:试题|简?版)?/g, '').trim() : '';
  const part = ['期中', '期末'].filter(word => short.some(text => text.includes(word)));
  return `${date}${part.length === 1 && !date.includes(part[0]) ? ` ${part[0]}` : ''}${/试卷/.test(date) ? '' : ' 考题回忆'}`.trim();
}

/** Whether a file on this page is by its teacher: not if several share the page or the name says whose it is. */
const oneTeacher = (teacher, title) => !/[、,，/;；]/.test(teacher) && !/班|老师/.test(title);

/** The materials on one row's page. */
export function rowMaterials(blocks) {
  const texts = blocks.filter(block => TEXT.test(block.type)).map(block => ({ id: block.id, text: plain(block.properties?.title) }));
  if (texts.some(block => PRIVATE.test(block.text))) return [];
  const files = [];
  const seen = new Set();
  let photos = 0;
  for (const block of blocks) {
    if (!['file', 'pdf', 'image', 'embed'].includes(block.type)) continue;
    const name = plain(block.properties?.title);
    const image = block.type === 'image' || IMAGE.test(name);
    if (image) photos++;
    if (!(NAMED.test(name) || NOTED.test(name)) || STUDENT_ID.test(name)) continue;
    if (/\.[a-z]\w{1,3}$/i.test(name) && !FILE.test(name) && !IMAGE.test(name)) continue;
    const key = `${name}|${plain(block.properties?.size)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    files.push({ blockId: block.id, title: name.replace(/\.(?:zip|rar)$/i, '（压缩包）'), hint: image ? 'partial' : 'exam', key });
  }
  // A note beside the files is often only a remark; alone it is the material.
  const length = texts.map(block => block.text.replace(/https?:\/\/\S+/g, '')).filter(text => !/^来源/.test(text)).join('').length;
  if (length >= (files.length ? 200 : 60)) files.push({ title: questionsTitle(texts), hint: 'recollection' });
  if (!files.length && photos) files.push({ title: '试卷照片', hint: 'partial' });
  return files;
}

export async function collectNotion(source, client) {
  const site = new URL(source.url).origin;
  const api = `${site}/api/v3/`;
  await client.assertAllowed?.(api);
  const pageBlocks = async pageId => {
    const blocks = new Map(), views = new Map();
    let cursor = { stack: [] };
    for (let chunkNumber = 0; chunkNumber < 10; chunkNumber++) {
      const chunk = await client.postJson(`${api}loadPageChunk`, { pageId, limit: 100, cursor, chunkNumber, verticalColumns: false });
      for (const [id, block] of Object.entries(chunk.recordMap?.block || {})) blocks.set(id, value(block));
      for (const [id, view] of Object.entries(chunk.recordMap?.collection_view || {})) views.set(id, value(view));
      cursor = chunk.cursor;
      if (!cursor?.stack?.length) break;
    }
    return { blocks: [...blocks.values()].filter(block => block && block.alive !== false && block.id !== pageId), views };
  };
  const rootId = dashed(new URL(source.url).pathname.match(/([\da-f]{32})$/i)[1]);
  const root = await pageBlocks(rootId);
  const database = root.blocks.find(block => /^collection_view/.test(block.type));
  if (!database) throw new Error('The Notion page no longer holds a database');
  const pointer = database.format?.collection_pointer;
  const collectionId = database.collection_id || pointer?.id;
  const spaceId = database.space_id || pointer?.spaceId;
  let rows = [], schema = {};
  // A view may be filtered; the longest one is the whole table.
  for (const viewId of database.view_ids) {
    const result = await client.postJson(`${api}queryCollection`, {
      source: { type: 'collection', id: collectionId, spaceId }, collectionView: { id: viewId, spaceId },
      loader: { reducers: { collection_group_results: { type: 'results', limit: 3000 } }, sort: [], searchQuery: '', userTimeZone: 'Asia/Shanghai' },
    });
    const ids = result.result?.reducerResults?.collection_group_results?.blockIds || [];
    if (ids.length <= rows.length) continue;
    schema = value(Object.values(result.recordMap?.collection || {})[0])?.schema || schema;
    rows = ids.map(id => value(result.recordMap.block[id])).filter(Boolean);
  }
  const titleKey = Object.keys(schema).find(key => schema[key].type === 'title') || 'title';
  const teacherKey = Object.keys(schema).find(key => /教师|老师/.test(schema[key].name));
  const entries = rows.map(row => ({
    id: row.id,
    // 「概率论与数理统计 (1)」 is a copied row, 「Python程序设计2分」 names the credits.
    course: plain(row.properties?.[titleKey]).replace(/^[^\p{L}]+/u, '').replace(/\s*\(\d+\)$|\d+分$/, '').trim(),
    teacher: teacherKey ? plain(row.properties?.[teacherKey]).replace(/[（(].*?[）)]/g, '').replace(/等$/, '') : '',
  })).filter(entry => entry.course);
  const names = [...new Set(entries.map(entry => entry.course))].filter(name => name.length >= 4).sort((a, b) => b.length - a.length);
  const candidates = [];
  const seen = new Set();
  const stats = { rowsSeen: rows.length, warnings: [] };
  for (const entry of entries) {
    let materials;
    try { materials = rowMaterials((await pageBlocks(entry.id)).blocks); }
    catch (error) { stats.warnings.push(`${entry.course}: ${error.message}`); continue; }
    for (const { blockId, title, hint, key } of materials) {
      // A file kept on another course's page still says which course it is from.
      const course = title.includes(entry.course) ? entry.course : names.find(name => title.includes(name)) || entry.course;
      const identity = `${course}|${key || `${entry.teacher}|${title}`}`;
      if (seen.has(identity)) continue;
      seen.add(identity);
      candidates.push({
        sourceId: source.id, title, courseRaw: course, materialHint: hint,
        ...(entry.teacher && course === entry.course && (!blockId || oneTeacher(entry.teacher, title)) ? { teacherRaw: entry.teacher } : {}),
        pageUrl: `${site}/${bare(entry.id)}${blockId ? `#${bare(blockId)}` : ''}`,
      });
    }
  }
  if (entries.length && stats.warnings.length === entries.length) throw new Error(stats.warnings[0]);
  if (!candidates.length) stats.warnings.push('No materials found; the database may have changed.');
  stats.candidateCount = candidates.length;
  return { candidates, discovered: [], stats };
}
