import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readJson, atomicWrite, readTargets } from './storage.js';
import { buildCoverage } from './normalize.js';

const digest = value => createHash('sha256').update(value).digest('hex').slice(0, 20);
const DAY = 86400000;
const compact = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const courseKey = value => compact(value).normalize('NFKC').replace(/\s/g, '');
const schoolEvidence = /复旦|\bfudan\b|(?:^|[/_ -])fdu(?:[/_ -]|$)/i;
const examEvidence = /试卷|考题|真题|回忆|期中|期末|考试资料|\bexam(?:s|ination)?\b|midterm|\bfinals?\b/i;
const materialEvidence = /课程资料|学习资料|笔记|课程.{0,12}(?:汇总|合集)|lecture[-_ ]?notes|course[-_ ]?(?:notes|materials|resources)|materials|notes|coursera|(?:^|[/_ -])courses(?:[/_ -]|$)/i;
const projectEvidence = /课程(?:设计|项目|大作业|实验)|流水线|贪吃蛇|(?:^|[/_ .-])(?:projects?|pj|labs?|assignments?)(?:[/_ .-]|$)|final[-_ ]*(?:project|pj|lab)/i;
const admissions = /考研|高考|自主招生|入学教育|安全测试|freshman.?test/i;

export function buildQueries(targets, coverage = []) {
  const coverageRank = new Map();
  for (const item of coverage) {
    const key = courseKey(item.course);
    const rank = { missing: 0, course_only: 1, matched: 2 }[item.status] ?? 0;
    coverageRank.set(key, Math.min(coverageRank.get(key) ?? 2, rank));
  }
  const courses = [...new Set(targets.map(t => compact(t.course)).filter(Boolean))]
    .sort((a, b) => (coverageRank.get(courseKey(a)) ?? 0) - (coverageRank.get(courseKey(b)) ?? 0));
  const queries = [
    { query: '复旦 试卷 课程资料', course: '', githubQuery: '复旦 试卷 in:name,description,readme' },
    { query: 'Fudan exam course materials', course: '', githubQuery: 'Fudan exam in:name,description,readme' }
  ];
  for (const course of courses) {
    const literal = course.replaceAll('"', '').slice(0, 100);
    queries.push({ query: `复旦 "${literal}" 期末`, course, githubQuery: `复旦 "${literal}" in:name,description,readme` });
  }
  for (const course of courses) {
    const literal = course.replaceAll('"', '').slice(0, 100);
    queries.push({ query: `复旦 "${literal}" 期中 回忆`, course, githubQuery: `Fudan "${literal}" in:name,description,readme` });
  }
  return queries;
}

function publicUrl(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    const host = url.hostname.toLowerCase();
    if (host === 'localhost' || !host.includes('.') || /(?:\.localhost|\.local|\.internal)$/.test(host) || host.includes(':')) return null;
    if (/^\d+(?:\.\d+){3}$/.test(host)) return null;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) if (/^(?:utm_|fbclid$|gclid$)/i.test(key)) url.searchParams.delete(key);
    return url.href;
  } catch { return null; }
}

function repositoryUrl(value) {
  const safe = publicUrl(value);
  if (!safe) return null;
  const url = new URL(safe);
  if (url.hostname !== 'github.com') return null;
  const match = url.pathname.match(/^\/([\w.-]+)\/([\w.-]+)(?:\/|$)/);
  if (!match || ['topics', 'search', 'login', 'settings', 'orgs', 'users', 'collections'].includes(match[1])) return null;
  const repo = `${match[1]}/${match[2].replace(/\.git$/, '')}`;
  return { repo, url: `https://github.com/${repo}` };
}

function classifyResult(raw, item, provider, searchedAt) {
  const url = publicUrl(raw.url);
  if (!url) return null;
  const repository = repositoryUrl(url);
  const normalizedUrl = repository?.url || url;
  const title = compact(raw.title).slice(0, 500);
  const description = compact(raw.description).slice(0, 2000);
  const evidence = `${title} ${description} ${normalizedUrl}`;
  const school = schoolEvidence.test(evidence) || /(?:^|\.)fudan\.edu\.cn$/i.test(new URL(url).hostname);
  const examText = evidence.replace(/期[中末](?:课程)?(?:项目|大作业|实验)|final[-_ ]*(?:project|pj|assignment|lab)/gi, ' ');
  const exam = examEvidence.test(examText);
  const projectOnly = projectEvidence.test(evidence) && !exam;
  const excluded = admissions.test(`${title} ${description}`);
  const kind = !excluded && !projectOnly && school && repository && (exam || materialEvidence.test(evidence)) ? 'github'
    : !excluded && !projectOnly && school && exam && !repository ? 'html' : 'candidate';
  return {
    url: normalizedUrl, title, description, kind, ...(repository ? { repo: repository.repo } : {}),
    status: kind === 'candidate' ? 'candidate' : 'eligible', priority: kind === 'candidate' ? 2 : exam ? 0 : 1,
    reason: excluded ? 'Admission/safety-test material is outside the undergraduate course scope'
      : projectOnly ? 'Standalone course project/lab with no explicit exam-material evidence'
        : !school ? 'Result does not independently establish a Fudan affiliation'
        : kind === 'candidate' ? 'No sufficient exam/course-material evidence' : 'Fudan affiliation and material evidence in the search result; contents still require collection',
    provenance: [{ provider, query: item.query, course: item.course, searchedAt }]
  };
}

