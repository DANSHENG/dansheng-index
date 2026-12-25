import { HOMEWORK, PAPER } from './words.js';

// fdmathpage.com draws its pages from JSON. A course is a tree of pages; papers
// sit under a page called 「试卷: 课程」 or are named as papers themselves. Notes
// are one page, 「讲义: 课程」, with or without chapters under it, and so are exercises.
const CONTAINER = /^试[卷题]\s*[:：]\s*/;
const NAMED = new RegExp(PAPER);
const NOTE = /^[^:：]*(?:笔记|讲义|提纲|注疏|集注)|\b(?:notes?|review)\b/i;
const EXERCISES = new RegExp(HOMEWORK, 'i');
const ADMISSION = /夏令营|转专业|博资考|英才班/; // entrance tests, not course exams
const MIN_TEXT = 100; // a page that only lists its children has no text of its own

const text = page => String(page.tex || '').replace(/^---\n[\s\S]*?\n---\n/, '').trim();

function papers(course, documents) {
  const pages = documents.filter(page => !page.archived);
  const byId = new Map(pages.map(page => [page.id, page]));
  const parents = new Set(pages.map(page => page.parent_id));
  const found = [];
  for (const page of pages) {
    const line = [page];
    for (let next = byId.get(page.parent_id); next && !line.includes(next); next = byId.get(next.parent_id)) line.push(next);
    const container = line.find(item => CONTAINER.test(item.title));
    if (!container && !NAMED.test(page.title)) continue;
    if ((page === container && parents.has(page.id)) || text(page).length < MIN_TEXT) continue;
    const section = container?.title || '';
    const honours = /[(（]H[)）]/;
    const group = section.match(/[(（]([^()（）]*班)[)）]/)?.[1];
    found.push({
      page,
      title: (page === container ? `${course} 试卷` : page.title) + (group && !page.title.includes(group) ? `（${group}）` : ''),
      courseRaw: honours.test(section) && !honours.test(course) ? `${course}(H)` : course,
    });
  }
  return found;
}

/** Pages of notes or exercises; the chapters below one belong to it. */
function materials(documents, isKind) {
  const pages = documents.filter(page => !page.archived);
  const byId = new Map(pages.map(page => [page.id, page]));
  const parents = new Set(pages.map(page => page.parent_id));
  const isOne = page => isKind(page.title) && !NAMED.test(page.title) && !CONTAINER.test(page.title);
  return pages.filter(page => {
    if (!isOne(page) || (!parents.has(page.id) && text(page).length < MIN_TEXT)) return false;
    const seen = new Set([page]);
    for (let next = byId.get(page.parent_id); next && !seen.has(next); next = byId.get(next.parent_id)) {
      if (isOne(next) || CONTAINER.test(next.title)) return false;
      seen.add(next);
    }
    return true;
  });
}

export async function collectFdmath(source, client) {
  const api = new URL('/api/', source.url).href;
  await client.assertAllowed?.(api);
  const state = await client.getJson(`${api}state`);
  if (!Array.isArray(state.courses)) throw new Error('Unexpected course list');
  const courses = state.courses.filter(course => !course.archived && !ADMISSION.test(course.title));
  const candidates = [];
  const stats = { coursesSeen: courses.length, pagesSeen: 0, warnings: [] };
  for (const course of courses) {
    try {
      const { documents } = await client.getJson(`${api}courses/${encodeURIComponent(course.id)}`);
      stats.pagesSeen += documents.length;
      const name = course.title.trim();
      const found = [
        ...papers(name, documents).map(item => ({ ...item, materialHint: 'exam' })),
        ...materials(documents, title => NOTE.test(title)).map(page => ({ page, title: page.title, courseRaw: name, materialHint: 'notes' })),
        ...materials(documents, title => EXERCISES.test(title) && !NOTE.test(title)).map(page => ({ page, title: page.title, courseRaw: name, materialHint: 'homework' })),
      ];
      for (const { page, title, courseRaw, materialHint } of found) {
        candidates.push({
          sourceId: source.id, title, courseRaw, materialHint,
          pageUrl: new URL(`/#/doc/${page.id}`, source.url).href,
          checkUrl: `${api}documents/${encodeURIComponent(page.id)}`,
        });
      }
    } catch (error) {
      stats.warnings.push(`${course.title}: ${error.message}`);
    }
  }
  if (courses.length && stats.warnings.length === courses.length) throw new Error(stats.warnings[0]);
  if (!candidates.length) stats.warnings.push('No papers found; the site may have changed.');
  stats.candidateCount = candidates.length;
  return { candidates, discovered: [], stats };
}
