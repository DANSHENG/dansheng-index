import { readFile } from 'node:fs/promises';
import { load } from 'cheerio';
import { PAPER, materialOf } from './words.js';
import { gitBlobSha } from './archive.js';
import { collectFdmath } from './fdmath.js';
import { collectNotion } from './notion.js';
import { collectSquare } from './square.js';
import { coursePath, findMaterials, folderTitle } from './materials.js';

const FILE_EXT = /\.(?:pdf|docx?|pptx?|png|jpe?g|webp|md|txt|html?)$/i;
const EXAM_WORD = new RegExp(`${PAPER}|回忆|考试|阶段检测|样卷|模拟卷|(?:^|[\\s_/-])(?:exams?|mid[_-]?term|finals?)(?:[\\s_.(/-]|$)`, 'i');
// Names given by a scanner, a camera or a chat app: the folder says what they are.
const SCAN_NAME = /^(?:(?:(?:page|scan|img)[-_ ]*)?\d+|(?:img|dsc|original|mmexport|微信图片|QQ图片)[-_ ]?\w*\d\w*|[\da-f]{28,40})\.(?:png|jpe?g|webp)$/i;
const QQ_NAME = /^[\x21-\x60{|}~]{20,}\.(?:png|jpe?g)$/; // no lower-case letters
const SUPPORT_WORD = /答案|解答|solution|answer/i;
const GENERIC_DIR = /^(?:(?:labs?|projects?|pj|hw)[-_ ]?\d*|ppt|powerpoint|实验|项目|习题|其他|notes?|slides?|lectures?|resources?|materials?|figures?|images?|assets?|src|homework|exam_preparations|mid_?term|final|Markdown\s*源码临时目录|答案|解答|真题|试卷|期末试卷|历年期末试卷|考试|资料|课件|讲义|作业|复习|复习资料|参考资料|专业必修|专业选修|选修课|课程|courses|pdfs|计算机科学与技术|大[一二三四][上下]?(?:学期)?)$/i;