function sourceFor(candidate) {
  const id = `search-${digest(candidate.url)}`;
  if (candidate.kind === 'github') return { id, label: candidate.repo, kind: 'github', repo: candidate.repo, url: candidate.url, discoveredBy: 'search' };
  if (candidate.kind !== 'html') return null;
  const url = new URL(candidate.url);
  // A query term is not proof that a page belongs to that course.
  const course = candidate.provenance.map(p => p.course).find(c => c && `${candidate.title} ${candidate.description}`.includes(c));
  return {
    id, label: candidate.title || url.hostname, description: candidate.description, kind: 'html', adapter: 'generic', url: candidate.url,
    seedUrls: [candidate.url], allowedHosts: [url.hostname], pathPrefixes: [url.pathname.replace(/[^/]*$/, '') || '/'],
    maxPages: 20, maxDepth: 1, ...(course ? { course } : {}), discoveredBy: 'search'
  };
}

function bounded(value, fallback, maximum, label) {
  const n = value == null ? fallback : Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > maximum) throw new Error(`${label} must be an integer from 1 to ${maximum}`);
  return n;
}

async function githubSearch(item, client, count) {
  const url = new URL('https://api.github.com/search/repositories');
  url.searchParams.set('q', item.githubQuery || item.query);
  url.searchParams.set('per_page', String(count));
  url.searchParams.set('page', '1');
  const data = await client.getJson(url.href);
  if (!Array.isArray(data.items)) throw new Error('GitHub search returned no items array');
  return { results: data.items.slice(0, count).map(r => ({ url: r.html_url, title: r.full_name || r.name, description: r.description })), total: data.total_count ?? null, truncated: Boolean(data.incomplete_results) || Number(data.total_count) > count };
}

