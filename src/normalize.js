import { createHash } from 'node:crypto';
import { MATERIAL_KINDS, NOTES, PAPER, QUESTIONS, TALK, materialOf } from './words.js';

const teacherNames = new Map(Object.entries({
  '冯辉': 'fh', '杨帆': 'yf', '胡光喜': 'hgx', '陆明': 'lm',
  '江如俊': 'jrj', '张云新': 'zyx', '侯燕曦': 'hyx', '王勤文': 'wqw',
  '朱雪宁': 'zxn', '张楠': 'zn', '周水庚': 'zsg', '付彦伟': 'fyw',
  '朱群喜': 'zqx', '庄吓海': 'zxh', '邵美悦': 'smy', '王勇': 'wy',
  '刘进': 'lj', '王雪平': 'wxp', '谢启鸿': 'xqh', '邱维元': 'qwy', '张巍': 'zw',
}));
const knownInitials = new Set((
  'lxh wjd dyx yj yjh fyw rrf hq hyx fjl fh lj hbb lz wjc wxm wh wxf whh wb zzx zy zxd ' +
  'zsg zyq yyj kq sxg sww yc yb zxh yjg zyx zgh zw zn zxc xsz yt qp zxy zqx zsl zxn llp ' +
  'lp lhq dk yzm yf yy lw lhx lzw lzg lhw jrj jc wlx swx wk wy wqw wzz wzq wj wyt wxp ' +
  'srg zjw gxz xtj hgx jyn czj yxp xy xh xqh xjs xxl zdh qwy smy zxq zzy khb rw lm llq ' +
  'ctb cx cm crh tj gxd mcx wym hzb hgg'
).split(' '));

const courseAliases = new Map(Object.entries({
  '数分A': '数学分析A', '数分B': '数学分析B',
  '高数A': '高等数学A', '高数B': '高等数学B', '高数C': '高等数学C',
  '高代': '高等代数', '线代': '线性代数', '线形代数': '线性代数', '复变': '复变函数', '概率论和数理统计': '概率论与数理统计',
  '大物': '大学物理', '普化A上': '普通化学A上', '普化A下': '普通化学A下',
  '毛概': '毛泽东思想和中国特色社会主义理论体系概论', '毛泽东思想概论': '毛泽东思想和中国特色社会主义理论体系概论',
  '习概': '习近平新时代中国特色社会主义思想概论', '近代史纲要': '中国近现代史纲要', '马原': '马克思主义基本原理',
  'python程序设计': 'Python程序设计', 'FET': '复旦大学英语水平测试(FET)',
  '统计学基础I数理统计': '统计学基础I:数理统计',
  '统计学基础II回归分析': '统计学基础II:回归分析',
  '楼分析': '数学分析(楼分析)', // what students call one 数学分析 course
  'ICS': '计算机系统基础(ICS)', '计算机系统基础': '计算机系统基础(ICS)',
}));

// UTF-8 punctuation once read as Latin-1: 「ï¼\x88上ï¼\x89」 is 「（上）」.
const repair = (value) => value.replace(/[\u00c2-\u00f4][\u0080-\u00bf]+/g, (run) => {
  const text = Buffer.from(run, 'latin1').toString('utf8');
  return text.includes('\ufffd') ? run : text;
});
const plain = (value) => repair(String(value ?? '')).normalize('NFKC').trim();
const digest = (value) => createHash('sha256').update(value).digest('hex').slice(0, 20);
const unique = (values) => [...new Set(values)];

export function normalizeCourse(value) {
  let name = plain(value)
    .replace(/^\d+[.\s、]+/, '')
    .replace(/[-_\s]+(?:CS|[A-Z]{4})\d{3,}h?(?:\.\d+)?(?:\b.*)?$/i, '')
    .replace(/(?<![a-z])\s+|\s+(?![a-z])/gi, '') // 「Essay Writing」 keeps its space
    .replace(/\(([上下])\)/g, '$1')
    .replace(/^大物/, '大学物理')
    .replace(/^高数/, '高等数学')
    .replace(/^数分/, '数学分析');
  name = name.replace(/(大学物理|高等数学|数学分析)([abc])/gi,
    (_, subject, level) => subject + level.toUpperCase());
  return (courseAliases.get(name) ?? name) || '未确定课程';
}

