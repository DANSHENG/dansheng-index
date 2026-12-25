import test from 'node:test';
import assert from 'node:assert/strict';
import { collectSource } from '../src/adapters.js';

function fixtureClient({ json = {}, text = {} } = {}) {
  const calls = [];
  const get = async (map, url) => {
    calls.push(url);
    if (!(url in map)) throw new Error(`Fixture missing: ${url}`);
    if (map[url] instanceof Error) throw map[url];
    return map[url];
  };
  return { calls, getJson: (url) => get(json, url), getText: (url) => get(text, url) };
}

function githubFixture(tree) {
  const api = 'https://api.github.com/repos/victkk/FDU-Sharing';
  return {
    [`${api}`]: { default_branch: 'main' },
    [`${api}/commits/main`]: { sha: 'commit1', commit: { tree: { sha: 'tree1' } } },
    [`${api}/git/trees/tree1?recursive=1`]: { tree, truncated: false },
  };
}

test('GitHub uses pinned commits, UTF-8 paths, and filters non-exam images', async () => {
  const source = { id: 'sharing', kind: 'github', repo: 'victkk/FDU-Sharing', url: 'https://github.com/victkk/FDU-Sharing' };
  const client = fixtureClient({ json: githubFixture([
    { type: 'blob', path: 'public/resources/大学物理/期中+答案.pdf', sha: 'blob1', size: 1000 },
    { type: 'blob', path: 'public/resources/大学物理/期末/1.png', sha: 'blob2', size: 100 },
    { type: 'blob', path: 'public/resources/大学物理/笔记/figures/2.png', sha: 'blob3', size: 100 },
    { type: 'blob', path: 'public/resources/大学物理/期末.txt', sha: 'empty', size: 0 },
  ]) });
  const result = await collectSource(source, client);
  assert.equal(result.candidates.length, 2);
  assert.equal(result.candidates[0].courseRaw, '大学物理');
  assert.equal(result.candidates[0].commit, 'commit1');
  assert.match(result.candidates[0].fileUrl, /\/commit1\/.*%E6%9C%9F.*%2B/);
  assert.equal(result.stats.filesSeen, 4);
});

