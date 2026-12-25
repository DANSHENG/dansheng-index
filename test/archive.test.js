import test from 'node:test';
import assert from 'node:assert/strict';
import iconv from 'iconv-lite';
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { collectArchive, crc32, decodeEntryName } from '../src/archive.js';
import { normalizeCandidate, mergeRecords } from '../src/normalize.js';

function makeZip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const file of files) {
    const name = file.nameBytes || Buffer.from(file.name, 'utf8');
    const content = Buffer.from(file.data || '%PDF-1.4\nfixture');
    const flags = file.flags ?? 0x800;
    const compressed = file.deflate ? deflateRawSync(content) : content;
    const data = flags & 1 ? Buffer.concat([Buffer.alloc(12), compressed]) : compressed;
    const crc = file.crc ?? crc32(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6); local.writeUInt32LE(crc, 14);
    local.writeUInt16LE(file.deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8); central.writeUInt32LE(crc, 16);
    central.writeUInt16LE(file.deflate ? 8 : 0, 10);
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, name, data); centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const central = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

const source = { id: 'archive-fixture', label: '数据结构真题包', kind: 'archive', course: '数据结构', url: 'https://example.org/exams.zip' };
const clientFor = buffer => ({ getBytes: async () => buffer });

test('ZIP members retain distinct identities and deduplicate against matching Git files', async () => {
  const first = '%PDF-1.4\n2024';
  const buffer = makeZip([{ name: '真题/2024期末.pdf', data: first }, { name: '真题/2025期末.pdf', data: '%PDF-1.4\n2025' }]);
  const result = await collectArchive(source, clientFor(buffer));
  assert.equal(result.candidates.length, 2);
  assert.equal(result.stats.warnings.length, 0);
  const records = result.candidates.map(normalizeCandidate);
  assert.equal(mergeRecords(records).length, 2);
  assert.notEqual(records[0].id, records[1].id);
  assert.equal(records[0].origins[0].fileUrl, null);
  assert.equal(records[0].origins[0].archiveEntry, '真题/2024期末.pdf');
  assert.equal(records[0].origins[0].archiveStatus.crc32Checked, true);
  const expectedBlob = createHash('sha1').update(`blob ${Buffer.byteLength(first)}\0`).update(first).digest('hex');
  assert.equal(records[0].origins[0].blobSha, expectedBlob);
  const github = normalizeCandidate({ sourceId: 'github', title: '2024期末.pdf', courseRaw: '数据结构', fileUrl: 'https://example.org/2024.pdf', pageUrl: 'https://github.com/example/exams', blobSha: expectedBlob });
  assert.equal(mergeRecords([...records, github]).length, 2);
  assert.equal(mergeRecords([...records, github]).find(r => r.year === 2024).origins.length, 2);
});

test('GB18030 ZIP member names decode correctly and Unicode path overrides are CRC-bound', async () => {
  const filename = '试卷/2022期中.pdf';
  const raw = iconv.encode(filename, 'gb18030');
  const result = await collectArchive(source, clientFor(makeZip([{ nameBytes: raw, flags: 0 }])));
  assert.equal(result.candidates[0].archiveEntry, filename);
  const extra = Buffer.alloc(5);
  extra[0] = 1; extra.writeUInt32LE(crc32(raw), 1);
  const entry = { fileName: raw, generalPurposeBitFlag: 0, extraFields: [{ id: 0x7075, data: Buffer.concat([extra, Buffer.from('2022期中试卷.pdf')]) }] };
  assert.equal(decodeEntryName(entry), '2022期中试卷.pdf');
  entry.extraFields[0].data.writeUInt32LE(0, 1);
  assert.equal(decodeEntryName(entry), filename);
});

test('unsafe names and encrypted members are skipped without writing to disk', async () => {
  const files = [
    { name: '../期末.pdf' }, { name: '/期末.pdf' }, { name: 'C:\\期末.pdf' },
    { name: '加密期末.pdf', flags: 0x801 }, { name: '2025期末.pdf' }, { name: 'nested.zip' }
  ];
  const result = await collectArchive(source, clientFor(makeZip(files)));
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].archiveEntry, '2025期末.pdf');
  assert.equal(result.stats.warnings.length, 4);
});

test('archive byte, entry, decompression limits and CRC failures reject the archive', async () => {
  const buffer = makeZip([{ name: '2024期末.pdf' }, { name: '2025期末.pdf' }]);
  for (const limits of [{ maxBytes: 10 }, { maxEntries: 1 }, { maxEntryBytes: 2 }, { maxTotalBytes: 2 }]) {
    await assert.rejects(collectArchive(source, clientFor(buffer), { archiveLimits: limits }), /limit/);
  }
  await assert.rejects(collectArchive(source, clientFor(makeZip([{ name: '2025期末.pdf', crc: 0 }]))), /CRC32/);
  await assert.rejects(collectArchive(source, clientFor(makeZip([{ name: '2025期末.pdf', data: 'x'.repeat(10000), deflate: true }])), { archiveLimits: { maxRatio: 2 } }), /ratio/);
});

test('numbered scan members are fragments, notes and homework are what they say', async () => {
  const result = await collectArchive(source, clientFor(makeZip([{ name: '2025期末/1.png', data: 'fake-image' }, { name: 'notes.md', data: 'notes' }, { name: '作业.pdf', data: 'homework' }])));
  const records = result.candidates.map(normalizeCandidate).filter(Boolean);
  assert.deepEqual(records.map(record => record.materialType), ['partial', 'notes', 'homework']);
});

test('a large homework file does not hide the papers beside it', async () => {
  const buffer = makeZip([{ name: '作业.pdf', data: 'x'.repeat(200) }, { name: '2025期末.pdf', data: 'paper' }]);
  const result = await collectArchive({ ...source, label: '数据结构' }, clientFor(buffer), { archiveLimits: { maxEntryBytes: 100 } });
  assert.deepEqual(result.candidates.map(item => item.title), ['2025期末.pdf']);
});
