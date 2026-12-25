// Search and labels, without the page: also run by the tests.

export const EXAM = { midterm: '期中', final: '期末' };
export const KIND = { exam: '试卷', answer: '答案', recollection: '回忆题', mock: '模拟卷', partial: '片段', notes: '笔记', homework: '作业习题', lab: '实验', slides: '课件' };
export const SEMESTER = { spring: '春', summer: '暑期', autumn: '秋' };

/** Course names written differently: full-width letters, brackets, spaces. */
export function fold(text) {
  return String(text ?? '').normalize('NFKC').toLowerCase().replace(/[\s()《》:：·]/g, '');
}

// What students type, and the names it stands for.
const SHORT = [
  ['大物', '大学物理'], ['高数', '高等数学'], ['数分', '数学分析'], ['高代', '高等代数'], ['线代', '线性代数'],
  ['概统', '概率论与数理统计'], ['毛概', '毛泽东思想'], ['习概', '习近平新时代'], ['马原', '马克思主义基本原理'],
  ['近代史', '近现代史'], ['普化', '普通化学'], ['程设', '程序设计'], ['微经', '微观经济学'], ['离散', '集合与图论'],
  ['计组', '计算机组成'], ['oop', '面向对象程序设计'],
];

function haystack(exam) {
  return fold([exam.course, exam.title, exam.year, exam.academicYear, EXAM[exam.exam], KIND[exam.kind],
    ...(exam.teachers || []), ...(exam.initials || [])].join(' '));
}

/** Exams that contain every word of the query and match the filters. */
export function find(exams, { q = '', course = '', exam = '', kind = '', year = '' } = {}) {
  const words = q.trim().split(/\s+/).map(fold).filter(Boolean)
    .map(word => [word, ...SHORT.filter(([short]) => word.includes(short)).map(([short, full]) => word.replace(short, full))]);
  return exams.filter(item => {
    if (course && item.course !== course) return false;
    if (exam && item.exam !== exam) return false;
    if (kind && item.kind !== kind) return false;
    if (year && String(item.year ?? '') !== year) return false;
    if (!words.length) return true;
    const text = haystack(item);
    return words.every(spellings => spellings.some(word => text.includes(word)));
  });
}

/** `[course, count]`, most materials first. */
export function courses(exams) {
  const counts = new Map();
  for (const { course } of exams) counts.set(course, (counts.get(course) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'));
}

// Papers come before everything else a course left behind.
const AFTER = ['notes', 'homework', 'lab', 'slides'];

/** Papers first, then by kind; newest first, undated ones last. */
export function inOrder(a, b) {
  return AFTER.indexOf(a.kind) - AFTER.indexOf(b.kind) || (b.year ?? 0) - (a.year ?? 0) || a.title.localeCompare(b.title, 'zh-CN', { numeric: true });
}

export function details(exam) {
  const when = exam.academicYear ? `${exam.academicYear} 学年` : exam.year ? `${exam.year} 年` : AFTER.includes(exam.kind) ? '' : '年份不详'; // a folder of homework has no year to miss
  const teachers = exam.teachers || (exam.initials || []).map(value => value.toUpperCase());
  const { format, scans, size, login } = exam.links[0];
  const file = scans ? `扫描件 ${scans.length} 页` : format?.toUpperCase();
  return [when + (SEMESTER[exam.semester] ? ` ${SEMESTER[exam.semester]}` : ''), EXAM[exam.exam], KIND[exam.kind], teachers.join('、'),
    file && size >= 1e6 ? `${file} ${(size / 1e6).toFixed(1)} MB` : file, login && `需登录${login}`].filter(Boolean).join(' · ');
}
