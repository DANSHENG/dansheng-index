import { mkdir, open, rm } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HttpClient, safeHttpUrl, verifyOrigin } from './http.js';
import { readJson, atomicWrite } from './storage.js';
import { collectSource } from './adapters.js';
import { normalizeCandidate, mergeRecords } from './normalize.js';
import { buildSite } from './publish.js';
import { discoverSources } from './search.js';
import { collectArchive } from './archive.js';

export function parseArgs(args) {
  const options = { command: args[0] || 'help' };
  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--offline') options.offline = true;
    else if (arg === '--no-verify') options.noVerify = true;
    else if (arg === '--github') options.github = true;
    else if (arg === '--lists') options.lists = true;
    else if (['--source', '--limit', '--provider', '--max-queries', '--max-results', '--max-sources', '--course'].includes(arg)) {
      const value = args[++i];
      if (!value || value.startsWith('--')) throw new Error(`${arg} needs a value`);
      if (arg === '--source') options.sourceIds = value.split(',');
      else if (arg === '--provider') {
        if (!['none', 'github', 'brave'].includes(value)) throw new Error('--provider must be none, github or brave');
        options.provider = value;
      } else if (arg === '--course') options.course = value;
      else {
        const key = { '--limit': 'limit', '--max-queries': 'maxQueries', '--max-results': 'maxResults', '--max-sources': 'maxSources' }[arg];
        options[key] = Number(value);
        if (!Number.isSafeInteger(options[key]) || options[key] < 1) throw new Error(`${arg} must be a positive integer`);
      }
    } else throw new Error(`Unknown option: ${arg}`);
  }
  return options;
}

const accessUrl = o => o.archiveUrl || o.fileUrl || o.checkUrl || o.pageUrl;
const originKey = o => `${o.sourceId}|${accessUrl(o)}|${o.archiveEntry || ''}|${o.blobSha || ''}|${o.assets?.map(a => a.blobSha || a.url).join(',') || ''}`;
const collect = (source, client, options) => source.kind === 'archive' ? collectArchive(source, client, options) : collectSource(source, client, options);

export function preserveAccess(records, previous) {
  const access = new Map(previous.flatMap(r => r.origins.map(o => [originKey(o), o.access])));
  for (const record of records) for (const origin of record.origins) {
    const prior = access.get(originKey(origin));
    if (prior?.checkedAt && (!origin.assets?.length || prior.method === 'scan_group')) origin.access = prior;
  }
  return records;
}

function onlyOrigins(records, sourceId) {
  return records.filter(r => r.origins.some(o => o.sourceId === sourceId)).map(r => ({ ...r, origins: r.origins.filter(o => o.sourceId === sourceId) }));
}

export function supportedDiscovery(item, knownRepos) {
  const url = safeHttpUrl(item.url);
  if (!url) return null;
  const parsed = new URL(url);
  if (parsed.hostname !== 'github.com') return null;
  const match = parsed.pathname.match(/^\/([\w.-]+\/[-\w.]+)(?:\/|$)/);
  if (!match || knownRepos.has(match[1].toLowerCase())) return null;
  if (!/试卷|考题|真题|回忆|classmaterials|course.notes|learning.materials|考试资料/i.test(`${item.title || ''} ${match[1]}`)) return null;
  const repo = match[1];
  return { id: `auto-${repo.replace(/[^\w-]/g, '-').toLowerCase()}`, label: item.title || repo, kind: 'github', repo, url: `https://github.com/${repo}`, discoveredFrom: item.fromUrl };
}