function courseFor(candidate, title) {
  const original = normalizeCourse(candidate.courseRaw);
  const expandedTitle = title.replace(/大学物理学/g, '大学物理').replace(/大物/g, '大学物理').replace(/高数/g, '高等数学')
    .replace(/数分/g, '数学分析');
  const specific = expandedTitle.match(/(大学物理|高等数学|数学分析)\s*([ABCabc](?!\s*卷)|)\s*[（(]?([上下]?)[）)]?/);
  if (specific) {
    const [, subject, level, part] = specific;
    const fromTitle = normalizeCourse(subject + level + part);
    const broad = new Set([subject, subject + level.toUpperCase()]);
    if (original === '未确定课程' || (broad.has(original) && fromTitle.length > original.length)) return fromTitle;
    const sourceParts = original.match(/^(大学物理|高等数学|数学分析)([ABC]?)([上下]?)$/);
    if (sourceParts?.[1] === subject && (level || part)) {
      return normalizeCourse(subject + (level || sourceParts[2]) + (part || sourceParts[3]));
    }
  }
  return original;
}

function classify(candidate, title) {
  const hint = candidate.materialHint;
  const path = plain(candidate.path);
  const parents = path.split(/[\\/]/).slice(0, -1).join('/');
  const examWord = new RegExp(`${PAPER}|midterm|final|\\bexams?\\b`, 'i');
  const parentExam = /([历往]年(?:试卷|真题|试题|考题|题|卷)|期[中末](?:试卷|试题)|(?:^|\/)(?:真题|试卷|试题|exams?)(?:\/|$))/i.test(parents);
  const about = /(教学大纲|课程介绍|成绩|情况分析|考试安排|考试要求|评分标准|\b(?:syllabus|readme)\b)/i;
  const other = /(课件|作业|实验报告|\b(?:slides?|homework|labs?|lecture|project)\b)/i;
  const explicitQuestions = new RegExp(`${QUESTIONS}|回忆|样题|模拟卷|exam(?:ination)?\\s*(?:paper|questions?)`, 'i').test(title);
  if (/(考研|自主招生|高考|入学教育|入学测试|安全测试)/.test(title + ' ' + candidate.courseRaw)) return null;
  // Program input and output of a machine test, not its questions.
  if (/_(?:input|output)$/i.test(title)) return null;
  // The blank form that a paper has to follow.
  if (/样张/.test(title) && !/答案/.test(title)) return null;
  if (MATERIAL_KINDS.includes(hint)) return hint;
  if (new RegExp(TALK, 'i').test(title) && !explicitQuestions) return null;
  if (!explicitQuestions) {
    if (about.test(title) && !/笔记|复习|知识点|攻略|答案/.test(title)) return null;
    if (other.test(title) && !/笔记|复习|知识点|攻略/.test(title)) return materialOf(title) ?? null;
    if (new RegExp(NOTES, 'i').test(title)) return 'notes';
    if (/题库|习题|练习/.test(title) && !examWord.test(title) && !/模拟|样卷/.test(title)) return 'homework';
  }
  if (hint === 'partial' || /(第[一二三四五六七八九十百\d]+题|单题|部分试题)/.test(title)) return 'partial';
  // 解析几何, 解析数论 and 数值解法 are courses; 「无答案」 is a paper.
  const answer = /((?<![无無])答案|解答|题解|解析(?!几何|数论|函数)|(?<!数值)解法|(?<![a-z])(?:answers?|solutions?|ans|sol)(?![a-z]))/i.test(title);
  const combined = /((?:试卷|试题|真题|期中|期末|回忆版|卷)[与及和暨+&]+(?:参考)?答案|[含带附有](?:参考)?答案|with\s+(?:answers?|solutions?))/i.test(title);
  if (!combined && (hint === 'answer' || (answer && (examWord.test(title) || parentExam || /(?:19|20)\d{2}|[AB]\s*卷/i.test(title))))) return 'answer';
  if (/(模拟(?!电子|电路|集成)|样卷|样题|mock|sample\s*(?:exam|paper|test)|practice\s*(?:exam|test))/i.test(title) || /镜像卷/.test(parents) || hint === 'mock') return 'mock';
  if (/(回忆|recollection|recalled)/i.test(title) || hint === 'recollection') return 'recollection';
  if (examWord.test(title) || hint === 'exam') return 'exam';
  if (parentExam && /((?:19|20)\d{2}|[AB]卷|答案|解答)/i.test(title)) return answer ? 'answer' : 'exam';
  return materialOf(title) ?? null;
}

