import { HOMEWORK, LAB, MATERIAL_KINDS, NOTES, PAPER, QUESTIONS, SLIDES, TALK, materialOf } from './words.js';

// Notes, homework, labs and courseware kept in a repository. A file that says so
// in its name is one material. A folder of them is one material too, opened as a
// folder: thirty entries called 「Lecture 3」 help nobody.
const DOCUMENT = /\.(?:pdf|docx?|pptx?|md|txt|html?|tex|ipynb)$/i;
const READABLE = /\.(?:pdf|docx?|pptx?|md|txt)$/i;
const NAMED = new RegExp(NOTES, 'i');
const PAPER_NAME = new RegExp(PAPER, 'i');
const ENGLISH_PAPER = /(?<![a-z])(?:exams?|mid[-_ ]?terms?|finals?)(?![a-z])/i;
const LAB_NAME = new RegExp(LAB, 'i');
const TALK_NAME = new RegExp(TALK, 'i');
const EXPLICIT = new RegExp(`${QUESTIONS}|回忆`); // 「真题整理」 holds papers
const FOLDERS = [
  ['notes', /笔记|复习|攻略|讲义|开卷|知识点?整理|^(?:[a-z]+[-_ ])?notes?$/i],
  ['lab', new RegExp(`${LAB}|^(?:项目|(?:空白)?报告)$`, 'i')],
  ['homework', new RegExp(`${HOMEWORK}|答案|解答|^(?:solutions?|ans|answers?)$`, 'i')],
  ['slides', new RegExp(SLIDES, 'i')],
];
const PAPERS = /真题|试[卷题]|考卷|[历往]年|模拟卷|小测|测验|quiz|期[中末](?:考试|答案|$)|^(?:past[-_ ]?)?(?:exams?|finals?|mid[-_ ]?term|final[-_ ]exam)$/i;
// Programs, a student's talk, and whatever a build leaves behind.
const SKIPPED = /^\.|^(?:node_modules|vendor|agents?|skills?|presentations?)$|(?<![a-z])pre$/i;
const BOOKS = /教材|参考书|^(?:text)?books?$|^references?$/i;
// A published book put online is somebody else's work for sale, not course material.
const BOOK = /z-?lib|1lib|(?:第\s*[一二三四五六七八九十\d]+\s*版|扫描版|\bedition\b|出版社)/i;
const STUDENT_ID = /(?<!\d)[12]\d[1-9]\d{8}(?!\d)/;
const TOLD = /\.(?:pdf|docx?|pptx?)$/i; // a loose text file is a remark unless its name says more
// From how many files on a folder is one entry. Notes are read one by one; the
// parts of a homework are not. Files that merely lie together need more.
const FEW = { notes: 4, lab: 3, homework: 3, slides: 3 };
const MANY = 8;
const SERIES = /^(?:第\s*[一二三四五六七八九十\d]+\s*[章讲次]|(?:chapter|chap|ch|lecture|lec|homework|hw|assignment|labs?|project|pj|作业|习题课|实验)\s*[-_ .]?[\d一二三四五六七八九十]+)/i;

const nameOf = path => path.split('/').at(-1);
const kindOfFolder = name => PAPERS.test(name) ? undefined : FOLDERS.find(([, pattern]) => pattern.test(name))?.[0];
const isBook = name => /z-?lib|1lib/i.test(name) || (BOOK.test(name) && !/答案|解答/.test(name));

/**
 * The materials among `files`: `{ kind, entry }` for a file, `{ kind, folder, count }` for a folder.
 * `marks` holds patterns from sources.json, by kind, for paths whose names do not tell.
 * `courseOf(dirs)` gives `{ depth, lab }`: how many folders lead to the course, whose name
 * says nothing about the kind, and whether the course itself is a laboratory course.
 */