/** Sources read from GitHub, from this repository or from our own community: what the scheduled run may refresh. */
export const onGithub = source => ['list', 'square'].includes(source.kind) || source.kind !== 'pending' && (Boolean(source.repo) || /^https:\/\/(?:raw\.githubusercontent|github)\.com\//.test(source.url || ''));

async function saveDataset(root, dataset) {
  await atomicWrite(join(root, 'data/exams.json'), JSON.stringify(dataset, null, 2) + '\n');
}

export async function updateIndex({ root, options = {}, client, collector = collect, log = console.log }) {
  const baseSources = await readJson(join(root, 'sources.json'), []);
  const autoSources = await readJson(join(root, 'data/auto-sources.json'), []);
  const searchSources = await readJson(join(root, 'data/search-sources.json'), []);
  const sources = [...new Map([...baseSources, ...autoSources, ...searchSources].map(s => [s.id, s])).values()];
  if (options.github) options = { ...options, sourceIds: sources.filter(onGithub).map(s => s.id) };
  if (options.lists) options = { ...options, sourceIds: sources.filter(s => s.kind === 'list').map(s => s.id) };
  if (options.sourceIds?.some(id => !sources.some(s => s.id === id))) throw new Error('Unknown --source ID; see sources.json or data/auto-sources.json');
  const previous = await readJson(join(root, 'data/exams.json'), { records: [], sourceStatuses: [] });
  const records = [], sourceStatuses = [], discovered = [];
  const canonicalOwners = new Map();
  const aliases = new Map(Object.entries(previous.report?.aliases || {}));
  const seenIds = new Set(previous.records.map(r => r.id));
  let candidates = 0, excluded = 0;

  async function processSource(source) {
    const oldStatus = previous.sourceStatuses.find(s => s.id === source.id);
    const retained = onlyOrigins(previous.records, source.id);
    const base = { id: source.id, label: source.label, url: source.url, kind: source.kind };
    if (options.sourceIds && !options.sourceIds.includes(source.id)) {
      records.push(...retained);
      sourceStatuses.push(oldStatus || { ...base, status: 'not_run', count: 0 });
      if (oldStatus?.stats?.canonicalRepo) canonicalOwners.set(oldStatus.stats.canonicalRepo.toLowerCase(), source.id);
      return;
    }
    if (source.kind === 'pending') {
      sourceStatuses.push({ ...base, status: 'pending', count: 0, error: source.reason || 'Adapter not available' });
      return;
    }
    log(`[collect] ${source.id}`);
    try {
      if (!/^[a-zA-Z0-9_-]+$/.test(source.id)) throw new Error('Source ID must contain only letters, numbers, underscores and hyphens');
      const crawlPath = join(root, '.cache/crawl', `${source.id}.json`);
      const crawlState = source.kind === 'html' ? await readJson(crawlPath) : undefined;
      const result = await collector(source, client, { ...options, crawlState });
      if ('nextState' in result && !options.offline) await atomicWrite(crawlPath, JSON.stringify(result.nextState));
      const canonicalRepo = result.stats?.canonicalRepo?.toLowerCase();
      if (canonicalRepo) {
        const owner = canonicalOwners.get(canonicalRepo);
        if (owner && owner !== source.id) {
          aliases.set(source.id, owner);
          log(`[alias] ${source.id} -> ${owner}`);
          return;
        }
        canonicalOwners.set(canonicalRepo, source.id);
      }
      const normalized = result.candidates.map(normalizeCandidate).filter(Boolean);
      candidates += result.candidates.length;
      excluded += result.candidates.length - normalized.length;
      records.push(...normalized);
      discovered.push(...(result.discovered || []).map(d => ({ ...d, sourceId: d.sourceId || source.id })));
      const warnings = result.stats?.warnings || [];
      const partial = warnings.length > 0 || result.stats?.partial === true;
      if (partial) records.push(...retained);
      const now = new Date().toISOString();
      sourceStatuses.push({ ...base, status: partial ? 'partial' : options.offline ? 'cached' : 'ok', count: normalized.length, checkedAt: options.offline ? oldStatus?.checkedAt : now, lastSuccessAt: options.offline || partial ? oldStatus?.lastSuccessAt : now, ...(options.offline ? { rebuiltAt: now, fromCache: true } : {}), stats: result.stats, error: warnings.length ? warnings.map(w => typeof w === 'string' ? w : JSON.stringify(w)).join('; ') : undefined, retainedPrevious: partial && retained.length > 0 });
      log(`[${partial ? 'partial' : options.offline ? 'cached' : 'ok'}] ${source.id}: ${normalized.length} records`);
    } catch (error) {
      records.push(...retained);
      sourceStatuses.push({ ...base, status: 'error', count: retained.length, checkedAt: new Date().toISOString(), lastSuccessAt: oldStatus?.lastSuccessAt, error: error.message, retainedPrevious: retained.length > 0 });
      log(`[error] ${source.id}: ${error.message}${retained.length ? ' (previous results retained)' : ''}`);
    }
  }

  // Two source workers keep slow sites independent without flooding a host.
  let next = 0;
  await Promise.all(Array.from({ length: 2 }, async () => {
    while (next < sources.length) await processSource(sources[next++]);
  }));

  const knownRepos = new Set(sources.map(s => s.repo?.toLowerCase()).filter(Boolean));
  const newlyEnabled = [];
  if (!options.sourceIds) {
    for (const item of discovered) {
      const source = supportedDiscovery(item, knownRepos);
      if (!source || aliases.has(source.id) || newlyEnabled.length >= 5) continue;
      newlyEnabled.push(source); knownRepos.add(source.repo.toLowerCase());
      await processSource(source);
    }
  }
  const merged = preserveAccess(mergeRecords(records), previous.records);
  merged.sort((a, b) => a.course.localeCompare(b.course, 'zh-CN') || (b.year || 0) - (a.year || 0) || a.id.localeCompare(b.id));
  for (const s of sourceStatuses) s.count = merged.filter(r => r.origins.some(o => o.sourceId === s.id)).length;
  sourceStatuses.sort((a, b) => a.id.localeCompare(b.id));
  const dedupDiscovery = new Map((await readJson(join(root, 'data/discovered-sources.json'), [])).map(d => [d.url, d]));
  for (const d of discovered) if (safeHttpUrl(d.url)) dedupDiscovery.set(d.url, { ...d, status: sources.concat(newlyEnabled).some(s => s.url === d.url || (s.repo && d.url === `https://github.com/${s.repo}`)) ? 'registered' : 'candidate' });
  const currentIds = new Set(merged.map(r => r.id));
  const report = {
    command: 'update', offline: Boolean(options.offline), candidates, excluded, records: merged.length, duplicatesCollapsed: records.length - merged.length,
    courses: new Set(merged.map(r => r.course)).size,
    added: merged.filter(r => !seenIds.has(r.id)).length,
    removed: previous.records.filter(r => !currentIds.has(r.id)).length,
    sourceErrors: sourceStatuses.filter(s => ['error', 'partial'].includes(s.status)).length,
    discovered: dedupDiscovery.size, autoEnabled: newlyEnabled.filter(s => !aliases.has(s.id)).map(s => s.id), aliases: Object.fromEntries(aliases), http: client.metrics,
    verification: previous.report?.verification
  };
  const dataset = { schemaVersion: 1, generatedAt: new Date().toISOString(), records: merged, sourceStatuses, report };
  await saveDataset(root, dataset);
  await atomicWrite(join(root, 'data/discovered-sources.json'), JSON.stringify([...dedupDiscovery.values()], null, 2) + '\n');
  await atomicWrite(join(root, 'data/auto-sources.json'), JSON.stringify([...autoSources, ...newlyEnabled].filter(s => !aliases.has(s.id)), null, 2) + '\n');
  log(JSON.stringify(report, null, 2));
  return dataset;
}

export function verificationQueue(records, sourceIds) {
  const groups = new Map();
  const seen = new Set();
  for (const r of records) for (const o of r.origins) {
    if (o.login) continue; // cannot be opened, and is not asked for, without an account
    if (sourceIds && !sourceIds.includes(o.sourceId)) continue;
    const key = accessUrl(o);
    if (!safeHttpUrl(key) || seen.has(key)) continue;
    seen.add(key);
    if (!groups.has(o.sourceId)) groups.set(o.sourceId, []);
    groups.get(o.sourceId).push(o);
  }
  // Round robin ensures a bounded probe covers every source, not just the first course.
  for (const group of groups.values()) group.sort((a, b) => (a.access?.checkedAt || '').localeCompare(b.access?.checkedAt || ''));
  const queue = [];
  while ([...groups.values()].some(g => g.length)) for (const group of groups.values()) if (group.length) queue.push(group.shift());
  return queue;
}

export async function verifyIndex({ root, options = {}, client, log = console.log }) {
  const dataset = await readJson(join(root, 'data/exams.json'));
  if (!dataset) throw new Error('Run npm run update first');
  if (options.sourceIds?.some(id => !dataset.sourceStatuses.some(s => s.id === id))) throw new Error('Unknown --source ID');
  const all = verificationQueue(dataset.records, options.sourceIds);
  const queue = all.slice(0, options.limit || all.length);
  const results = new Map();
  let next = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (next < queue.length) {
      const o = queue[next++];
      const result = await verifyOrigin(o, client);
      results.set(accessUrl(o), result);
      log(`[${result.status}] ${o.sourceId}: ${o.path || o.fileUrl || o.pageUrl}`);
    }
  }));
  for (const r of dataset.records) for (const o of r.origins) {
    const checked = results.get(accessUrl(o));
    if (checked) o.access = checked;
  }
  dataset.generatedAt = new Date().toISOString();
  dataset.report = { ...dataset.report, verification: { checkedAt: dataset.generatedAt, attempted: queue.length, availableToCheck: all.length, statuses: Object.fromEntries(['accessible', 'unavailable', 'restricted', 'error'].map(s => [s, [...results.values()].filter(r => r.status === s).length])), http: client.metrics } };
  await saveDataset(root, dataset);
  log(JSON.stringify(dataset.report.verification, null, 2));
  return dataset;
}