function extractDate(title) {
  // Download and posting times and published passwords are not evidence of the exam year.
  title = title.replace(/\((?:密码|提取码|下载密码)[^)]*\)|\([^()]*发帖\)/g, '')
    .replace(/(?:文档提取|下载时间|下载日期|上传时间|上传日期)\s*[:：]?\s*(?:19|20)\d{2}.*$/, '')
    .replace(/[-_ ](?:19|20)\d{6}(?:[-_ ]\d{6})?(?:\(\d+\))?$/, '');
  // 「2008级」 is the year those students entered, not the year of the exam.
  title = title.replace(/(?<!\d)(?:(?:19|20)\d{2}|\d{2})\s*级/g, '');
  const result = { academicYear: null, year: null, semester: null };
  if (/(第二学期|春|spring|semester\s*2)/i.test(title)) result.semester = 'spring';
  else if (/(第一学期|秋|autumn|fall|semester\s*1)/i.test(title)) result.semester = 'autumn';
  else if (/(夏|暑期|summer)/i.test(title)) result.semester = 'summer';
  const span = title.match(/((?:19|20)\d{2})\s*[-~—–至/]{1,2}\s*((?:19|20)?\d{2})(?!\d)/);
  const shortSpan = !span && title.match(/(?:^|[^\d])(\d{2})\s*[-~—–/]\s*(\d{2})\s*(?:学年|年|春|秋|夏|第[一二]|期中|期末)/);
  const halfSpan = !span && !shortSpan && title.match(/(?<!\d)(\d{2})\s*[-~—–/]\s*(20\d{2})(?!\d)/); // 18-2019学年
  if (span || shortSpan || (halfSpan && Number(halfSpan[2]) === 2001 + Number(halfSpan[1]))) {
    const match = span || shortSpan || halfSpan;
    const start = match[1].length === 2 ? 2000 + Number(match[1]) : Number(match[1]);
    const end = match[2].length === 2 ? Math.floor(start / 100) * 100 + Number(match[2]) : Number(match[2]);
    if (end === start + 1) {
      result.academicYear = `${start}-${end}`;
      result.year = result.semester === 'spring' || result.semester === 'summer' ? end : start;
    } else if (span && match[2].length === 2 && Number(match[2]) <= 12) result.year = start; // a date: 2021-06
    return result;
  }
  const years = unique([...title.matchAll(/(?<!\d)(?:19|20)\d{2}(?!\d|年前)/g)].map((m) => Number(m[0])));
  if (years.length === 1) result.year = years[0];
  else if (years.length === 0) {
    const short = title.match(/(?:^|[^\d])(\d{2})\s*(?:春|秋|夏|spring|fall|autumn|年)/i)
      || title.match(/^(\d{2})(?=期中|期末|程设|程序设计|数分|数学分析|高数|高等数学|大物|大学物理|线代|线性代数|高代|高等代数|数集|数字集成电路|电路|概率论|数据结构|数据库|复变|实分析|泛函|统计|生科导|生导)/);
    if (short) result.year = Number(short[1]) >= 80 ? 1900 + Number(short[1]) : 2000 + Number(short[1]);
  }
  return result;
}

function extractTeachers(candidate, title) {
  const names = [];
  const initials = [];
  const evidence = [];
  for (const [name, initial] of teacherNames) {
    if (title.includes(name)) {
      names.push(name);
      initials.push(initial);
      evidence.push({ field: 'teacherNames', value: name, basis: 'title' });
    }
  }
  for (const match of title.matchAll(/(?:^|[^a-z])([a-z]{2,4})(?=$|[^a-z])/gi)) {
    const initial = match[1].toLowerCase();
    if (knownInitials.has(initial)) {
      initials.push(initial);
      evidence.push({ field: 'teacherInitials', value: initial, basis: 'title; name not inferred' });
    }
  }
  const raw = Array.isArray(candidate.teacherRaw) ? candidate.teacherRaw : [candidate.teacherRaw];
  for (const value of raw.filter(Boolean)) {
    for (const part of plain(value).split(/[,\uff0c\u3001;&/]+/)) {
      const name = part.trim().replace(/^(?:授课教师|教师|老师)[:\s]*/, '').replace(/老师$/, '');
      if (/^[a-z]{2,4}$/i.test(name)) initials.push(name.toLowerCase());
      else if (name) {
        names.push(name);
        if (teacherNames.has(name)) initials.push(teacherNames.get(name));
      }
      if (name) evidence.push({ field: /^[a-z]{2,4}$/i.test(name) ? 'teacherInitials' : 'teacherNames', value: name, basis: 'explicit source teacher field' });
    }
  }
  return { teacherNames: unique(names), teacherInitials: unique(initials), evidence };
}

