import yauzl from 'yauzl';
import iconv from 'iconv-lite';
import { createHash } from 'node:crypto';
import { PAPER, materialOf } from './words.js';

const DEFAULT_LIMITS = Object.freeze({ maxBytes: 50 * 1024 * 1024, maxEntries: 1000, maxEntryBytes: 20 * 1024 * 1024, maxTotalBytes: 100 * 1024 * 1024, maxRatio: 1000 });
const FILE = /\.(?:pdf|docx?|pptx?|md|txt|png|jpe?g|webp)$/i;
const EXAM = new RegExp(`${PAPER}|回忆|阶段检测|(?:^|[\\s_/.\\-])(?:exam|midterm|final|finals)(?:[\\s_/.\\-]|$)`, 'i');

const crcTable = Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value >>> 0;
});

export function crc32(bytes) {
  let result = 0xffffffff;
  for (const byte of bytes) result = (result >>> 8) ^ crcTable[(result ^ byte) & 255];
  return (result ^ 0xffffffff) >>> 0;
}

/** The identity Git gives a file, so a copy found elsewhere merges with it. */
export function gitBlobSha(content) {
  return createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex');
}

export function decodeEntryName(entry) {
  const raw = Buffer.isBuffer(entry.fileName) ? entry.fileName : Buffer.from(entry.fileName);
  const unicode = entry.extraFields?.find(field => field.id === 0x7075 && field.data.length >= 5 && field.data[0] === 1 && field.data.readUInt32LE(1) === crc32(raw));
  if (unicode) return new TextDecoder('utf-8', { fatal: true }).decode(unicode.data.subarray(5));
  if (entry.generalPurposeBitFlag & 0x800) return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  return iconv.decode(raw, 'gb18030');
}

function safeMember(name) {
  const path = name.replaceAll('\\', '/');
  if (!path || /[\x00-\x1f]/.test(path) || path.startsWith('/') || /^[a-z]:/i.test(path) || path.split('/').includes('..')) return null;
  return path.replace(/^(?:\.\/)+/, '');
}

function courseFromPath(path, fallback) {
  if (fallback) return fallback;
  const course = path.match(/(集合与图论|数据结构|高等线性代数|线性代数|计算机系统基础|数据库引论|程序设计|数学分析[ABC]?|高等数学[ABC]?|大学物理[ABC]?)(?:[（(]?[上下][）)]?)?/i);
  return course?.[0] || '';
}

function unpackEntry(zip, entry, maxBytes) {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error) return reject(error);
      const chunks = [];
      let size = 0;
      stream.on('data', chunk => {
        size += chunk.length;
        if (size > maxBytes) stream.destroy(new Error('ZIP member exceeds its byte limit'));
        else chunks.push(chunk);
      });
      stream.once('error', reject);
      stream.once('end', () => {
        const bytes = Buffer.concat(chunks);
        if (bytes.length !== entry.uncompressedSize) return reject(new Error('ZIP member size mismatch'));
        if (crc32(bytes) !== entry.crc32) return reject(new Error('ZIP member CRC32 mismatch'));
        resolve(bytes);
      });
    });
  });
}

export async function collectArchive(source, client, options = {}) {
  const limits = { ...DEFAULT_LIMITS };
  for (const [name, maximum] of Object.entries(DEFAULT_LIMITS)) {
    const requested = options.archiveLimits?.[name] ?? source.limits?.[name];
    if (requested !== undefined) {
      if (!Number.isSafeInteger(requested) || requested < 1) throw new Error(`Invalid ZIP limit: ${name}`);
      limits[name] = Math.min(maximum, requested);
    }
  }
  const url = new URL(source.url);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('ZIP source must have an HTTP(S) URL without credentials');
  const bytes = await client.getBytes(source.url, { maxBytes: limits.maxBytes });
  if (!Buffer.isBuffer(bytes) || bytes.length > limits.maxBytes) throw new Error('ZIP exceeds its download limit');
  const zip = await new Promise((resolve, reject) => yauzl.fromBuffer(bytes, { lazyEntries: true, decodeStrings: false, validateEntrySizes: true }, (error, archive) => error ? reject(error) : resolve(archive)));
  const stats = { bytesDownloaded: bytes.length, entriesSeen: 0, selectedBytes: 0, uncompressedBytes: 0, skipped: 0, warnings: [] };
  const candidates = [];
  const seenMembers = new Set();
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = error => {
      if (settled) return;
      settled = true; zip.close(); reject(error);
    };
    zip.once('error', fail);
    zip.once('end', () => {
      if (settled) return;
      settled = true; zip.close();
      if (!candidates.length) stats.warnings.push('ZIP contained no matching readable exam materials');
      stats.candidateCount = candidates.length;
      resolve({ candidates, discovered: [], stats });
    });
    zip.on('entry', async entry => {
      try {
        stats.entriesSeen++;
        if (stats.entriesSeen > limits.maxEntries) throw new Error('ZIP exceeds its entry-count limit');
        stats.uncompressedBytes += entry.uncompressedSize;
        if (stats.uncompressedBytes > limits.maxTotalBytes) throw new Error('ZIP exceeds its total uncompressed-byte limit');
        const rawName = decodeEntryName(entry);
        const path = safeMember(rawName);
        if (!path || (entry.externalFileAttributes >>> 16 & 0xf000) === 0xa000) {
          stats.skipped++; stats.warnings.push('Skipped unsafe ZIP member path or symbolic link');
        } else if (entry.generalPurposeBitFlag & 1) {
          stats.skipped++; stats.warnings.push(`Skipped encrypted ZIP member: ${path}`);
        } else if (seenMembers.has(path)) {
          stats.skipped++; stats.warnings.push(`Skipped duplicate ZIP member name: ${path}`);
        } else if (path.endsWith('/') || /\.(?:zip|rar|7z)$/i.test(path) || !FILE.test(path) || !(EXAM.test(`${source.label || ''}/${path}`) || materialOf(path)) || entry.uncompressedSize === 0
          // A large homework scan must not hide the papers beside it.
          || (entry.uncompressedSize > limits.maxEntryBytes && !EXAM.test(path))) {
          stats.skipped++;
        } else {
          // Only what is unpacked is limited.
          if (entry.uncompressedSize > limits.maxEntryBytes) throw new Error('ZIP member exceeds its uncompressed-byte limit');
          if (entry.uncompressedSize > Math.max(1, entry.compressedSize) * limits.maxRatio) throw new Error('ZIP member exceeds its compression-ratio limit');
          seenMembers.add(path);
          const content = await unpackEntry(zip, entry, limits.maxEntryBytes);
          stats.selectedBytes += content.length;
          const title = path.split('/').at(-1);
          const image = /\.(?:png|jpe?g|webp)$/i.test(title);
          const blobSha = gitBlobSha(content);
          candidates.push({
            sourceId: source.id, title, courseRaw: courseFromPath(path, source.course),
            pageUrl: source.pageUrl || source.url, fileUrl: null, path,
            archiveUrl: source.url, archiveEntry: path, blobSha, size: content.length,
            contentSha256: createHash('sha256').update(content).digest('hex'),
            archiveStatus: { status: 'read', crc32Checked: true, contentVerified: false },
            materialHint: image && !EXAM.test(title) ? 'partial' : !EXAM.test(title) ? 'exam' : undefined,
            context: `${source.label || ''}/${path}`,
          });
        }
        if (!settled) zip.readEntry();
      } catch (error) { fail(error); }
    });
    zip.readEntry();
  });
}
