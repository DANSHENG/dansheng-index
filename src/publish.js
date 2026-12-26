import { cp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWrite } from './storage.js';

// The published file, v1/exams.json. Readers include released versions of the
// app: fields may be added, but a change of meaning needs a v2 beside it.
export const FEED_VERSION = 1;

function httpUrl(value) {
  try {
    const url = new URL(value);
    if (url.hostname === 'www.cnblogs.com') url.protocol = 'https:'; // its pages link to each other over http, which the app does not open
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

const FORMAT = /\.(pdf|docx?|pptx?|md|txt|png|jpe?g|webp|html?)$/i;

function link(origin) {
  const page = httpUrl(origin.pageUrl);
  const scans = (origin.assets || []).map(asset => httpUrl(asset.url)).filter(Boolean);
  const file = httpUrl(origin.fileUrl);
  const archive = httpUrl(origin.archiveUrl);
  if (!page && !file && !archive && !scans.length) return null;
  const format = (origin.archiveEntry || origin.path || origin.fileUrl || '').match(FORMAT)?.[1].toLowerCase();
  return {
    source: origin.sourceId,
    page,
    file,
    format: scans.length || !(file || archive) ? undefined : format,
    size: origin.size || undefined,
    archive,
    entry: archive ? origin.archiveEntry : undefined,
    scans: scans.length ? scans : undefined,
    login: origin.login,
  };
}

const known = value => (value && value !== 'unknown' ? value : undefined);
const filled = list => (list?.length ? list : undefined);

/** The compact public form of the dataset; `undefined` fields are left out. */
export function buildFeed(dataset) {
  const exams = [];
  for (const record of dataset.records) {
    // A file its own site says is gone is not offered.
    const links = record.origins.filter(o => o.access?.status !== 'unavailable').map(link).filter(Boolean);
    if (!links.length) continue;
    links.sort((a, b) => Number(!a.file) - Number(!b.file));
    exams.push({
      id: record.id,
      course: record.course,
      title: record.title.replace(FORMAT, '').replace(/\s*[（(]扫描图组[^）)]*[）)]/, '').trim(),
      year: record.year ?? undefined,
      academicYear: record.academicYear ?? undefined,
      semester: record.semester ?? undefined,
      exam: known(record.examType),
      kind: record.materialType,
      teachers: filled(record.teacherNames),
      initials: filled(record.teacherInitials),
      links,
    });
  }
  const used = new Set(exams.flatMap(exam => exam.links.map(l => l.source)));
  return {
    version: FEED_VERSION,
    generatedAt: dataset.generatedAt,
    sources: dataset.sourceStatuses.filter(s => used.has(s.id)).map(s => ({ id: s.id, name: s.label || s.id, url: httpUrl(s.url) })),
    exams,
  };
}

/** Writes the site to `dist/`: the static pages and the feed. */
export async function buildSite(root, dataset) {
  const feed = buildFeed(dataset);
  const dist = join(root, 'dist');
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  await cp(join(root, 'site'), dist, { recursive: true });
  await atomicWrite(join(dist, 'v1/exams.json'), JSON.stringify(feed));
  // Which files are here already, for the submission page.
  const shown = new Set(feed.exams.map(exam => exam.id));
  const hashes = Object.fromEntries(dataset.records.filter(r => shown.has(r.id)).flatMap(r => r.origins.flatMap(o => [o.blobSha, ...(o.hashes || [])]).filter(sha => /^[\da-f]{40}$/.test(sha || '')).map(sha => [sha, r.id])));
  await atomicWrite(join(dist, 'v1/hashes.json'), JSON.stringify(hashes));
  return feed;
}