function canonicalUrl(value) {
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    // Routes of a one-page site and Notion block anchors tell materials apart; other anchors do not.
    if (!/^#(?:!?\/|[\da-f]{32}$)/.test(url.hash)) url.hash = '';
    for (const key of [...url.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|pvs$)/i.test(key)) url.searchParams.delete(key);
    url.searchParams.sort();
    return url.toString();
  } catch { return null; }
}

function mirrorKey(value) {
  try {
    const url = new URL(value);
    const pathname = decodeURIComponent(url.pathname);
    if (url.hostname === 'fdu-sharing.vercel.app' && pathname.startsWith('/resources/')) return `fdu-sharing:${pathname.slice('/resources/'.length)}`;
    if (url.hostname === 'github.com') {
      const match = pathname.match(/^\/victkk\/FDU-Sharing\/blob\/(?:master|[a-f0-9]{40})\/public\/resources\/(.+)$/i);
      if (match) return `fdu-sharing:${match[1]}`;
    }
    if (url.hostname === 'raw.githubusercontent.com') {
      const match = pathname.match(/^\/victkk\/FDU-Sharing\/(?:master|[a-f0-9]{40})\/public\/resources\/(.+)$/i);
      if (match) return `fdu-sharing:${match[1]}`;
    }
  } catch { /* Malformed source URLs remain unlinked. */ }
  return null;
}

function originKeys(origin) {
  const keys = [];
  if (/^[a-f0-9]{40,64}$/i.test(origin.blobSha ?? '')) keys.push(`blob:${origin.blobSha.toLowerCase()}`);
  if (origin.archiveEntry && canonicalUrl(origin.archiveUrl)) {
    keys.push(`archive:${canonicalUrl(origin.archiveUrl)}!${origin.archiveEntry}`);
    return unique(keys);
  }
  const url = canonicalUrl(origin.fileUrl || origin.pageUrl);
  if (url) keys.push(`url:${url}`);
  for (const value of [origin.fileUrl, origin.pageUrl]) {
    const mirror = mirrorKey(value);
    if (mirror) keys.push(mirror);
  }
  return unique(keys);
}

function stableIdentity(origins, fallback) {
  const keys = unique(origins.flatMap(originKeys)).sort();
  return digest(keys.find((key) => key.startsWith('fdu-sharing:')) ?? keys.find((key) => key.startsWith('blob:')) ?? keys[0] ?? fallback);
}

export function normalizeCandidate(candidate) {
  if (candidate.size === 0) return null;
  const title = plain(candidate.title || String(candidate.path ?? '').split(/[\\/]/).at(-1));
  if (!title) return null;
  if (title.startsWith('~$')) return null; // Word's lock file, uploaded by mistake.
  if (/\.(?:js|ts|tsx|jsx|css|json|lock|yaml|yml|py|c|cpp|h|java|class|exe|zip|rar|7z|mp4|mp3)$/i.test(title)) return null;
  const titleText = title.replace(/\.(?:pdf|docx?|pptx?|md|txt|html?|rtf|png|jpe?g|gif|webp|tiff?)$/i, '');
  const materialType = candidate.materialType ?? classify(candidate, titleText);
  if (!materialType) return null;
  const course = courseFor(candidate, titleText);
  const date = extractDate(titleText);
  const teachers = extractTeachers(candidate, titleText);
  const examType = /(期中|mid(?:[-_. ]?term|[-_. ]exam))/i.test(titleText) ? 'midterm'
    : /(期末|期终|final)/i.test(titleText) ? 'final' : 'unknown';
  const origin = {
    sourceId: candidate.sourceId,
    pageUrl: canonicalUrl(candidate.pageUrl),
    fileUrl: canonicalUrl(candidate.fileUrl),
    path: candidate.path ?? null,
    blobSha: candidate.blobSha ?? null,
    commit: candidate.commit ?? null,
    size: Number.isFinite(candidate.size) ? candidate.size : null,
    access: { status: 'unchecked' },
    ...(candidate.login ? { login: candidate.login } : {}),
    ...(candidate.hashes ? { hashes: candidate.hashes } : {}),
    ...(candidate.checkUrl ? { checkUrl: canonicalUrl(candidate.checkUrl) } : {}),
    ...(candidate.archiveUrl ? { archiveUrl: canonicalUrl(candidate.archiveUrl), archiveEntry: candidate.archiveEntry ?? null, contentSha256: candidate.contentSha256 ?? null, archiveStatus: candidate.archiveStatus ?? null } : {}),
    ...(candidate.assets ? { assets: candidate.assets.map(asset => ({ ...asset, url: canonicalUrl(asset.url) })).filter(asset => asset.url), mediaType: candidate.mediaType || 'scan_group' } : {}),
  };
  const evidence = [
    { field: 'course', value: course, basis: course === normalizeCourse(candidate.courseRaw) ? 'source course label' : 'title refines source course label' },
    { field: 'materialType', value: materialType, basis: candidate.materialHint ? 'title and source category' : 'filename/title and containing directory; content not verified' },
    ...teachers.evidence,
  ];
  if (candidate.courseRaw && course !== normalizeCourse(candidate.courseRaw)) {
    evidence.push({ field: 'courseRaw', value: candidate.courseRaw, basis: 'original source course label retained; title has more specific or conflicting course information' });
  }
  for (const [field, value] of Object.entries(date)) if (value !== null) evidence.push({ field, value, basis: 'exam title; publication time not used' });
  return {
    id: stableIdentity([origin], `${candidate.sourceId}:${candidate.path ?? title}`),
    title, course, courseRaw: candidate.courseRaw ?? null,
    teacherNames: teachers.teacherNames, teacherInitials: teachers.teacherInitials,
    ...date, examType, materialType, evidence, origins: [origin],
    ...(candidate.mediaType ? { mediaType: candidate.mediaType } : {}),
  };
}