test('a file kept in Git LFS is opened on its page, not by the address of its pointer', async () => {
  const source = { id: 'sharing', kind: 'github', repo: 'victkk/FDU-Sharing' };
  const { candidates: [candidate] } = await collectSource(source, fixtureClient({ json: githubFixture([{ type: 'blob', path: 'public/resources/大学物理/2023期末.pdf', sha: 'blob1', size: 132 }]) }));
  assert.equal(candidate.fileUrl, undefined);
  assert.match(candidate.pageUrl, /\/blob\/commit1\//);
});

test('truncated recursive GitHub trees are traversed without silently losing files', async () => {
  const source = { id: 'sharing', kind: 'github', repo: 'victkk/FDU-Sharing' };
  const api = 'https://api.github.com/repos/victkk/FDU-Sharing/git/trees/';
  const json = githubFixture([]);
  json[`${api}tree1?recursive=1`] = { tree: [], truncated: true };
  json[`${api}tree1`] = { tree: [{ type: 'tree', path: '试卷', sha: 'tree2' }], truncated: false };
  json[`${api}tree2`] = { tree: [{ type: 'blob', path: '期末.pdf', sha: 'blob1', size: 20 }], truncated: false };
  const result = await collectSource(source, fixtureClient({ json }));
  assert.equal(result.candidates[0].path, '试卷/期末.pdf');
  assert.equal(result.stats.treeRequests, 3);
  json[`${api}tree2`].truncated = true;
  await assert.rejects(collectSource(source, fixtureClient({ json })), /non-recursive tree is truncated/);
});

test('GitHub honors course overrides and preserves surrounding discovery evidence', async () => {
  const source = { id: 'sharing', kind: 'github', repo: 'victkk/FDU-Sharing', course: '高等数学A下' };
  const json = githubFixture([
    { type: 'blob', path: '期末.pdf', sha: 'blob1', size: 100 },
    { type: 'blob', path: 'README.md', sha: 'readme1', size: 100 },
  ]);
  const text = { 'https://raw.githubusercontent.com/victkk/FDU-Sharing/commit1/README.md': '1. [Author] FDU-CS: 复旦计算机课程考试试卷 [Github](https://github.com/example/fdu-exams)' };
  const result = await collectSource(source, fixtureClient({ json, text }));
  assert.equal(result.candidates[0].courseRaw, '高等数学A下');
  assert.equal(result.discovered[0].title, '[Author] FDU-CS: 复旦计算机课程考试试卷 Github');
  assert.equal(result.discovered[0].repo, 'example/fdu-exams');
});

test('renamed GitHub repositories use canonical URLs and nested Markdown course directories', async () => {
  const requested = 'Snivallus/-FDU-Course-Notes-2024-Fall-';
  const canonical = 'Snivallus/FDU-Course-Notes-2024-2025';
  const api = `https://api.github.com/repos/${canonical}`;
  const client = fixtureClient({ json: {
    [`https://api.github.com/repos/${requested}`]: { default_branch: 'main', full_name: canonical },
    [`${api}/commits/main`]: { sha: 'commit1', commit: { tree: { sha: 'tree1' } } },
    [`${api}/git/trees/tree1?recursive=1`]: { truncated: false, tree: [
      { type: 'blob', path: 'Markdown 源码临时目录/统计学基础Ⅰ数理统计/Homework/考试/期末考试 (2025 春).md', sha: 'blob1', size: 100 },
    ] },
  } });
  const result = await collectSource({ id: 'renamed', kind: 'github', repo: requested }, client);
  assert.equal(result.stats.canonicalRepo, canonical);
  assert.equal(result.candidates[0].courseRaw, '统计学基础Ⅰ数理统计');
  assert.ok(result.candidates[0].fileUrl.startsWith(`https://raw.githubusercontent.com/${canonical}/commit1/`));
  assert.ok(result.candidates[0].pageUrl.startsWith(`https://github.com/${canonical}/blob/commit1/`));
});

test('single-course data structure repository does not use Exam_preparations as course', async () => {
  const repo = 'garyagasa/DataStructure_2025Fall';
  const api = `https://api.github.com/repos/${repo}`;
  const client = fixtureClient({ json: {
    [api]: { default_branch: 'master' },
    [`${api}/commits/master`]: { sha: 'commit1', commit: { tree: { sha: 'tree1' } } },
    [`${api}/git/trees/tree1?recursive=1`]: { truncated: false, tree: [
      { type: 'blob', path: 'Exam_preparations/final/2023/2023ds_final_answer.pdf', sha: 'blob1', size: 100 },
    ] },
  } });
  const result = await collectSource({ id: 'ds', kind: 'github', repo }, client);
  assert.equal(result.candidates[0].courseRaw, '数据结构');
});

test('official mathematical analysis table preserves course and answer relationships', async () => {
  const url = 'https://math.fudan.edu.cn/anal/34391/list.htm';
  const source = { id: 'anal', kind: 'html', adapter: 'fudan-math', url };
  const html = '<div class="wp_articlecontent"><table><tr><td><a href="/paper.pdf">试卷二</a></td><td><a href="/answer.pdf">解答</a></td><td>数学分析II</td></tr></table></div><a href="/logo.pdf">标识</a>';
  const result = await collectSource(source, fixtureClient({ text: { [url]: html } }));
  assert.equal(result.candidates.length, 2);
  assert.equal(result.candidates[0].courseRaw, '数学分析II');
  assert.equal(result.candidates[1].title, '数学分析II 试卷二 解答');
  assert.equal(result.candidates[1].materialHint, 'answer');
  assert.equal(result.candidates[0].fileUrl, 'https://math.fudan.edu.cn/paper.pdf');
});

test('HTML exam title supplies exam year rather than page publication year', async () => {
  const url = 'https://kmath.cn/m/papername.aspx?paperid=1218';
  const source = { id: 'kmath', kind: 'html', adapter: 'kmath', url };
  const client = fixtureClient({ text: { [url]: '<span id="lbl_title">复旦大学《高等数学C下》2018期末考试试卷</span><p>发布日期2024/12/22</p>' } });
  const result = await collectSource(source, client);
  assert.equal(result.candidates[0].courseRaw, '高等数学C下');
  assert.match(result.candidates[0].title, /2018/);
  assert.doesNotMatch(result.candidates[0].context, /2024/);
});

test('blog marks actual problem articles as partial and excludes score analyses', async () => {
  const url = 'https://www.cnblogs.com/torsor/p/1.html';
  const next = 'https://www.cnblogs.com/torsor/p/2.html';
  const source = { id: 'torsor', kind: 'html', adapter: 'torsor', url };
  const client = fixtureClient({ text: {
    [url]: '<a id="cb_post_title_url">2024-2025高等代数II期末考试情况分析</a><a href="/torsor/p/2.html">第七题</a><a href="https://evil.test/x">高代试题</a><a href="/other/p/3.html">高代试题</a>',
    [next]: '<a id="cb_post_title_url">2024-2025高等代数II期末考试第七题</a>',
  } });
  const result = await collectSource(source, client);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].materialHint, 'partial');
  assert.equal(result.candidates[0].courseRaw, '高等代数II');
  assert.deepEqual(client.calls, [url, next]);
});