export async function main(args = process.argv.slice(2)) {
  const options = parseArgs(args);
  if (!['crawl', 'discover', 'update', 'verify', 'build'].includes(options.command)) {
    if (!['help', '--help', '-h'].includes(options.command)) throw new Error(`Unknown command: ${options.command}`);
    console.log('npm run crawl [-- --provider github|brave|none --max-queries 5 --max-sources 5 --limit 20]\nnpm run discover [-- --provider github|brave --course 微分流形]\nnpm run update [-- --source id,id | --github | --lists | --offline]\nnpm run verify [-- --source id,id --limit 60]\nnpm run build\nBrave requires BRAVE_SEARCH_API_KEY and uses that account plan. No LLM calls.');
    return;
  }
  if (options.offline && !['update', 'discover', 'crawl'].includes(options.command)) throw new Error('--offline supports update, discover and crawl');
  if (options.provider === 'brave' && !options.offline && !process.env.BRAVE_SEARCH_API_KEY) throw new Error('Set BRAVE_SEARCH_API_KEY to use Brave, or use --provider github/none (no paid search key).');
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  await mkdir(join(root, '.cache'), { recursive: true });
  const lockPath = join(root, '.cache/run.lock');
  let lock;
  try { lock = await open(lockPath, 'wx'); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Another run holds .cache/run.lock. If a process was interrupted, confirm it has stopped before removing that file.');
    throw error;
  }
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    const client = new HttpClient({ cacheDir: join(root, '.cache/http'), offline: options.offline });
    if (['discover', 'crawl'].includes(options.command) && options.provider !== 'none') {
      const discovery = await discoverSources({ root, client, options: { ...options, maxSources: 50 } });
      const previousSearch = await readJson(join(root, 'data/search-sources.json'), []);
      const existing = [...await readJson(join(root, 'sources.json'), []), ...await readJson(join(root, 'data/auto-sources.json'), []), ...previousSearch];
      const known = new Set(existing.map(s => s.repo ? `repo:${s.repo.toLowerCase()}` : s.url));
      const additions = discovery.sources.filter(s => { const key = s.repo ? `repo:${s.repo.toLowerCase()}` : s.url; if (known.has(key)) return false; known.add(key); return true; }).slice(0, Math.min(options.maxSources || 5, 50));
      discovery.report.enabledSources = additions.map(s => s.id);
      await atomicWrite(join(root, 'data/search-sources.json'), JSON.stringify([...previousSearch, ...additions], null, 2) + '\n');
      await atomicWrite(join(root, 'data/search-report.json'), JSON.stringify(discovery.report, null, 2) + '\n');
      console.log(JSON.stringify(discovery.report, null, 2));
      if (options.command === 'discover' && discovery.report.failed && !discovery.report.succeeded) process.exitCode = 1;
    }
    if (['update', 'crawl'].includes(options.command)) {
      const result = await updateIndex({ root, options, client });
      const attempted = result.sourceStatuses.filter(s => !['pending', 'not_run'].includes(s.status));
      if (attempted.length && attempted.every(s => s.status === 'error')) process.exitCode = 1;
      if (options.command === 'crawl' && !options.offline && !options.noVerify) await verifyIndex({ root, options: { ...options, limit: options.limit || 20 }, client });
    } else if (options.command === 'verify') await verifyIndex({ root, options, client });
    else if (options.command === 'build') {
      const dataset = await readJson(join(root, 'data/exams.json'));
      if (!dataset) throw new Error('Run npm run update first');
      const feed = await buildSite(root, dataset);
      console.log(`Built dist/ with ${feed.exams.length} exams`);
    }
  } finally { await lock.close(); await rm(lockPath, { force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
