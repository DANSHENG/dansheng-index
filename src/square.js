import { titleOf } from '../site/draft.js';
import { EXAM, KIND, SEMESTER } from '../site/search.js';

// Submissions approved in the 旦生 community: server/README.md in DANSHENG/dansheng.
// A withdrawn one is simply no longer listed, so the list is read whole or not at all:
// an error keeps what was read last time.

const MAX_PAGES = 400;
const https = value => (/^https:\/\/[^\s/]+\S*$/.test(value || '') ? value : undefined);

/** One entry of the list, or null when it cannot be shown. What people wrote is only ever used as text. */
export function squareCandidate(item, source) {
  const page = https(item?.url);
  if (!page || !Object.hasOwn(KIND, item.kind) || !String(item.course ?? '').trim()) return null;
  const files = (Array.isArray(item.files) ? item.files : []).filter(file => https(file?.url) && /^[\da-f]{40}$/.test(file.sha));
  const when = [item.year, SEMESTER[item.semester]].filter(Boolean).join(' ');
  const only = files.length === 1 ? files[0] : undefined;
  const elsewhere = !files.length && !String(item.excerpt ?? '').trim() ? https(item.link) : undefined;
  return {
    sourceId: source.id,
    title: titleOf({ when, exam: Object.hasOwn(EXAM, item.exam ?? '') ? item.exam : '', kind: item.kind }, files.length),
    courseRaw: String(item.course), materialType: item.kind, teacherRaw: Array.isArray(item.teachers) ? item.teachers.map(String) : [],
    pageUrl: elsewhere ?? page,
    ...(only ? { fileUrl: only.url, blobSha: only.sha, size: only.size, path: String(only.name ?? '') } : {}),
    ...(files.length > 1 ? { hashes: files.map(file => file.sha) } : {}),
  };
}

export async function collectSquare(source, client) {
  if (!https(source.api)) throw new Error('api must be the https address of the public list');
  const candidates = [];
  let skipped = 0, before = null;
  for (let page = 1; ; page++) {
    if (page > MAX_PAGES) throw new Error(`The list did not end after ${MAX_PAGES} pages`);
    const answer = await client.getJson(`${source.api}?limit=50${before === null ? '' : `&before=${before}`}`);
    if (!Array.isArray(answer?.items) || !(answer.next === null || Number.isSafeInteger(answer.next))) throw new Error('Unexpected answer from the public list');
    for (const item of answer.items) {
      const candidate = squareCandidate(item, source);
      if (candidate) candidates.push(candidate); else skipped++;
    }
    if (answer.next === null) break;
    if (before !== null && answer.next >= before) throw new Error('The list goes round in circles');
    before = answer.next;
  }
  return { candidates, discovered: [], stats: { candidateCount: candidates.length, skipped, warnings: [] } };
}