test('crawl budgets and cross-site boundaries are enforced', async () => {
  const url = 'https://kmath.cn/m/papername.aspx?paperid=1';
  const next = 'https://kmath.cn/m/papername.aspx?paperid=2';
  const third = 'https://kmath.cn/m/papername.aspx?paperid=3';
  const source = { id: 'kmath', kind: 'html', adapter: 'kmath', url, maxPages: 2 };
  const client = fixtureClient({ text: {
    [url]: `<span id="lbl_title">复旦高等数学期末试卷</span><a href="${next}">复旦试卷</a><a href="https://example.com/paperid=4">复旦试卷</a>`,
    [next]: `<span id="lbl_title">复旦高等数学期中试卷</span><a href="${third}">复旦试卷</a>`,
  } });
  const result = await collectSource(source, client);
  assert.equal(result.candidates.length, 2);
  assert.equal(result.stats.pageLimitReached, true);
  assert.match(result.stats.warnings[0], /Page limit reached/);
  assert.deepEqual(client.calls, [url, next]);
});

test('unexpected empty HTML parses are reported while discovery emptiness is legitimate', async () => {
  const url = 'https://kmath.cn/paper1';
  const client = fixtureClient({ text: { [url]: '<title>登录</title><p>页面已变更</p>' } });
  const empty = await collectSource({ id: 'kmath', kind: 'html', adapter: 'kmath', url }, client);
  assert.equal(empty.candidates.length, 0);
  assert.match(empty.stats.warnings[0], /No exam materials matched/);
  const discovery = await collectSource({ id: 'guide', kind: 'discovery', url }, client);
  assert.deepEqual(discovery.stats.warnings, []);
});

test('all failed pages throw while partial failures are reported', async () => {
  const good = 'https://kmath.cn/paper1';
  const bad = 'https://kmath.cn/paper2';
  const source = { id: 'kmath', kind: 'html', adapter: 'kmath', url: good, seedUrls: [good, bad] };
  const client = fixtureClient({ text: { [good]: '<title>复旦高等数学期末试卷</title>', [bad]: new Error('timeout') } });
  const result = await collectSource(source, client);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.stats.warnings.length, 1);
  await assert.rejects(collectSource({ ...source, seedUrls: [bad] }, client), /timeout/);
});

test('Notion pending is explicit and makes no network call', async () => {
  const client = fixtureClient();
  const result = await collectSource({ id: 'notion', kind: 'pending' }, client);
  assert.equal(result.stats.pending, true);
  assert.equal(result.candidates.length, 0);
  assert.equal(client.calls.length, 0);
});

