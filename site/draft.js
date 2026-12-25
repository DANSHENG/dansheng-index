// What a submission is, without the page: used by submit.js, by src/submission.js and by the tests.
import { EXAM, KIND, SEMESTER, fold } from './search.js';

export const REPO = 'https://github.com/DANSHENG/dansheng-index';

/** The fields of .github/ISSUE_TEMPLATE/submit.yml, in its order: `[id, label]`. */
export const FIELDS = [['course', '课程'], ['kind', '类型'], ['when', '年份和学期'], ['exam', '考试'], ['teacher', '教师'], ['link', '公开链接'], ['content', '正文'], ['files', '附件']];

// Nobody's number or address belongs on a public page.
const PRIVATE = [
  [/(?<!\d|\d\.)\d{17}[\dXx](?!\d)/, '身份证号'],
  [/(?<!\d|\d\.)[12]\d{10}(?!\d)/, '学号或手机号'],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/, '邮箱'],
];

/** The kinds of personal information found in a text. */
export function privateIn(text) {
  const bare = String(text ?? '').replace(/https?:\/\/[^\s)>\]]+/g, ' '); // numbers in addresses are not people
  return PRIVATE.filter(([pattern]) => pattern.test(bare)).map(([, name]) => name);
}

const key = (labels, value) => Object.keys(labels).find(id => labels[id] === value || id === value);

/** 「2025 秋」, 「2025-2026 秋」 or 「2025」; null when it cannot be read. */
export function readWhen(value) {
  const text = String(value ?? '').trim();
  if (!text) return {};
  const [, year, next, term] = text.match(/^((?:19|20)\d{2})(?:\s*[-–—~]\s*((?:19|20)?\d{2}))?\s*(?:学?年)?\s*(春|秋|暑期|夏)?(?:季?学期|季)?$/) || [];
  if (!year || (next && Number(next.slice(-2)) !== (Number(year) + 1) % 100)) return null;
  const semester = term && key(SEMESTER, term === '夏' ? '暑期' : term);
  // The spring of 2025-2026 is in 2026, as everywhere in the index.
  return { year: Number(year) + (next && semester && semester !== 'autumn' ? 1 : 0), academicYear: next ? `${year}-${Number(year) + 1}` : undefined, semester };
}

/** 「2025 秋 期末回忆题」: the title its place in the index is worked out from. */
export function titleOf({ when, exam, kind }, count = 0) {
  const { year, academicYear, semester } = readWhen(when) || {};
  const time = [academicYear ?? year, SEMESTER[semester]].filter(Boolean).join(' ');
  return [time, `${EXAM[key(EXAM, exam)] ?? ''}${KIND[key(KIND, kind)] ?? '资料'}`, count > 1 ? `（${count} 个文件）` : ''].filter(Boolean).join(' ').replace(' （', '（');
}

/** What has to be put right before it can be sent. */
export function problems(draft) {
  const found = [];
  const course = String(draft.course ?? '').trim();
  if (!course) found.push('还没有填课程');
  else if (course.length > 60 || /[\n<>]/.test(course)) found.push('课程名太长或者有特殊字符');
  if (!key(KIND, draft.kind)) found.push(`类型要从这些里选：${Object.values(KIND).join('、')}`);
  const when = readWhen(draft.when);
  if (!when || when.year > new Date().getFullYear() + 1) found.push('年份写成「2025 秋」或「2025」，不知道就空着');
  if (draft.exam && !key(EXAM, draft.exam)) found.push('考试写「期中」或「期末」，不是考试就空着');
  if (draft.link && !/^https:\/\/[^\s/]+\.[^\s/]+\S*$/.test(draft.link)) found.push('链接要以 https:// 开头，只填一个');
  if (!draft.content?.trim() && !draft.link && !draft.files?.length) found.push('正文、链接和文件至少要有一样');
  const names = (draft.files || []).map(file => file.name ?? file).join('\n');
  for (const kind of privateIn([draft.course, draft.teacher, draft.content, names].join('\n'))) found.push(`内容或文件名里好像有${kind}，请删掉`);
  return found;
}

/** What the index already has that may be the same thing. */
export function similar(exams, draft) {
  const course = fold(draft.course);
  if (!course) return [];
  const { year } = readWhen(draft.when) || {};
  const exam = key(EXAM, draft.exam);
  return exams.filter(item => fold(item.course) === course && (!year || item.year === year) && (!exam || item.exam === exam));
}

// GitHub refuses longer addresses.
const MAX_URL = 7000;

/** The address of the filled-in form; `paste` when the text is too long for an address. */
export function issueUrl(draft) {
  const make = content => {
    const query = new URLSearchParams({ template: 'submit.yml', title: `[投稿] ${draft.course} ${titleOf(draft)}` });
    for (const [id] of FIELDS) if (id !== 'files' && id !== 'content' && draft[id]) query.set(id, draft[id]);
    if (content) query.set('content', content);
    return `${REPO}/issues/new?${query}`;
  };
  const whole = make(draft.content?.trim());
  return whole.length <= MAX_URL ? { url: whole, paste: false } : { url: make('（正文已复制，请在这里粘贴）'), paste: true };
}

/** The name git gives a file, which is how the index knows two copies are the same. */
export async function blobSha(bytes) {
  const head = new TextEncoder().encode(`blob ${bytes.byteLength}\0`);
  const all = new Uint8Array(head.length + bytes.byteLength);
  all.set(head);
  all.set(new Uint8Array(bytes), head.length);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', all))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