export function mergeRecords(input) {
  const records = input.filter(Boolean);
  const parent = records.map((_, index) => index);
  const find = (index) => {
    while (parent[index] !== index) {
      parent[index] = parent[parent[index]];
      index = parent[index];
    }
    return index;
  };
  const seen = new Map();
  records.forEach((record, index) => {
    for (const key of record.origins.flatMap(originKeys)) {
      if (seen.has(key)) parent[find(index)] = find(seen.get(key));
      else seen.set(key, index);
    }
  });
  const groups = new Map();
  records.forEach((record, index) => {
    const root = find(index);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(record);
  });
  return [...groups.values()].map((group) => {
    const ranked = [...group].sort((a, b) => {
      // The copy that says it is a paper knows more than the one that lies among homework.
      const score = (r) => (r.course === '未确定课程' ? -10 : 0) + (MATERIAL_KINDS.includes(r.materialType) ? 0 : 6) + r.teacherNames.length * 3 + r.teacherInitials.length + Number(r.year !== null) + Number(r.examType !== 'unknown');
      return score(b) - score(a) || a.title.localeCompare(b.title, 'zh-CN') || a.id.localeCompare(b.id);
    });
    const best = ranked[0];
    const origins = [...new Map(group.flatMap((record) => record.origins).map((origin) => [
      JSON.stringify([origin.sourceId, origin.pageUrl, origin.fileUrl, origin.path, origin.archiveEntry]), structuredClone(origin),
    ])).values()].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const evidence = [...new Map(group.flatMap((record) => record.evidence).map((entry) => [JSON.stringify(entry), entry])).values()];
    for (const field of ['course', 'year', 'academicYear', 'examType', 'materialType']) {
      const values = unique(group.map((record) => record[field]).filter((value) => value !== null && value !== 'unknown'));
      if (values.length > 1) evidence.push({ field, value: values, basis: 'conflicting source metadata; representative value is not content verification' });
    }
    return {
      ...best,
      id: stableIdentity(origins, best.id),
      teacherNames: unique(group.flatMap((record) => record.teacherNames)).sort(),
      teacherInitials: unique(group.flatMap((record) => record.teacherInitials)).sort(),
      evidence, origins,
    };
  }).sort((a, b) => a.course.localeCompare(b.course, 'zh-CN') || (b.year ?? 0) - (a.year ?? 0) || a.id.localeCompare(b.id));
}

export function buildCoverage(records, targets) {
  const byCourse = new Map();
  for (const record of records) {
    if (!['exam', 'recollection', 'partial'].includes(record.materialType)) continue;
    const course = normalizeCourse(record.course);
    if (!byCourse.has(course)) byCourse.set(course, []);
    byCourse.get(course).push(record);
  }
  return targets.map((target) => {
    const course = normalizeCourse(target.course);
    const initial = String(target.teacherInitials ?? '').toLowerCase();
    const available = byCourse.get(course) ?? [];
    const matched = initial ? available.filter((record) => record.teacherInitials.includes(initial)) : available;
    return {
      course,
      teacherInitials: initial,
      status: matched.length ? 'matched' : available.length ? 'course_only' : 'missing',
      recordCount: matched.length || available.length,
    };
  });
}