function compact(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function safeUrl(value, base) {
  try {
    const url = new URL(value, base);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

function encodePath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

function courseFromTitle(title, fallback = '') {
  const quoted = title.match(/[《「]([^》」]+)[》」]/);
  if (quoted) return compact(quoted[1]);
  const known = title.match(/(?:高等线性代数|高等代数|数学分析|高等数学|大学物理|应用泛函分析|泛函分析|统计学基础[ⅠⅡI:：]*数理统计|数理统计|统计计算|统计机器学习|神经网络与深度学习|高等线性代数|线性代数|代数结构与数理逻辑|集合与图论|计算机系统基础|数据结构|数据库引论|面向对象程序设计|程序设计|实分析|复变函数|微分流形|常微分方程|偏微分方程|数理方程|抽象代数|数论基础|代数拓扑|随机过程|概率论|微观经济学|最优化方法|电路基础)(?:[ABCⅠⅡⅢIVX一二三]*)(?:[（(]?[上下][）)]?)?/i);
  return known ? known[0] : fallback;
}

/** Which of the folders is named after the course; -1 if none is. */
function courseIndex(repo, dirs) {
  const key = repo.toLowerCase();
  if (key === 'victkk/fdu-sharing') return dirs.length > 2 ? 2 : -1;
  if (key === 'openfudan/fudan-coursera') {
    if (dirs[0]?.startsWith('3.')) return dirs.length > 3 ? 3 : -1;
    return dirs.length > 2 ? 2 : dirs.length - 1;
  }
  return dirs.findIndex((dir) => !GENERIC_DIR.test(dir) && !/^\d{4}(?:-|$)/.test(dir));
}

function githubCourse(repo, path) {
  const dirs = path.split('/').slice(0, -1);
  const key = repo.toLowerCase();
  if (key === 'wgyhm/fdu-datastructureh') return '数据结构(H)';
  if (key === 'garyagasa/datastructure_2025fall') return '数据结构';
  if (key === 'hecfhb/fdu-course-advanced-mathematics-a-ii-26spring') return '高等数学A下';
  if (/^(?:victkk\/fdu-sharing|openfudan\/fudan-coursera)$/.test(key)) return dirs[courseIndex(repo, dirs)] || '';
  return (dirs[courseIndex(repo, dirs)] || '')
    .replace(/^(?:[A-Z]{4}\d{5,6}h?|(?:COMP|MATH|STAT|PHYS|CS|GEEC)\d+)(?:\.\d+)?[-_\s]*/i, '')
    .replace(/[-_](?:(?:COMP|MATH|STAT|CS)\d|[A-Z]{4}\d{5,6}).*$/i, '');
}

// Repositories of one course whose name is known here.
const ONE_COURSE = /^(?:wgyhm\/fdu-datastructureh|garyagasa\/datastructure_2025fall|hecfhb\/fdu-course-advanced-mathematics-a-ii-26spring)$/i;

/** What sources.json says about this repository: which paths to read, and the course of a path whose folders do not name it. */
function pathRules(source) {
  const [include, exclude] = [source.include, source.exclude].map(pattern => pattern && new RegExp(pattern, 'i'));
  const courses = Object.entries(source.courses || {}).map(([pattern, course]) => [new RegExp(pattern, 'i'), course]);
  return {
    reads: path => (!include || include.test(path)) && !exclude?.test(path),
    course: path => source.course || courses.find(([pattern]) => pattern.test(path))?.[1],
  };
}

function scanGroups(tree, rules, source, repo, commit) {
  const groups = new Map();
  const members = new Set();
  for (const entry of tree) {
    if (entry.type !== 'blob' || entry.size === 0) continue;
    const parts = entry.path.split('/');
    const basename = parts.pop();
    const parent = parts.join('/');
    if (!(SCAN_NAME.test(basename) || QQ_NAME.test(basename)) || !EXAM_WORD.test(parent)) continue;
    if (parts.some(part => /(?:\.assets$|^(?:figures?|images?|assets?)$)/i.test(part))) continue;
    const lastStudyFolder = parts.findLastIndex(part => /笔记|课件|讲义|(?:^|[-_ ])(?:notes?|lectures?|slides?)(?:$|[-_ ])/i.test(part));
    const lastPaperFolder = parts.findLastIndex(part => /真题|试卷|考卷|模拟卷|样卷|阶段检测|期[中末](?:考试|真题)|^(?:期中|期末|考试|exams?|finals?|mid[_-]?term)$/i.test(part));
    if (lastStudyFolder >= 0 && lastPaperFolder <= lastStudyFolder) continue;
    if (!groups.has(parent)) groups.set(parent, []);
    groups.get(parent).push(entry);
    members.add(entry.path);
  }
  const candidates = [...groups].map(([path, entries]) => {
    entries.sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }));
    const courseRaw = rules.course(`${path}/`) || githubCourse(repo, `${path}/page.jpg`);
    return {
      sourceId: source.id,
      title: `${courseRaw} ${path.split('/').at(-1)}（扫描图组，完整性待核实）`.trim(),
      courseRaw, path, commit, context: path,
      pageUrl: `https://github.com/${repo}/tree/${commit}/${encodePath(path)}`,
      materialHint: /模拟|样卷|样题|mock|sample|practice/i.test(path) ? 'mock' : 'partial', mediaType: 'scan_group',
      assets: entries.map(entry => ({ url: `https://raw.githubusercontent.com/${repo}/${commit}/${encodePath(entry.path)}`, path: entry.path, blobSha: entry.sha, size: entry.size })),
    };
  });
  return { candidates, members };
}

// Git LFS keeps a note of a hundred-odd bytes in place of the file; the page on GitHub still opens it.
const isPointer = entry => entry.size < 200 && /\.(?:pdf|docx?|pptx?|png|jpe?g|webp)$/i.test(entry.path);

function isExamFile(entry) {
  if (entry.type !== 'blob' || !FILE_EXT.test(entry.path) || entry.size === 0) return false;
  const parts = entry.path.split('/');
  const basename = parts.at(-1);
  if (/^readme\./i.test(basename) || /(?:^|\/)(?:\.git|node_modules|\.github)(?:\/|$)/.test(entry.path)) return false;
  if (/\.(?:png|jpe?g|webp)$/i.test(basename) && (parts.some(part => /^(?:figures?|images?|assets?|附件)$/i.test(part)) || (materialOf(basename) && !EXAM_WORD.test(basename)))) return false; // a drawing, or a picture of homework
  if (EXAM_WORD.test(basename)) return true;
  // Exam folders often contain numbered scan images; notes' generic figures are not exams.
  if (!EXAM_WORD.test(parts.slice(0, -1).join('/'))) return false;
  if (/(?:^|\/)(?:figures?|images?|assets?|lecture|slides?)(?:\/|$)/i.test(entry.path)) return false;
  return true;
}