async function braveSearch(item, key, count, fetchImpl) {
  const url = new URL('https://api.search.brave.com/res/v1/web/search');
  url.searchParams.set('q', item.query);
  url.searchParams.set('count', String(count));
  url.searchParams.set('search_lang', 'zh-hans');
  let response;
  try {
    response = await fetchImpl(url.href, { headers: { Accept: 'application/json', 'X-Subscription-Token': key }, redirect: 'error', signal: AbortSignal.timeout(25000) });
  } catch {
    throw new Error('Brave search request failed (network or timeout)');
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Brave search HTTP ${response.status}`);
  }
  let data;
  try { data = await response.json(); } catch { throw new Error('Brave search returned invalid JSON'); }
  const results = data.web?.results;
  if (results !== undefined && !Array.isArray(results)) throw new Error('Brave search returned an invalid results array');
  return { results: (results || []).slice(0, count).map(r => ({ url: r.url, title: r.title, description: r.description })), total: null, truncated: Boolean(data.query?.more_results_available) };
}

export async function discoverSources({ root, client, options = {}, log = console.log }) {
  const provider = options.provider || 'github';
  if (!['github', 'brave'].includes(provider)) throw new Error('Search provider must be github or brave');
  const maxQueries = bounded(options.maxQueries, 5, 50, 'maxQueries');
  const maxResults = bounded(options.maxResults, 20, 20, 'maxResults');
  const maxSources = bounded(options.maxSources, 10, 50, 'maxSources');
  const key = provider === 'brave' && !options.offline ? options.braveApiKey ?? process.env.BRAVE_SEARCH_API_KEY : null;
  if (provider === 'brave' && !options.offline && !key) throw new Error('BRAVE_SEARCH_API_KEY is required for Brave web search; billing is through your Brave account. Use --provider github for key-free repository discovery.');
  const statePath = join(root, 'data/search-state.json');
  const resultPath = join(root, 'data/search-results.json');
  const state = await readJson(statePath, { schemaVersion: 1, queries: {} });
  if (!state.queries || typeof state.queries !== 'object') throw new Error('Invalid search state');
  const previous = await readJson(resultPath, { schemaVersion: 1, candidates: [] });
  const candidates = new Map(previous.candidates.map(c => {
    const proof = c.provenance?.[0] || { query: '', course: '', provider: 'unknown' };
    const current = classifyResult(c, proof, proof.provider, c.lastSeenAt || c.firstSeenAt || null);
    return current ? [c.url, { ...c, kind: current.kind, status: current.status, reason: current.reason, priority: current.priority }] : null;
  }).filter(Boolean));
  const targetList = await readTargets(root);
  const dataset = await readJson(join(root, 'data/exams.json'), { records: [] });
  let queries = buildQueries(targetList, buildCoverage(dataset.records || [], targetList));
  if (options.course) {
    const filter = courseKey(options.course);
    queries = queries.filter(q => courseKey(q.course).includes(filter));
    if (!queries.length) {
      queries = buildQueries([{ course: compact(options.course) }], []).filter(q => q.course);
    }
  }
  const now = new Date().toISOString();
  const millis = Date.parse(now);
  const keyed = queries.map(q => ({ ...q, id: `${provider}:${digest(provider === 'github' ? q.githubQuery : q.query)}` }));
  const unattempted = keyed.filter(q => !state.queries[q.id]);
  const retries = keyed.filter(q => state.queries[q.id]?.status === 'error' && Date.parse(state.queries[q.id].retryAfter || 0) <= millis);
  const stale = keyed.filter(q => state.queries[q.id]?.status === 'ok' && millis - Date.parse(state.queries[q.id].lastSuccessAt) >= 7 * DAY);
  const selected = options.offline ? [] : [...unattempted, ...retries, ...stale].slice(0, maxQueries);
  const report = { provider, offline: Boolean(options.offline), startedAt: now, plannedQueries: keyed.length, attempted: 0, succeeded: 0, failed: 0, resultsSeen: 0, newlyDiscovered: 0, generatedSources: 0, errors: [], exhausted: !selected.length && !options.offline, billing: provider === 'brave' ? 'Your Brave Search API account; no model API is used' : 'GitHub repository search; anonymous API rate limits apply', queries: [] };

  for (const item of selected) {
    if (provider === 'brave' && report.attempted > 0) await new Promise(resolve => setTimeout(resolve, 1100));
    report.attempted++;
    log(`[search:${provider}] ${item.query}`);
    try {
      const result = provider === 'github' ? await githubSearch(item, client, maxResults) : await braveSearch(item, key, maxResults, options.fetchImpl || fetch);
      const searchedAt = new Date().toISOString();
      let accepted = 0;
      for (const raw of result.results) {
        const found = classifyResult(raw, item, provider, searchedAt);
        if (!found) continue;
        accepted++;
        const existing = candidates.get(found.url);
        const provenance = [...(existing?.provenance || [])];
        const newProof = found.provenance[0];
        const proofIndex = provenance.findIndex(p => p.provider === provider && p.query === item.query);
        if (proofIndex < 0) provenance.push(newProof); else provenance[proofIndex] = newProof;
        if (!existing) report.newlyDiscovered++;
        const evidence = existing && existing.kind !== 'candidate' && found.kind === 'candidate' ? existing : found;
        candidates.set(found.url, { ...(existing || {}), ...evidence, provenance, firstSeenAt: existing?.firstSeenAt || searchedAt, lastSeenAt: searchedAt });
      }
      const old = state.queries[item.id];
      state.queries[item.id] = { provider, query: item.query, providerQuery: provider === 'github' ? item.githubQuery : item.query, course: item.course, status: 'ok', attempts: (old?.attempts || 0) + 1, lastAttemptAt: searchedAt, lastSuccessAt: searchedAt, resultCount: result.results.length, totalAvailable: result.total, truncated: result.truncated };
      report.resultsSeen += result.results.length;
      report.succeeded++;
      report.queries.push({ query: item.query, status: 'ok', results: result.results.length, acceptedUrls: accepted, truncated: result.truncated });
    } catch (error) {
      let message = compact(error.message).slice(0, 500);
      if (key) message = message.replaceAll(key, '[redacted]');
      const old = state.queries[item.id];
      state.queries[item.id] = { ...(old || {}), provider, query: item.query, course: item.course, status: 'error', attempts: (old?.attempts || 0) + 1, lastAttemptAt: new Date().toISOString(), retryAfter: new Date(Date.now() + 60 * 60000).toISOString(), error: message };
      report.failed++;
      report.errors.push({ query: item.query, message });
      report.queries.push({ query: item.query, status: 'error', error: message });
      log(`[search-error:${provider}] ${message}`);
      // A provider outage or exhausted quota should not consume every remaining query.
      break;
    }
    await atomicWrite(statePath, JSON.stringify(state, null, 2) + '\n');
    await atomicWrite(resultPath, JSON.stringify({ schemaVersion: 1, updatedAt: new Date().toISOString(), candidates: [...candidates.values()] }, null, 2) + '\n');
  }

  const registered = [...await readJson(join(root, 'sources.json'), []), ...await readJson(join(root, 'data/auto-sources.json'), []), ...await readJson(join(root, 'data/search-sources.json'), [])];
  const knownUrls = new Set(registered.map(s => repositoryUrl(s.url)?.url || publicUrl(s.url)));
  const sources = [...candidates.values()].filter(c => !knownUrls.has(c.url)).sort((a, b) => (a.priority ?? 2) - (b.priority ?? 2)).map(sourceFor).filter(Boolean).slice(0, maxSources);
  report.generatedSources = sources.length;
  report.finishedAt = new Date().toISOString();
  if (!options.offline) {
    state.lastRun = report;
    await atomicWrite(statePath, JSON.stringify(state, null, 2) + '\n');
    await atomicWrite(resultPath, JSON.stringify({ schemaVersion: 1, updatedAt: report.finishedAt, candidates: [...candidates.values()] }, null, 2) + '\n');
  }
  return { sources, candidates: [...candidates.values()], report };
}