test('directory discovery returns repositories without treating course links as exams', async () => {
  const url = 'https://fduguidebook.com/study/';
  const html = '<a href="https://github.com/openFudan/fudan-coursera">复旦课程资料</a><a href="https://github.com/openFudan/fudan-coursera/tree/master">重复</a><a href="javascript:alert(1)">试卷</a><a href="https://same-smile-119.notion.site/FDU-123">FDU开放题库</a>';
  const result = await collectSource({ id: 'guide', kind: 'discovery', url }, fixtureClient({ text: { [url]: html } }));
  assert.equal(result.candidates.length, 0);
  assert.equal(result.discovered.length, 2);
  assert.equal(result.discovered[0].repo, 'openFudan/fudan-coursera');
  assert.equal(result.discovered[1].kind, 'pending');
});

test('numeric scan pages aggregate into one incomplete material with ordered assets', async () => {
  const source = { id: 'sharing', kind: 'github', repo: 'victkk/FDU-Sharing' };
  const client = fixtureClient({ json: githubFixture([
    { type: 'blob', path: 'public/resources/大学物理/2023期中/10.png', sha: 'ten', size: 100 },
    { type: 'blob', path: 'public/resources/大学物理/2023期中/2.jpg', sha: 'two', size: 100 },
    { type: 'blob', path: 'public/resources/大学物理/2023期中/1.jpg', sha: 'one', size: 100 },
    { type: 'blob', path: 'public/resources/大学物理/2023期中/期中答案.pdf', sha: 'answers', size: 100 },
    { type: 'blob', path: 'public/resources/大学物理/笔记/1.jpg', sha: 'notes', size: 100 },
  ]) });
  const result = await collectSource(source, client);
  assert.equal(result.candidates.length, 2);
  const group = result.candidates.find(c => c.mediaType === 'scan_group');
  assert.equal(group.materialHint, 'partial');
  assert.equal(group.fileUrl, undefined);
  assert.deepEqual(group.assets.map(a => a.blobSha), ['one', 'two', 'ten']);
  assert.match(group.pageUrl, /\/tree\/commit1\//);
  assert.equal(result.stats.scanPages, 3);
});

test('note assets are not grouped as exams and mock scan groups remain mock materials', async () => {
  const source = { id: 'sharing', kind: 'github', repo: 'victkk/FDU-Sharing' };
  const client = fixtureClient({ json: githubFixture([
    { type: 'blob', path: 'public/resources/互联网体系结构/互联网体系结构-期末笔记/互联网体系结构.assets/1.png', sha: 'asset', size: 100 },
    { type: 'blob', path: 'public/resources/互联网体系结构/期末笔记/1.jpg', sha: 'note', size: 100 },
    { type: 'blob', path: 'public/resources/集合与图论/集合与图论样卷/10.jpg', sha: 'mock1', size: 100 },
    { type: 'blob', path: 'public/resources/集合与图论/集合与图论样卷/11.jpg', sha: 'mock2', size: 100 },
    { type: 'blob', path: 'public/resources/线性代数/笔记与习题/2024期末试卷/1.jpg', sha: 'paper', size: 100 },
  ]) });
  const result = await collectSource(source, client);
  const groups = result.candidates.filter(c => c.mediaType === 'scan_group');
  assert.equal(groups.length, 2);
  assert.ok(groups.every(c => !c.path.includes('互联网体系结构')));
  assert.equal(groups.find(c => c.courseRaw === '集合与图论').materialHint, 'mock');
  assert.equal(groups.find(c => c.courseRaw === '线性代数').materialHint, 'partial');
});

test('course code prefixes are removed from inferred course labels', async () => {
  const repo = 'Su-Zi-Zhan/FDU-SDS-Lecture-Notes';
  const api = `https://api.github.com/repos/${repo}`;
  const client = fixtureClient({ json: {
    [api]: { default_branch: 'main' },
    [`${api}/commits/main`]: { sha: 'commit1', commit: { tree: { sha: 'tree1' } } },
    [`${api}/git/trees/tree1?recursive=1`]: { tree: [{ type: 'blob', path: 'MATH10003.01-高等线性代数/finals/final-2026.pdf', sha: 'blob', size: 100 }], truncated: false },
  } });
  const result = await collectSource({ id: 'sds', kind: 'github', repo }, client);
  assert.equal(result.candidates[0].courseRaw, '高等线性代数');
});

test('GitHub issues index stable attachments from bodies and bounded comments, without aliasing the repository', async () => {
  const repo = 'victkk/FDU-Sharing';
  const api = `https://api.github.com/repos/${repo}`;
  const fileUrl = 'https://github.com/user-attachments/files/27567500/2026.pdf';
  const commentFile = 'https://github.com/user-attachments/files/123/answer.pdf';
  const client = fixtureClient({ json: {
    [`${api}/issues?state=all&per_page=100&page=1`]: [
      { number: 20, html_url: `https://github.com/${repo}/issues/20`, title: 'A new test paper for mathematics analysis', body: `[2026数学分析第二学期期中考试（张巍老师）.pdf](${fileUrl})`, comments: 1 },
      { number: 21, title: '数学试卷', body: `[期末.pdf](${fileUrl})`, pull_request: {}, comments: 0 },
    ],
    [`${api}/issues/20/comments?per_page=100&page=1`]: [{ html_url: `https://github.com/${repo}/issues/20#issuecomment-1`, body: `[2026数学分析期中答案.pdf](${commentFile})` }],
  } });
  const result = await collectSource({ id: 'sharing-issues', kind: 'github-issues', repo }, client);
  assert.equal(result.candidates.length, 2);
  assert.equal(result.candidates[0].fileUrl, fileUrl);
  assert.equal(result.candidates[0].teacherRaw, '张巍');
  assert.equal(result.candidates[0].courseRaw, '数学分析');
  assert.equal(result.stats.skippedPullRequests, 1);
  assert.equal(result.stats.canonicalRepo, undefined);
});

test('issue pagination and comment failures are reported as incomplete', async () => {
  const repo = 'owner/repo';
  const api = `https://api.github.com/repos/${repo}`;
  const issues = Array.from({ length: 100 }, (_, i) => ({ number: i + 1, title: '试卷', body: '', comments: i === 0 ? 1 : 0 }));
  const client = fixtureClient({ json: {
    [`${api}/issues?state=all&per_page=100&page=1`]: issues,
    [`${api}/issues/1/comments?per_page=100&page=1`]: new Error('comment timeout'),
  } });
  const result = await collectSource({ id: 'issues', kind: 'github-issues', repo, maxPages: 1 }, client);
  assert.ok(result.stats.warnings.some(w => /Issue page limit/.test(w)));
  assert.ok(result.stats.warnings.some(w => /comment timeout/.test(w)));
  await assert.rejects(collectSource({ id: 'issues', kind: 'github-issues', repo }, fixtureClient()), /Fixture missing/);
});

test('generic pages require Fudan evidence and actual questions, but retain contextual attachment links', async () => {
  const url = 'https://example.org/exams';
  const source = { id: 'generic', kind: 'html', adapter: 'generic', url, maxDepth: 0 };
  const html = '<title>复旦大学高等代数期末试卷</title><main><p><a href="paper.pdf">2025高等代数期末试卷.pdf</a></p></main>';
  const result = await collectSource(source, fixtureClient({ text: { [url]: html } }));
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].fileUrl, 'https://example.org/paper.pdf');
  assert.equal(result.candidates[0].courseRaw, '高等代数');
  const navigation = await collectSource(source, fixtureClient({ text: { [url]: '<title>复旦期末资料导航</title><nav>1. 证明 2. 计算 3. 求解</nav>' } }));
  assert.equal(navigation.candidates.length, 0);
  const otherSchool = await collectSource(source, fixtureClient({ text: { [url]: html.replace('复旦', '南开') } }));
  assert.equal(otherSchool.candidates.length, 0);
});