function discoveryFor(url, source, fromUrl, title = '') {
  const parsed = new URL(url);
  let repo;
  if (parsed.hostname === 'github.com') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2 || ['topics', 'search', 'login', 'settings', 'sponsors'].includes(parts[0])) return null;
    repo = `${parts[0]}/${parts[1].replace(/\.git$/, '')}`;
    url = `https://github.com/${repo}`;
  } else if (!/(?:notion\.(?:site|so)|fduguidebook\.com|fdu-sharing\.vercel\.app|fudan\.edu\.cn|kmath\.cn|cnblogs\.com)$/i.test(parsed.hostname)) {
    if (!/复旦|试卷|考题|真题|课程资料|fudan|exam/i.test(title)) return null;
  }
  return {
    url,
    sourceId: source.id,
    fromUrl,
    title: compact(title) || repo || parsed.hostname,
    kind: repo ? 'github' : /notion\./.test(parsed.hostname) ? 'pending' : 'html',
    ...(repo ? { repo } : {}),
  };
}

function discoverMarkdown(markdown, source, fromUrl) {
  const discoveries = new Map();
  for (const match of markdown.matchAll(/\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>"')]+/g)) {
    const url = safeUrl(match[2] || match[0], fromUrl);
    if (!url) continue;
    const start = markdown.lastIndexOf('\n', match.index) + 1;
    const end = markdown.indexOf('\n', match.index);
    const line = markdown.slice(start, end < 0 ? undefined : end)
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/^\s*(?:[-*#]+|\d+[.)])\s*/, '');
    const found = discoveryFor(url, source, fromUrl, compact(line).slice(0, 400) || match[1] || '');
    if (found && found.url !== source.url) discoveries.set(found.url, found);
  }
  return [...discoveries.values()];
}

async function readCompleteTree(repo, treeSha, client, stats) {
  const base = `https://api.github.com/repos/${repo}/git/trees/`;
  const recursive = await client.getJson(`${base}${treeSha}?recursive=1`);
  stats.treeRequests = 1;
  if (!recursive.truncated) return recursive.tree || [];
  stats.recursiveTreeTruncated = true;
  const entries = [];
  const queue = [{ sha: treeSha, prefix: '' }];
  while (queue.length) {
    const { sha, prefix } = queue.shift();
    const tree = await client.getJson(`${base}${sha}`);
    stats.treeRequests += 1;
    if (tree.truncated) throw new Error(`GitHub non-recursive tree is truncated: ${repo}/${prefix}`);
    for (const entry of tree.tree || []) {
      const path = `${prefix}${entry.path}`;
      entries.push({ ...entry, path });
      if (entry.type === 'tree') queue.push({ sha: entry.sha, prefix: `${path}/` });
    }
  }
  return entries;
}

async function collectGithub(source, client) {
  const requestedRepo = source.repo || new URL(source.url).pathname.split('/').filter(Boolean).slice(0, 2).join('/');
  if (!/^[\w.-]+\/[\w.-]+$/.test(requestedRepo)) throw new Error(`Invalid GitHub repository: ${requestedRepo}`);
  const metadata = await client.getJson(`https://api.github.com/repos/${requestedRepo}`);
  const repo = metadata.full_name || requestedRepo;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`Invalid canonical GitHub repository: ${repo}`);
  const branch = metadata.default_branch;
  if (!branch) throw new Error(`GitHub repository has no default branch: ${repo}`);
  const revision = await client.getJson(`https://api.github.com/repos/${repo}/commits/${encodeURIComponent(branch)}`);
  const commit = revision.sha;
  const treeSha = revision.commit?.tree?.sha;
  if (!commit || !treeSha) throw new Error(`GitHub commit has no tree: ${repo}`);
  const stats = { repo, requestedRepo, canonicalRepo: repo, branch, commit, warnings: [] };
  const tree = await readCompleteTree(repo, treeSha, client, stats);
  stats.filesSeen = tree.filter((entry) => entry.type === 'blob').length;
  const rules = pathRules(source);
  const files = tree.filter(entry => rules.reads(entry.path));
  const scans = scanGroups(files, rules, source, repo, commit);
  const papers = source.exam && new RegExp(source.exam, 'i');
  const oneCourse = Boolean(source.course) || ONE_COURSE.test(repo);
  const courseOf = dirs => {
    const named = dirs.findIndex((_, index) => rules.course(`${dirs.slice(0, index + 1).join('/')}/`));
    const depth = oneCourse ? 0 : (named < 0 ? courseIndex(repo, dirs) : named) + 1;
    const name = source.course || (depth && (rules.course(`${dirs.join('/')}/`) || dirs[depth - 1]));
    return { depth, known: oneCourse || depth > 0, lab: /实验/.test(name || '') };
  };
  const materials = findMaterials(files.filter(entry => !scans.members.has(entry.path) && !papers?.test(entry.path)), { marks: source, courseOf });
  const fileCandidate = (entry, courseRaw) => ({
    sourceId: source.id,
    title: entry.path.split('/').at(-1),
    courseRaw: courseRaw || courseFromTitle(entry.path.split('/').at(-1)),
    pageUrl: `https://github.com/${repo}/blob/${commit}/${encodePath(entry.path)}`,
    ...(isPointer(entry) ? {} : { fileUrl: `https://raw.githubusercontent.com/${repo}/${commit}/${encodePath(entry.path)}` }),
    path: entry.path,
    blobSha: entry.sha,
    commit,
    size: entry.size,
    context: entry.path,
  });
  const candidates = files.filter(entry => (papers?.test(entry.path) ? entry.type === 'blob' && FILE_EXT.test(entry.path) : isExamFile(entry)) && !scans.members.has(entry.path) && !materials.members.has(entry.path))
    .map(entry => ({ ...fileCandidate(entry, rules.course(entry.path) || githubCourse(repo, entry.path)), ...(papers?.test(entry.path) ? { materialHint: SUPPORT_WORD.test(entry.path) ? 'answer' : 'exam' } : {}) }));
  candidates.push(...scans.candidates);
  for (const item of materials.found) {
    const { kind, entry, folder } = item;
    const { depth } = courseOf((entry ? entry.path : `${folder}/x`).split('/').slice(0, -1));
    const courseRaw = rules.course(entry ? entry.path : `${folder}/`) || githubCourse(repo, coursePath(item, depth));
    if (entry) candidates.push({ ...fileCandidate(entry, courseRaw), materialHint: kind });
    else candidates.push({
      sourceId: source.id, title: folderTitle(item, source.label), courseRaw: courseRaw || courseFromTitle(folder), path: folder || '.', context: folder,
      // The newest state of the folder. Git gives equal folders one identity, so copies merge.
      pageUrl: folder ? `https://github.com/${repo}/tree/${branch}/${encodePath(folder)}` : `https://github.com/${repo}`,
      blobSha: folder ? tree.find(node => node.type === 'tree' && node.path === folder)?.sha : treeSha, materialHint: kind,
    });
  }
  stats.materials = materials.found.length;
  stats.scanGroups = scans.candidates.length;
  stats.scanPages = scans.members.size;
  let discovered = [];
  const readme = tree.find((entry) => entry.type === 'blob' && /^readme\.md$/i.test(entry.path));
  if (readme) {
    const url = `https://raw.githubusercontent.com/${repo}/${commit}/${encodePath(readme.path)}`;
    try {
      discovered = discoverMarkdown(await client.getText(url), source, url);
    } catch (error) {
      stats.warnings.push(`README discovery failed: ${error.message}`);
    }
  }
  stats.candidateCount = candidates.length;
  return { candidates, discovered, stats };
}

function issueAttachments(body, issue, source, pageUrl) {
  const found = new Map();
  for (const match of String(body || '').matchAll(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>"')]+/g)) {
    const fileUrl = safeUrl(match[2] || match[0]);
    if (!fileUrl) continue;
    const parsed = new URL(fileUrl);
    const trusted = (parsed.hostname === 'github.com' && /^\/user-attachments\/files\/\d+\//.test(parsed.pathname)) || parsed.hostname === 'user-images.githubusercontent.com';
    if (!trusted || !FILE_EXT.test(parsed.pathname)) continue;
    let filename;
    try { filename = decodeURIComponent(parsed.pathname.split('/').at(-1)); } catch { filename = parsed.pathname.split('/').at(-1); }
    const label = compact(match[1]) || filename;
    const title = EXAM_WORD.test(label) || materialOf(label) ? label : `${compact(issue.title)} ${label}`;
    if (!EXAM_WORD.test(title) && !materialOf(title) && !/test paper|examination/i.test(title)) continue;
    const teacher = title.match(/[（(]([^（）()\d]{2,4})老师[）)]/)?.[1];
    found.set(fileUrl, {
      sourceId: source.id, title, courseRaw: source.course || courseFromTitle(title), pageUrl, fileUrl,
      context: `${issue.title}\n${label}`, ...(teacher ? { teacherRaw: teacher } : {}),
      ...(EXAM_WORD.test(label) ? {} : { materialHint: 'exam' }),
    });
  }
  return [...found.values()];
}

async function collectGithubIssues(source, client) {
  const repo = source.repo;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) throw new Error(`Invalid GitHub issue repository: ${repo}`);
  const maxPages = Math.max(1, Math.min(source.maxPages ?? 3, 10));
  const maxCommentIssues = Math.max(0, Math.min(source.maxCommentIssues ?? 20, 100));
  const maxCommentPages = Math.max(1, Math.min(source.maxCommentPages ?? 1, 3));
  const candidates = new Map();
  const stats = { repo, pagesSeen: 0, issuesSeen: 0, skippedPullRequests: 0, commentPages: 0, warnings: [] };
  let commentedIssues = 0;
  for (let page = 1; page <= maxPages; page++) {
    let issues;
    try {
      issues = await client.getJson(`https://api.github.com/repos/${repo}/issues?state=all&per_page=100&page=${page}`);
    } catch (error) {
      if (page === 1) throw error;
      stats.warnings.push(`Issue page ${page} failed: ${error.message}`); break;
    }
    if (!Array.isArray(issues)) throw new Error(`Unexpected GitHub issue response for ${repo}`);
    stats.pagesSeen++;
    for (const issue of issues) {
      if (issue.pull_request) { stats.skippedPullRequests++; continue; }
      stats.issuesSeen++;
      const pageUrl = safeUrl(issue.html_url) || `https://github.com/${repo}/issues/${issue.number}`;
      for (const candidate of issueAttachments(issue.body, issue, source, pageUrl)) candidates.set(candidate.fileUrl, candidate);
      if (!issue.comments || source.includeComments === false) continue;
      if (commentedIssues >= maxCommentIssues) {
        stats.warnings.push(`Comment issue limit reached (${maxCommentIssues})`); continue;
      }
      if (!Number.isSafeInteger(issue.number) || issue.number < 1) continue;
      commentedIssues++;
      for (let commentPage = 1; commentPage <= maxCommentPages; commentPage++) {
        let comments;
        try {
          comments = await client.getJson(`https://api.github.com/repos/${repo}/issues/${issue.number}/comments?per_page=100&page=${commentPage}`);
          stats.commentPages++;
        } catch (error) {
          stats.warnings.push(`Comments for issue ${issue.number} failed: ${error.message}`); break;
        }
        if (!Array.isArray(comments)) { stats.warnings.push(`Unexpected comments for issue ${issue.number}`); break; }
        for (const comment of comments) for (const candidate of issueAttachments(comment.body, issue, source, safeUrl(comment.html_url) || pageUrl)) candidates.set(candidate.fileUrl, candidate);
        if (comments.length < 100) break;
        if (commentPage === maxCommentPages) stats.warnings.push(`Comment page limit reached for issue ${issue.number}`);
      }
    }
    if (issues.length < 100) break;
    if (page === maxPages) stats.warnings.push(`Issue page limit reached (${maxPages}); source traversal is incomplete.`);
  }
  stats.warnings = [...new Set(stats.warnings)];
  stats.candidateCount = candidates.size;
  return { candidates: [...candidates.values()], discovered: [], stats };
}

function attachments($, source, pageUrl) {
  const result = [];
  const content = $('.wp_articlecontent, .paging_content').first();
  const container = content.length ? content : $('body');
  container.find('a[href]').each((_, node) => {
    const anchor = $(node);
    const fileUrl = safeUrl(anchor.attr('href'), pageUrl);
    if (!fileUrl || !/\.(?:pdf|docx?)(?:\?|$)/i.test(fileUrl)) return;
    const row = compact(anchor.closest('tr').text());
    const label = compact(anchor.text()) || decodeURIComponent(new URL(fileUrl).pathname.split('/').at(-1));
    const courseRaw = source.adapter === 'fudan-math' ? (row.match(/数学分析\s*(?:III|II|I|Ⅲ|Ⅱ|Ⅰ|[一二三])/i)?.[0] || '数学分析')
      : source.adapter === 'fudan-calculus' ? compact($('title').text()).replace(/[（）()]/g, '') : '高等代数';
    const paperLabel = compact(anchor.closest('tr').find('a').first().text());
    // 「解答」 needs the name of the paper beside it, 「2008春季试题答案」 does not.
    const title = `${courseRaw} ${SUPPORT_WORD.test(label) && paperLabel && !new RegExp(PAPER).test(label) ? `${paperLabel} ` : ''}${label}`;
    result.push({
      sourceId: source.id, title, courseRaw, pageUrl, fileUrl,
      context: `${courseRaw} ${label}`,
      materialHint: SUPPORT_WORD.test(label) && !/试卷|考卷/.test(label) ? 'answer' : 'exam',
    });
  });
  return result;
}

function articleCandidate($, source, pageUrl) {
  const title = compact($('#lbl_title').first().text() || $('#cb_post_title_url').first().text() || $('h1').first().text() || $('title').text());
  if (source.adapter === 'kmath') {
    if (!/复旦/.test(title) || !EXAM_WORD.test(title)) return [];
    return [{ sourceId: source.id, title, courseRaw: courseFromTitle(title), pageUrl, context: title, materialHint: 'exam' }];
  }
  if (source.adapter === 'torsor') {
    if (!/高等代数|高代/.test(title) || !EXAM_WORD.test(title) || /情况分析|成绩分析|考试情况|命题的?若干经验|前几名|竞赛/.test(title)) return [];
    return [{ sourceId: source.id, title, courseRaw: courseFromTitle(title, '高等代数'), pageUrl, context: title, materialHint: 'partial' }];
  }
  return [];
}

function genericCandidates($, source, pageUrl) {
  const title = compact($('h1').first().text() || $('title').text());
  if (/^(?:sign[ -]?in|log[ -]?in|登录|用户登录|just a moment|access denied)/i.test(title)) return [];
  const main = $('article, main, #cnblogs_post_body, .postBody, .entry-content, .wp_articlecontent, .markdown-section').first();
  const content = (main.length ? main : $('body')).clone();
  content.find('script, style, nav, footer, header, aside, form').remove();
  const body = compact(content.text());
  const school = /复旦|fudan/i.test(`${title} ${body.slice(0, 12000)}`) || /(?:^|\.)fudan\.edu\.cn$/i.test(new URL(pageUrl).hostname);
  if (!school) return [];
  const courseRaw = source.course || courseFromTitle(title) || courseFromTitle(body.slice(0, 1500));
  const candidates = [];
  content.find('a[href]').each((_, node) => {
    const anchor = content.find(node);
    const fileUrl = safeUrl(anchor.attr('href'), pageUrl);
    if (!fileUrl || !/\.(?:pdf|docx?|png|jpe?g|webp|md|txt)(?:\?|$)/i.test(fileUrl)) return;
    const label = compact(anchor.text());
    const context = compact(anchor.closest('li,tr,p').text()).slice(0, 600);
    const materialText = `${label} ${context}`;
    if (!EXAM_WORD.test(materialText) && !EXAM_WORD.test(title)) return;
    if (/logo|图标|头像|封面|banner/i.test(label + ' ' + new URL(fileUrl).pathname)) return;
    let filename;
    try { filename = decodeURIComponent(new URL(fileUrl).pathname.split('/').at(-1)); } catch { return; }
    const materialTitle = EXAM_WORD.test(label) ? label : `${EXAM_WORD.test(context) ? context : title} ${label || filename}`;
    candidates.push({ sourceId: source.id, title: materialTitle, courseRaw: source.course || courseFromTitle(materialTitle, courseRaw), pageUrl, fileUrl, context: `${title}\n${context}`, materialHint: SUPPORT_WORD.test(label) ? 'answer' : 'exam' });
  });
  const questionMarkers = body.match(/(?:\d+[、.．)）]\s*|(?:求证|证明|计算|求解|填空题|选择题|解答题|问答题))/g) || [];
  const hasQuestions = body.length >= 120 && questionMarkers.length >= 3;
  const recall = /(?:\d{2,4}[^。\n]{0,50}(?:期末|期中)|考试回忆|期末回忆|期中回忆)/.test(body);
  if (hasQuestions && (EXAM_WORD.test(title) || recall)) {
    const materialHint = /试卷|考卷/.test(title) ? 'exam' : 'partial';
    const materialTitle = EXAM_WORD.test(title) ? title : `${title}（考试回忆片段）`;
    candidates.push({ sourceId: source.id, title: materialTitle, courseRaw, pageUrl, context: 'Public article contains Fudan affiliation and question text; completeness not verified.', materialHint });
  }
  return candidates;
}

function canFollow(url, label, source, pageUrl, allowedHosts) {
  const parsed = new URL(url);
  if (!allowedHosts.has(parsed.hostname)) return false;
  if (source.pathPrefixes?.length && !source.pathPrefixes.some((prefix) => parsed.pathname.startsWith(prefix))) return false;
  if (source.adapter === 'kmath') return /paperid=\d+/i.test(parsed.search) && /复旦/.test(label);
  if (source.adapter === 'torsor') {
    if (/^\/torsor\/?$/.test(parsed.pathname) && /^\d+$/.test(parsed.searchParams.get('page') || '')) return true;
    return /^\/torsor\/p\/\d+(?:\.html)?\/?$/.test(parsed.pathname) && /高等代数|高代|第.{1,3}题|试题/.test(label);
  }
  if (source.adapter?.startsWith('fudan-')) return /\/(?:page|list)\.htm$/.test(parsed.pathname) && /试卷|考卷|解答/.test(label);
  if (source.adapter === 'generic') return !/\.(?:pdf|docx?|png|jpe?g|webp|zip|rar)(?:$|\?)/i.test(parsed.pathname) && EXAM_WORD.test(label) && !/登录|注册|login|sign.?in/i.test(parsed.pathname + label);
  return source.kind === 'discovery' && url !== pageUrl && /复旦|试卷|资料|课程|学习/.test(label);
}

function discoverHtml($, source, pageUrl) {
  const discoveries = new Map();
  $('a[href]').each((_, node) => {
    const url = safeUrl($(node).attr('href'), pageUrl);
    if (!url || new URL(url).hostname === new URL(pageUrl).hostname) return;
    const found = discoveryFor(url, source, pageUrl, compact($(node).text()));
    if (found) discoveries.set(found.url, found);
  });
  return [...discoveries.values()];
}

async function collectHtml(source, client, options) {
  const seeds = source.seedUrls?.length ? source.seedUrls : [source.url];
  const maxPages = Math.max(1, Math.min(options.maxPages ?? source.maxPages ?? (source.adapter === 'generic' ? 20 : 200), 200));
  const maxDepth = Math.max(0, Math.min(options.maxDepth ?? source.maxDepth ?? (source.adapter === 'generic' ? 1 : 2), 2));
  const allowedHosts = new Set(source.allowedHosts || seeds.map((url) => new URL(url).hostname));
  const sourceFingerprint = JSON.stringify({ id: source.id, adapter: source.adapter, seeds, allowedHosts: [...allowedHosts].sort(), pathPrefixes: source.pathPrefixes, maxDepth, course: source.course, label: source.label, description: source.description });
  const saved = options.crawlState?.version === 1 && options.crawlState.sourceFingerprint === sourceFingerprint && Array.isArray(options.crawlState.queue) ? options.crawlState : null;
  const queue = saved ? saved.queue.filter(item => safeUrl(item.url) && allowedHosts.has(new URL(item.url).hostname) && Number.isInteger(item.depth) && item.depth >= 0 && item.depth <= maxDepth) : seeds.map((url) => ({ url: safeUrl(url), depth: 0 })).filter((item) => item.url);
  const visited = new Set(saved?.visited || []);
  const attempted = new Set();
  const failed = [];
  const candidates = new Map((saved?.candidates || []).map(item => [item.fileUrl || item.pageUrl, item]));
  const discovered = new Map((saved?.discovered || []).map(item => [item.url, item]));
  const stats = { pagesSeen: 0, pagesSucceeded: 0, warnings: [], pageLimitReached: false, resumed: Boolean(saved) };
  let firstError;
  while (queue.length && stats.pagesSeen < maxPages) {
    const { url, depth } = queue.shift();
    if (visited.has(url) || attempted.has(url)) continue;
    attempted.add(url);
    stats.pagesSeen += 1;
    if (source.adapter === 'generic' && /\.(?:pdf|docx?|png|jpe?g|webp|md|txt)$/i.test(new URL(url).pathname)) {
      const evidence = `${source.label || ''} ${source.description || ''}`;
      const school = /复旦|fudan/i.test(evidence) || /(?:^|\.)fudan\.edu\.cn$/i.test(new URL(url).hostname);
      if (school && EXAM_WORD.test(evidence)) {
        const title = compact(source.label) || decodeURIComponent(new URL(url).pathname.split('/').at(-1));
        candidates.set(url, { sourceId: source.id, title, courseRaw: source.course || courseFromTitle(evidence), pageUrl: url, fileUrl: url, context: 'Search-result metadata only; attachment access and content have not been checked.', materialHint: SUPPORT_WORD.test(title) ? 'answer' : 'exam' });
        stats.directAttachmentCandidates = (stats.directAttachmentCandidates || 0) + 1;
      }
      visited.add(url);
      continue;
    }
    let html;
    try {
      await client.assertAllowed?.(url);
      html = await client.getText(url);
      stats.pagesSucceeded += 1;
      visited.add(url);
    } catch (error) {
      firstError ||= error;
      stats.warnings.push(`${url}: ${error.message}`);
      failed.push({ url, depth });
      continue;
    }
    const $ = load(html);
    const items = source.adapter?.startsWith('fudan-') ? attachments($, source, url) : source.adapter === 'generic' ? genericCandidates($, source, url) : articleCandidate($, source, url);
    for (const item of items) candidates.set(item.fileUrl || item.pageUrl, item);
    for (const item of discoverHtml($, source, url)) discovered.set(item.url, item);
    if (depth >= maxDepth) continue;
    $('a[href]').each((_, node) => {
      const nextUrl = safeUrl($(node).attr('href'), url);
      if (nextUrl && !visited.has(nextUrl) && canFollow(nextUrl, compact($(node).text()), source, url, allowedHosts)) {
        queue.push({ url: nextUrl, depth: depth + 1 });
      }
    });
  }
  if (!stats.pagesSucceeded && firstError && !saved && candidates.size === 0) throw firstError;
  // Many repositories hold copies of these files; only the content shows it.
  if (source.hashFiles) for (const item of candidates.values()) {
    if (!item.fileUrl || item.blobSha) continue;
    try {
      const bytes = await client.getBytes(item.fileUrl);
      Object.assign(item, { blobSha: gitBlobSha(bytes), size: bytes.length });
    } catch (error) { stats.warnings.push(`${item.fileUrl}: ${error.message}`); }
  }
  const pending = [...new Map([...queue, ...failed].filter(item => !visited.has(item.url)).map(item => [item.url, item])).values()];
  stats.pageLimitReached = stats.pagesSeen >= maxPages && queue.some((item) => !visited.has(item.url));
  if (stats.pageLimitReached) stats.warnings.push(`Page limit reached (${maxPages}); source traversal is incomplete.`);
  if (source.kind === 'html' && candidates.size === 0) {
    stats.warnings.push(`No exam materials matched the ${source.adapter || 'unconfigured'} parser; source content may have changed.`);
  }
  stats.candidateCount = candidates.size;
  stats.pendingUrls = pending.length;
  stats.pagesVisitedTotal = visited.size;
  const nextState = pending.length ? { version: 1, sourceFingerprint, queue: pending, visited: [...visited], candidates: [...candidates.values()], discovered: [...discovered.values()] } : null;
  return { candidates: [...candidates.values()], discovered: [...discovered.values()], stats, nextState };
}

/** Links kept in this repository: accepted submissions, and sites that programs may not read. */
async function collectList(source) {
  if (!/^lists\/[\w-]+\.json$/.test(source.items || '')) throw new Error('items must name a file in lists/');
  const items = JSON.parse(await readFile(new URL(`../${source.items}`, import.meta.url), 'utf8'));
  const candidates = items.map(({ title, course, url, file, type, teacher }) => ({
    sourceId: source.id, title, courseRaw: course, pageUrl: url, fileUrl: file, materialType: type, teacherRaw: teacher, login: source.login,
  }));
  return { candidates, discovered: [], stats: { candidateCount: candidates.length, warnings: [] } };
}

export async function collectSource(source, client, options = {}) {
  if (source.kind === 'pending') return { candidates: [], discovered: [], stats: { pending: true, reason: source.reason || 'Dynamic source awaiting a verified adapter.' } };
  // A site or repository that is one material as a whole.
  if (source.kind === 'page') return {
    candidates: [{ sourceId: source.id, title: source.title || source.label, courseRaw: source.course, pageUrl: source.url, materialHint: source.type || 'notes' }],
    discovered: [], stats: { candidateCount: 1, warnings: [] },
  };
  if (source.kind === 'list') return collectList(source);
  if (source.kind === 'square') return collectSquare(source, client);
  if (source.kind === 'fdmath') return collectFdmath(source, client);
  if (source.kind === 'notion') return collectNotion(source, client);
  if (source.kind === 'github-issues') return collectGithubIssues(source, client);
  if (source.kind === 'github' || (source.kind === 'discovery' && source.repo)) return collectGithub(source, client);
  if (source.kind === 'html' || source.kind === 'discovery') return collectHtml(source, client, options);
  throw new Error(`Unsupported source kind: ${source.kind}`);
}
