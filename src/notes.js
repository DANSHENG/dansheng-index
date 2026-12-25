import { NOTES, PAPER, QUESTIONS } from './words.js';

// Notes, review material and guides kept in a repository. A file that says so in
// its name is one material. A folder of notes is one material too, opened as a
// folder: thirty entries called 「Lecture 3」 help nobody.
const DOCUMENT = /\.(?:pdf|docx?|pptx?|md|txt|html?|tex|ipynb)$/i;
const READABLE = /\.(?:pdf|docx?|pptx?|md|txt)$/i;
const NAMED = new RegExp(NOTES, 'i');
const PAPER_NAME = new RegExp(PAPER);
const EXPLICIT = new RegExp(`${QUESTIONS}|回忆`); // 「真题整理」 holds papers
const FOLDER = /笔记|复习|攻略|讲义|开卷|知识点?整理|^(?:[a-z]+[-_ ])?notes?$/i;
const PAPERS = /真题|试[卷题]|考卷|[历往]年|模拟卷|^(?:exams?|finals?|mid[-_ ]?term)$/i;
// Homework, projects, courseware and textbooks are not notes, whatever is in them.
const OTHER = /^\.|^(?:projects?|pj\d*|labs?[-_ ]?\d*|assignments?|homeworks?|hw\d*|solutions?|src|scripts|tests?|node_modules|agents?|skills?)$|教材|参考书|课件|slides|^(?:.*ppt.*|作业|实验|实验报告|项目|.*答案)$/i;
const FEW = 4;

const nameOf = path => path.split('/').at(-1);

/**
 * The notes among `files`: `{ entry }` for a file, `{ folder, count }` for a folder.
 * `pattern`, from sources.json, marks folders or files whose names do not tell.
 */
export function findNotes(files, pattern) {
  const marked = pattern && new RegExp(pattern, 'i');
  const found = [], groups = new Map(), members = new Set();
  for (const entry of files) {
    if (entry.type !== 'blob' || entry.size === 0 || !DOCUMENT.test(entry.path)) continue;
    const dirs = entry.path.split('/');
    const name = dirs.pop();
    if (/^(?:readme|license|contributing|~\$)/i.test(name) || dirs.some(dir => OTHER.test(dir))) continue;
    if (EXPLICIT.test(name)) continue;
    const mark = entry.path.match(marked ?? /$^/)?.[0].replace(/\/$/, '');
    if (PAPER_NAME.test(name) && !NAMED.test(name) && mark !== entry.path) continue;
    const at = dirs.findIndex(dir => FOLDER.test(dir));
    if (dirs.findLastIndex(dir => PAPERS.test(dir)) > (at < 0 ? Infinity : at)) continue;
    const folder = mark && mark !== entry.path ? mark : at < 0 ? '' : dirs.slice(0, at + 1).join('/');
    if (folder) {
      if (!groups.has(folder)) groups.set(folder, []);
      groups.get(folder).push(entry);
    } else if (READABLE.test(name) && (mark || NAMED.test(name))) found.push({ entry });
  }
  for (const [folder, entries] of groups) {
    if (entries.length < FEW) found.push(...entries.filter(entry => READABLE.test(entry.path)).map(entry => ({ entry })));
    else {
      found.push({ folder, count: entries.length });
      for (const entry of entries) members.add(entry.path);
    }
  }
  for (const { entry } of found) if (entry) members.add(entry.path);
  return { found, members };
}

/** The path that names the course: a folder called 「复习笔记」 does not. */
export function coursePath({ entry, folder }) {
  const path = entry ? entry.path : `${folder}/x`;
  const parts = path.split('/');
  return [...parts.slice(0, -1).filter(dir => !FOLDER.test(dir)), parts.at(-1)].join('/');
}

export const folderTitle = (folder, count) => `${nameOf(folder)}${FOLDER.test(nameOf(folder)) ? '' : ' 笔记'}（${count} 个文件）`;