test('generic article text is indexed only with sufficient question evidence', async () => {
  const url = 'https://example.org/exam';
  const text = '<title>复旦大学高等代数2025期末试卷</title><article>' + ['1. 证明矩阵A的特征值为正数。', '2. 计算线性变换的核和像，并求出一组基。', '3. 求解线性方程组，并说明解的结构。', '4. 证明实对称矩阵在正交基下可以对角化。', '5. 计算行列式的值，给出完整推导过程。', '6. 证明上述变换是线性变换，并求其矩阵表示。'].join(' ') + '</article>';
  const result = await collectSource({ id: 'generic', kind: 'html', adapter: 'generic', url }, fixtureClient({ text: { [url]: text } }));
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].materialHint, 'exam');
  assert.equal(result.candidates[0].fileUrl, undefined);
});

test('torsor archive pagination and article links stay within the configured budget', async () => {
  const root = 'https://www.cnblogs.com/torsor/';
  const page2 = `${root}?page=2`;
  const article = `${root}p/123.html`;
  const source = { id: 'torsor', kind: 'html', adapter: 'torsor', url: root, pathPrefixes: ['/torsor/'], maxPages: 3 };
  const client = fixtureClient({ text: {
    [root]: '<title>谢启鸿博客</title><a href="?page=2">下一页</a>',
    [page2]: '<title>谢启鸿博客</title><a href="/torsor/p/123.html">高等代数期末第七题</a>',
    [article]: '<a id="cb_post_title_url">2026高等代数期末第七题</a>',
  } });
  const result = await collectSource(source, client);
  assert.equal(result.candidates.length, 1);
  assert.deepEqual(client.calls, [root, page2, article]);
});

