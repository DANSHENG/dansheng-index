import { appendFile, readFile } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { atomicWrite, readJson } from './storage.js';
import { FIELDS, blobSha, problems, similar, titleOf } from '../site/draft.js';
import { KIND } from '../site/search.js';
import { normalizeCourse } from './normalize.js';

// Submissions come as issues written with .github/ISSUE_TEMPLATE/submit.yml.
// Everything in them is somebody else's text: it is only ever read as data.

const LIST = 'lists/community.json';
export const MARK = '<!-- submission-check -->';

/** The answers of an issue form. The text may hold headings of its own, so what follows it is looked for from the end. */
export function parseForm(body) {
  const text = `\n${String(body ?? '').replace(/\r\n?/g, '\n')}\n`;
  const heading = label => `\n### ${label}\n`;
  const spots = [];
  let from = 0;
  const free = FIELDS.findIndex(([id]) => id === 'content');
  FIELDS.forEach(([id, label], index) => {
    const at = index <= free ? text.indexOf(heading(label), from) : text.lastIndexOf(heading(label));
    if (at < from) return;
    spots.push({ id, at, start: at + heading(label).length });
    from = at + 1;
  });
  const end = text.lastIndexOf(heading('确认'));
  const fields = {};
  spots.forEach(({ id, start }, index) => {
    const stop = spots[index + 1]?.at ?? (end > start ? end : text.length);
    const value = text.slice(start, stop).trim();
    fields[id] = value === '_No response_' ? '' : value;
  });
  fields.files = attachments(`${fields.files ?? ''}\n${fields.content ?? ''}`);
  return fields;
}

/** Files GitHub keeps for the issue. */
export function attachments(text) {
  const found = new Map();
  for (const [, name, url] of text.matchAll(/!?\[([^\]\n]*)\]\((https:\/\/github\.com\/user-attachments\/(?:files|assets)\/[\w./%()-]+?)\)/g)) found.set(url, { name: name || url.split('/').at(-1), url });
  for (const [, url] of text.matchAll(/<img\b[^>]*\bsrc="(https:\/\/github\.com\/user-attachments\/assets\/[\w-]+)"/g)) found.set(url, { name: '图片', url });
  return [...found.values()];
}

/** Its line in lists/community.json: fixed when it is accepted, so a later edit of the issue changes nothing. */
export function itemOf(fields, issue) {
  const { files } = fields;
  const kind = Object.keys(KIND).find(id => KIND[id] === fields.kind);
  // A single file is linked itself; anything else is read on the issue's page.
  const file = files.length === 1 && !fields.content?.replace(/!?\[[^\]]*\]\([^)]*\)/g, '').trim() ? files[0].url : undefined;
  return {
    issue: issue.number, title: titleOf(fields, files.length), course: normalizeCourse(fields.course),
    url: fields.link && !files.length && !fields.content?.trim() ? fields.link : issue.html_url,
    ...(file ? { file } : {}), type: kind, ...(fields.teacher ? { teacher: fields.teacher } : {}),
  };
}

// Text from a submission, written so that it cannot mention people or make links.
const plain = text => `\`${String(text).replace(/[`\s]+/g, ' ').trim()}\``;

/** What the reviewer and the author are told. */
export function report(fields, { exams = [], copies = [] } = {}) {
  const wrong = problems(fields);
  const lines = [MARK];
  if (wrong.length) lines.push('还差一点，直接编辑这个 Issue 就行，改完会重新检查：', '', ...wrong.map(line => `- ${line}`));
  else lines.push(`检查通过，等待人工审核。收录后显示为：${plain(normalizeCourse(fields.course))}，${titleOf(fields, fields.files.length)}。`);
  if (copies.length) lines.push('', '这些文件索引里已经有了：', '', ...copies.map(({ name, exam }) => `- ${plain(name)}：${plain(exam.course)}，${plain(exam.title)}`));
  const near = similar(exams, { ...fields, course: normalizeCourse(fields.course) });
  if (near.length && !wrong.length) lines.push('', `<details><summary>这门课相近的资料有 ${near.length} 份</summary>`, '', ...near.slice(0, 10).map(exam => `- [${plain(exam.title.replace(/[[\]]/g, ''))}](${exam.links[0].page ?? exam.links[0].file ?? exam.links[0].archive})`), '', '</details>');
  return { ok: !wrong.length, text: lines.join('\n') };
}

/** Puts an accepted submission in the list, or takes a withdrawn one out. */
export function withItem(list, number, item) {
  return [...list.filter(entry => entry.issue !== number), ...(item ? [item] : [])].sort((a, b) => (a.issue ?? 0) - (b.issue ?? 0));
}

const MAX_FILE = 30e6;

async function copiesOf(files, records) {
  const known = new Map(records.flatMap(record => record.origins.filter(o => o.blobSha).map(o => [o.blobSha, record])));
  const found = [];
  for (const file of files.slice(0, 20)) {
    try {
      const response = await fetch(file.url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok || Number(response.headers.get('content-length')) > MAX_FILE) continue;
      const exam = known.get(await blobSha(await response.arrayBuffer()));
      if (exam) found.push({ name: file.name, exam });
    } catch { /* The reviewer can still open it. */ }
  }
  return found;
}

/** `check` writes the comment, `accept` and `withdraw` change the list. The issue is read from the event file. */
export async function main([command] = process.argv.slice(2)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const { issue } = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const output = values => appendFile(process.env.GITHUB_OUTPUT, Object.entries(values).map(([name, value]) => `${name}=${value}\n`).join(''));
  const fields = parseForm(issue.body);
  if (command === 'withdraw') {
    const list = await readJson(join(root, LIST), []);
    await atomicWrite(join(root, LIST), `${JSON.stringify(withItem(list, issue.number), null, 2)}\n`);
    return;
  }
  const dataset = await readJson(join(root, 'data/exams.json'), { records: [] });
  const { buildFeed } = await import('./publish.js');
  const result = report(fields, { exams: buildFeed({ ...dataset, sourceStatuses: [] }).exams, copies: await copiesOf(fields.files, dataset.records) });
  await atomicWrite(join(root, '.cache/comment.md'), result.text);
  await output({ ok: result.ok });
  if (command !== 'accept' || !result.ok) return;
  const list = await readJson(join(root, LIST), []);
  await atomicWrite(join(root, LIST), `${JSON.stringify(withItem(list, issue.number, itemOf(fields, issue)), null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