export function findMaterials(files, { marks = {}, courseOf = () => ({ depth: 0 }) } = {}) {
  const marked = MATERIAL_KINDS.filter(kind => marks[kind]).map(kind => [kind, new RegExp(marks[kind], 'i')]);
  const found = [], folders = new Map(), loose = new Map(), members = new Set();
  const put = (groups, key, kind, entry) => {
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ kind, entry });
  };
  for (const entry of files) {
    if (entry.type !== 'blob' || entry.size === 0) continue;
    const dirs = entry.path.split('/');
    const name = dirs.pop();
    if (/^(?:readme|license|contributing|~\$)|^\./i.test(name) || dirs.some(dir => SKIPPED.test(dir)) || EXPLICIT.test(name) || TALK_NAME.test(name) || isBook(name)) continue;
    let mark, kind;
    for (const [marks, pattern] of marked) {
      const match = !mark && entry.path.match(pattern);
      if (match) [kind, mark] = [marks, entry.path.slice(0, match.index + match[0].length).replace(/\/$/, '')];
    }
    const note = NAMED.test(name);
    // 「期末习题课」 goes over exercises before the exam.
    if (!note && !/习题课/.test(name) && mark !== entry.path && (PAPER_NAME.test(name) || (!mark && ENGLISH_PAPER.test(name) && !LAB_NAME.test(name)))) continue;
    const { depth, lab } = courseOf(dirs);
    const at = dirs.findIndex((dir, index) => index >= depth && kindOfFolder(dir));
    if (dirs.findLastIndex(dir => PAPERS.test(dir)) > at && (at >= 0 || !note)) continue;
    let folder = '';
    const inNotes = at >= 0 && kindOfFolder(dirs[at]) === 'notes';
    if (mark && mark !== entry.path) folder = mark;
    // Review material stays by itself wherever it lies; a text file in a lab is part of the lab.
    else if (note && !inNotes && (TOLD.test(name) || !(lab || (at >= 0 && kindOfFolder(dirs[at]) === 'lab')))) kind ??= 'notes';
    else if (!mark && lab && !inNotes) [folder, kind] = [dirs.slice(0, depth).join('/') || '.', 'lab'];
    else if (!mark && at >= 0) [folder, kind] = [dirs.slice(0, at + 1).join('/'), kindOfFolder(dirs[at])];
    // The programs in a lab are the material; elsewhere only documents are.
    if (folder) { if (kind === 'lab' || DOCUMENT.test(name)) put(folders, `${kind} ${folder}`, kind, entry); continue; }
    kind ??= materialOf(name);
    if (kind && READABLE.test(name)) kind === 'notes' || mark ? put(loose, entry.path, kind, entry) : put(loose, dirs.join('/') || '.', kind, entry);
  }
  const single = ({ kind, entry }) => {
    const name = nameOf(entry.path);
    if (READABLE.test(name) && (TOLD.test(name) || kind === 'notes' || materialOf(name) === kind) && !STUDENT_ID.test(entry.path)) found.push({ kind, entry });
    members.add(entry.path);
  };
  const together = new Map();
  const whole = (folder, items) => together.set(folder, [...(together.get(folder) || []), ...items]);
  // lab1, lab2 and lab3 of one course are one entry, the folder they are in.
  const siblings = new Map();
  for (const [key, items] of folders) {
    const folder = key.slice(key.indexOf(' ') + 1), { kind } = items[0];
    const parent = folder.split('/').slice(0, -1);
    const group = folder !== '.' && kind !== 'notes' && courseOf(parent).known !== false ? `${kind} ${parent.join('/') || '.'}` : `${key}/`;
    if (!siblings.has(group)) siblings.set(group, []);
    siblings.get(group).push([folder, items]);
  }
  for (const [group, list] of siblings) {
    for (const [folder, items] of list) {
      if (list.length >= 3) whole(group.slice(group.indexOf(' ') + 1), items);
      else if (items.length >= FEW[items[0].kind]) whole(folder, items);
      else items.forEach(single);
    }
  }
  for (const [folder, items] of loose) {
    // Chapters one to seven are one set of slides, also when other files lie beside them.
    const dirs = folder === '.' ? [] : folder.split('/');
    const series = items.filter(({ entry }) => SERIES.test(nameOf(entry.path)));
    const set = items.length >= (dirs.length > courseOf(dirs).depth ? FEW.slides : MANY) ? items : series.length >= FEW.slides ? series : [];
    items.filter(item => !set.includes(item)).forEach(single);
    if (set.length && !BOOKS.test(nameOf(folder))) whole(folder, set); // beside scanned books: not worth a link
  }
  for (const [folder, items] of together) {
    for (const { entry } of items) members.add(entry.path);
    // Handed in by a student: the folder may be listed, a name and number may not.
    if (STUDENT_ID.test(folder)) continue;
    // Several kinds side by side share one link, named after the larger part.
    const count = kind => items.filter(item => item.kind === kind && READABLE.test(item.entry.path)).length;
    const kinds = MATERIAL_KINDS.filter(kind => items.some(item => item.kind === kind)).sort((a, b) => count(b) - count(a));
    found.push({ kind: kinds[0], kinds, folder: folder === '.' ? '' : folder, count: items.length });
  }
  return { found, members };
}

/** The path that names the course: a folder called 「复习笔记」 or 「作业」 does not. */
export function coursePath({ entry, folder }, depth = 0) {
  const parts = (entry ? entry.path : `${folder}/x`).split('/');
  return [...parts.slice(0, -1).filter((dir, index) => index < depth || !kindOfFolder(dir)), parts.at(-1)].join('/');
}

const SUFFIX = { notes: '笔记', lab: '实验', homework: '作业和习题', slides: '课件' };

/** `label` names the repository, for a record that is all of it. */
export function folderTitle({ kind, kinds = [kind], folder, count }, label = '') {
  const name = nameOf(folder).replace(/^[A-Z]{4}\d{5,6}h?(?:\.\d+)?[-_\s]*/, '') || (folder ? '' : label);
  const title = kinds.length === 1 && name && kindOfFolder(name) ? name : `${name} ${kinds.map(kind => SUFFIX[kind]).join('、')}`.trim();
  return kinds.includes('lab') ? title : // programs and data: their number says nothing
    `${title}（${count} 个文件）`;
}