test('HTML sources honor an available robots guard before fetching', async () => {
  const url = 'https://example.org/blocked';
  const client = fixtureClient({ text: { [url]: '<title>复旦高数期末试卷</title>' } });
  client.assertAllowed = async () => { throw new Error('robots disallow'); };
  await assert.rejects(collectSource({ id: 'blocked', kind: 'html', adapter: 'generic', url }, client), /robots disallow/);
  assert.equal(client.calls.length, 0);
});

test('generic direct attachment search results are indexed without parsing binary bytes as HTML', async () => {
  const url = 'https://example.org/2026.pdf';
  const client = fixtureClient();
  const result = await collectSource({ id: 'search', kind: 'html', adapter: 'generic', url, label: '高等代数2026期末试卷', description: '复旦大学公开资料' }, client);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].fileUrl, url);
  assert.equal(result.candidates[0].courseRaw, '高等代数');
  assert.match(result.candidates[0].context, /metadata only/);
  assert.equal(result.stats.directAttachmentCandidates, 1);
  assert.equal(client.calls.length, 0);
  const unrelated = await collectSource({ id: 'other', kind: 'html', adapter: 'generic', url, label: '南开高代期末试卷' }, client);
  assert.equal(unrelated.candidates.length, 0);
});

test('HTML frontier resumes after a page budget and retains prior candidates until completion', async () => {
  const first = 'https://kmath.cn/m/papername.aspx?paperid=1';
  const second = 'https://kmath.cn/m/papername.aspx?paperid=2';
  const third = 'https://kmath.cn/m/papername.aspx?paperid=3';
  const source = { id: 'kmath', kind: 'html', adapter: 'kmath', url: first, maxPages: 1 };
  const text = {
    [first]: `<title>复旦高数期末试卷一</title><a href="${second}">复旦试卷二</a>`,
    [second]: `<title>复旦高数期末试卷二</title><a href="${third}">复旦试卷三</a>`,
    [third]: '<title>复旦高数期末试卷三</title>',
  };
  const one = await collectSource(source, fixtureClient({ text }));
  assert.equal(one.candidates.length, 1);
  assert.equal(one.stats.pendingUrls, 1);
  const nextClient = fixtureClient({ text });
  const two = await collectSource(source, nextClient, { crawlState: one.nextState });
  assert.deepEqual(nextClient.calls, [second]);
  assert.equal(two.candidates.length, 2);
  const three = await collectSource(source, fixtureClient({ text }), { crawlState: two.nextState });
  assert.equal(three.candidates.length, 3);
  assert.equal(three.nextState, null);
  assert.deepEqual(three.stats.warnings, []);
  assert.equal(three.stats.pagesVisitedTotal, 3);
});

