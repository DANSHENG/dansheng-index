import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpClient, verifyOrigin } from '../src/http.js';

test('conditional cache and offline replay preserve a source response', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fdu-http-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let count = 0;
  const client = new HttpClient({ cacheDir: dir, delayMs: 0, fetchImpl: async (url, options) => {
    count++;
    if (count === 1) return new Response('{"value":42}', { headers: { etag: 'v1' } });
    assert.equal(options.headers['If-None-Match'], 'v1');
    return new Response(null, { status: 304 });
  } });
  assert.deepEqual(await client.getJson('https://example.org/items'), { value: 42 });
  assert.deepEqual(await client.getJson('https://example.org/items'), { value: 42 });
  client.offline = true;
  assert.deepEqual(await client.getJson('https://example.org/items'), { value: 42 });
  assert.equal(count, 2);
});

test('GitHub token is sent only to the API host', async () => {
  const calls = [];
  const client = new HttpClient({ delayMs: 0, token: 'test-only', fetchImpl: async (url, options) => { calls.push(options.headers); return new Response('ok'); } });
  await client.request('https://api.github.com/repos/a/b');
  await client.request('https://raw.githubusercontent.com/a/b/main/a.pdf');
  assert.equal(calls[0].Authorization, 'Bearer test-only');
  assert.equal(calls[1].Authorization, undefined);
});

test('verification rejects HTML masquerading as PDF, empty files and LFS pointers', async () => {
  for (const body of ['<html>Sign in</html>', '', 'version https://git-lfs.github.com/spec/v1\noid sha256:x']) {
    const client = { request: async () => new Response(body, { headers: { 'content-type': 'application/pdf' } }) };
    const result = await verifyOrigin({ fileUrl: 'https://example.org/exam.pdf' }, client);
    assert.equal(result.status, 'error');
  }
});

test('successful PDF probe verifies a signature but not the exam content', async () => {
  const result = await verifyOrigin({ fileUrl: 'https://example.org/exam.pdf' }, { request: async () => new Response('%PDF-1.4\nfixture') });
  assert.equal(result.status, 'accessible');
  assert.equal(result.evidence, 'file_signature');
  assert.equal(result.contentVerified, false);
});

test('restricted, missing and transient errors remain distinct', async () => {
  for (const [status, expected] of [[403, 'restricted'], [404, 'unavailable'], [503, 'error']]) {
    const result = await verifyOrigin({ fileUrl: 'https://example.org/exam.pdf' }, { request: async () => new Response('', { status }) });
    assert.equal(result.status, expected);
  }
});

test('an HTML sign-in page is not reported as an accessible exam article', async () => {
  const result = await verifyOrigin({ pageUrl: 'https://example.org/paper' }, { request: async () => new Response('<html><title>Sign in</title>Please log in</html>') });
  assert.equal(result.status, 'restricted');
});

test('WebP probes require RIFF/WEBP bytes, not an HTTP 200 error page', async () => {
  const origin = { fileUrl: 'https://example.org/exam.webp' };
  const wrong = await verifyOrigin(origin, { request: async () => new Response('<html><title>Resource missing</title></html>') });
  assert.equal(wrong.status, 'error');
  const right = await verifyOrigin(origin, { request: async () => new Response('RIFF0000WEBPdata') });
  assert.equal(right.status, 'accessible');
});

test('scan availability checks the image pages rather than the directory HTML', async () => {
  const seen = [];
  const client = { request: async url => { seen.push(url); return url.endsWith('1.jpg') ? new Response(Buffer.from([0xff, 0xd8, 0xff])) : new Response('missing', { status: 404 }); } };
  const result = await verifyOrigin({ pageUrl: 'https://example.org/directory', assets: [{ url: 'https://example.org/1.jpg' }, { url: 'https://example.org/2.jpg' }] }, client);
  assert.equal(result.status, 'error');
  assert.equal(result.checkedPages, 2);
  assert.equal(seen.includes('https://example.org/directory'), false);
});

test('ZIP availability probes the container and does not claim to verify the member', async () => {
  const seen = [];
  const result = await verifyOrigin({ pageUrl: 'https://github.com/blob', archiveUrl: 'https://example.org/exams.zip', archiveEntry: '2022.pdf' }, { request: async url => { seen.push(url); return new Response('PK\u0003\u0004fixture'); } });
  assert.equal(result.status, 'accessible');
  assert.equal(result.evidence, 'archive_container_signature');
  assert.deepEqual(seen, ['https://example.org/exams.zip']);
});

test('bounded binary downloads and cached missing robots rules work offline', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fdu-binary-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const client = new HttpClient({ cacheDir: dir, delayMs: 0, fetchImpl: async url => url.endsWith('robots.txt') ? new Response('', { status: 404 }) : new Response('123456') });
  await assert.rejects(client.getBytes('https://example.org/large', { maxBytes: 2 }), /byte limit/);
  assert.equal((await client.getBytes('https://example.org/file')).toString(), '123456');
  await client.assertAllowed('https://example.org/page');
  client.offline = true;
  client.robots.clear();
  await client.assertAllowed('https://example.org/page');
  assert.equal((await client.getBytes('https://example.org/file')).toString(), '123456');
});

test('posted queries are cached by their content', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fdu-http-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const client = new HttpClient({ cacheDir: dir, delayMs: 0, fetchImpl: async (url, options) => {
    assert.equal(options.method, 'POST');
    assert.equal(options.headers['Content-Type'], 'application/json');
    return new Response(options.body);
  } });
  await client.postJson('https://example.org/api', { page: 1 });
  await client.postJson('https://example.org/api', { page: 2 });
  client.offline = true;
  assert.deepEqual(await client.postJson('https://example.org/api', { page: 1 }), { page: 1 });
});

test('a page drawn by script is checked at the address that knows whether it exists', async () => {
  const seen = [];
  const origin = { pageUrl: 'https://example.org/#/doc/1', checkUrl: 'https://example.org/api/documents/1' };
  const access = await verifyOrigin(origin, { request: async url => { seen.push(url); return new Response('', { status: 404 }); } });
  assert.deepEqual(seen, [origin.checkUrl]);
  assert.notEqual(access.status, 'accessible');
});