test('failed frontier pages remain retryable and source configuration changes restart discovery', async () => {
  const first = 'https://kmath.cn/m/papername.aspx?paperid=1';
  const second = 'https://kmath.cn/m/papername.aspx?paperid=2';
  const source = { id: 'kmath', kind: 'html', adapter: 'kmath', url: first, maxPages: 1 };
  const text = { [first]: `<title>复旦高数期末试卷</title><a href="${second}">复旦试卷</a>`, [second]: new Error('temporary error') };
  const initial = await collectSource(source, fixtureClient({ text }));
  const failed = await collectSource(source, fixtureClient({ text }), { crawlState: initial.nextState });
  assert.equal(failed.candidates.length, 1);
  assert.equal(failed.nextState.queue[0].url, second);
  assert.ok(!failed.nextState.visited.includes(second));
  text[second] = '<title>复旦高数期末试卷二</title>';
  const retried = await collectSource(source, fixtureClient({ text }), { crawlState: failed.nextState });
  assert.equal(retried.candidates.length, 2);
  assert.equal(retried.nextState, null);
  const freshClient = fixtureClient({ text });
  const fresh = await collectSource({ ...source, course: '高等数学' }, freshClient, { crawlState: initial.nextState });
  assert.equal(fresh.stats.resumed, false);
  assert.equal(freshClient.calls[0], first);
});

test('photos named by a camera or chat app count as scans of the exam folder they are in', async () => {
  const source = { id: 'sharing', kind: 'github', repo: 'victkk/FDU-Sharing' };
  const photo = (path, sha) => ({ type: 'blob', path, sha, size: 100 });
  const { candidates } = await collectSource(source, fixtureClient({ json: githubFixture([
    photo('有机化学/2023期末试卷/IMG_20230101_1.jpg', 'a'), photo('有机化学/2023期末试卷/微信图片_20230101120000.jpg', 'b'),
    photo('有机化学/实验/IMG_20230102_1.jpg', 'c'),
  ]) }));
  assert.equal(candidates.length, 1);
  assert.deepEqual(candidates[0].assets.map(asset => asset.blobSha).sort(), ['a', 'b']);
});

test('sources.json can limit the paths of a repository and name their courses', async () => {
  const source = { id: 'sharing', kind: 'github', repo: 'victkk/FDU-Sharing', include: '^往年卷/', exclude: '论文', courses: { 'OS\\d\\d': '操作系统', '^往年卷/图论': '集合与图论' } };
  const { candidates } = await collectSource(source, fixtureClient({ json: githubFixture([
    { type: 'blob', path: '往年卷/OS18年期末.pdf', sha: 'a', size: 100 },
    { type: 'blob', path: '往年卷/图论/2014期末.pdf', sha: 'b', size: 100 },
    { type: 'blob', path: '往年卷/期末论文.pdf', sha: 'c', size: 100 },
    { type: 'blob', path: '其他/2020期末.pdf', sha: 'd', size: 100 },
  ]) }));
  assert.deepEqual(candidates.map(item => item.courseRaw), ['操作系统', '集合与图论']);
});

test('official calculus pages name the course, and hashed files merge with repository copies', async () => {
  const url = 'https://math.fudan.edu.cn/gdsx/34377/list.htm';
  const source = { id: 'calculus', kind: 'html', adapter: 'fudan-calculus', url, hashFiles: true };
  const html = '<title>高等数学A（上）</title><div class="wp_articlecontent"><table><tr><td><a href="/a.pdf">2008秋季期末试题</a></td><td><a href="/b.pdf">解答</a></td></tr><tr><td><a href="/c.pdf">2009秋季试题</a></td><td><a href="/d.pdf">2009秋季试题答案</a></td></tr></table></div>';
  const client = fixtureClient({ text: { [url]: html } });
  client.getBytes = async file => { if (file.endsWith('/d.pdf')) throw new Error('HTTP 500'); return Buffer.from('hello\n'); };
  const { candidates, stats } = await collectSource(source, client);
  assert.deepEqual(candidates.map(item => item.title), ['高等数学A上 2008秋季期末试题', '高等数学A上 2008秋季期末试题 解答', '高等数学A上 2009秋季试题', '高等数学A上 2009秋季试题答案']);
  assert.equal(candidates[0].blobSha, 'ce013625030ba8dba906f756967f9e9ca394464a'); // git hash-object
  assert.equal(candidates[3].blobSha, undefined);
  assert.equal(stats.warnings.length, 1);
});
