import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import robotsParser from 'robots-parser';
import { readJson, atomicWrite } from './storage.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export class HttpError extends Error {
  constructor(message, status, url) { super(message); this.name = 'HttpError'; this.status = status; this.url = url; }
}

export function safeHttpUrl(value) {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null; }
  catch { return null; }
}

export class HttpClient {
  constructor({ cacheDir = '.cache/http', fetchImpl = fetch, timeoutMs = 25000, delayMs = 500, token = process.env.GITHUB_TOKEN, offline = false } = {}) {
    Object.assign(this, { cacheDir, fetchImpl, timeoutMs, delayMs, token, offline });
    this.hostQueue = new Map();
    this.robots = new Map();
    this.metrics = { requests: 0, cacheHits: 0, retries: 0 };
  }

  async pace(host) {
    const previous = this.hostQueue.get(host) || Promise.resolve();
    const next = previous.catch(() => {}).then(() => sleep(this.delayMs));
    this.hostQueue.set(host, next);
    await next;
  }

  async request(value, { method = 'GET', headers = {}, redirect = 'follow', body } = {}) {
    const url = safeHttpUrl(value);
    if (!url) throw new Error('Only public HTTP(S) source URLs are supported');
    const host = new URL(url).hostname;
    for (let attempt = 0; attempt < 3; attempt++) {
      await this.pace(host);
      const requestHeaders = { 'User-Agent': 'FudanExamIndex/1.0 (public academic archive)', ...headers };
      if (this.token && host === 'api.github.com') requestHeaders.Authorization = `Bearer ${this.token}`;
      let response;
      try {
        this.metrics.requests++;
        response = await this.fetchImpl(url, { method, headers: requestHeaders, redirect, body, signal: AbortSignal.timeout(this.timeoutMs) });
      } catch (error) {
        if (attempt === 2) throw new HttpError(`Network request failed: ${error.message}`, null, url);
        this.metrics.retries++;
        await sleep(500 * 2 ** attempt);
        continue;
      }
      const limited = response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0');
      if ((limited || response.status >= 500) && attempt < 2) {
        const retryHeader = response.headers.get('retry-after');
        const retryMs = retryHeader ? (/^\d+$/.test(retryHeader) ? Number(retryHeader) * 1000 : Date.parse(retryHeader) - Date.now()) : 500 * 2 ** attempt;
        if (retryMs > 10000 || (limited && response.headers.get('x-ratelimit-remaining') === '0')) {
          await response.body?.cancel();
          throw new HttpError('Source rate limit reached; previous results will be retained. Retry later or set GITHUB_TOKEN.', response.status, url);
        }
        await response.body?.cancel();
        this.metrics.retries++;
        await sleep(Math.max(0, retryMs || 500));
        continue;
      }
      return response;
    }
  }

  /** With a `payload`, the read-only query is posted as JSON and cached the same way. */
  async getText(url, payload) {
    const body = payload && JSON.stringify(payload);
    const key = createHash('sha256').update(body ? `${url}\n${body}` : url).digest('hex');
    const cachePath = join(this.cacheDir, `${key}.json`);
    const cached = await readJson(cachePath);
    if (this.offline) {
      if (!cached) throw new Error(`No cached response: ${url}`);
      this.metrics.cacheHits++;
      return cached.body;
    }
    const headers = body ? { 'Content-Type': 'application/json' } : {};
    if (!body && cached?.etag) headers['If-None-Match'] = cached.etag;
    if (!body && cached?.lastModified) headers['If-Modified-Since'] = cached.lastModified;
    const response = await this.request(url, body ? { method: 'POST', headers, body } : { headers });
    if (response.status === 304 && cached) { this.metrics.cacheHits++; return cached.body; }
    if (!response.ok) {
      await response.body?.cancel();
      throw new HttpError(`HTTP ${response.status}`, response.status, url);
    }
    const text = (await readBounded(response, 16 * 1024 * 1024)).toString('utf8');
    await atomicWrite(cachePath, JSON.stringify({ url, body: text, etag: response.headers.get('etag'), lastModified: response.headers.get('last-modified'), fetchedAt: new Date().toISOString() }));
    return text;
  }

  async getJson(url) { return JSON.parse(await this.getText(url)); }

  async postJson(url, payload) { return JSON.parse(await this.getText(url, payload)); }

  async assertAllowed(url) {
    const origin = new URL(url).origin;
    if (!this.robots.has(origin)) {
      this.robots.set(origin, (async () => {
        const robotsUrl = `${origin}/robots.txt`;
        const policyPath = join(this.cacheDir, `${createHash('sha256').update(origin).digest('hex')}.robots.json`);
        if (this.offline) {
          const policy = await readJson(policyPath);
          if (!policy) throw new Error(`No cached robots.txt decision for ${origin}`);
          return robotsParser(robotsUrl, policy.text);
        }
        try {
          const text = await this.getText(robotsUrl);
          await atomicWrite(policyPath, JSON.stringify({ text, checkedAt: new Date().toISOString() }));
          return robotsParser(robotsUrl, text);
        }
        catch (error) {
          if ([404, 410].includes(error.status)) {
            await atomicWrite(policyPath, JSON.stringify({ text: '', checkedAt: new Date().toISOString(), status: error.status }));
            return robotsParser(robotsUrl, '');
          }
          throw new Error(`Cannot confirm robots.txt rules for ${origin}: ${error.message}`);
        }
      })());
    }
    const rules = await this.robots.get(origin);
    if (rules.isDisallowed(url, 'FudanExamIndex')) throw new Error(`robots.txt disallows ${url}`);
  }

  async getBytes(url, { maxBytes = 50 * 1024 * 1024 } = {}) {
    const key = createHash('sha256').update(url).digest('hex');
    const path = join(this.cacheDir, `${key}.bin`);
    const metaPath = `${path}.json`;
    const cached = await readJson(metaPath);
    if (this.offline) {
      if (!cached) throw new Error(`No cached binary: ${url}`);
      const bytes = await readFile(path);
      if (bytes.length > maxBytes) throw new Error('Cached attachment exceeds byte limit');
      this.metrics.cacheHits++;
      return bytes;
    }
    const headers = cached?.etag ? { 'If-None-Match': cached.etag } : {};
    const response = await this.request(url, { headers });
    if (response.status === 304 && cached) {
      const bytes = await readFile(path);
      if (bytes.length > maxBytes) throw new Error('Cached attachment exceeds byte limit');
      this.metrics.cacheHits++;
      return bytes;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new HttpError(`HTTP ${response.status}`, response.status, url);
    }
    const bytes = await readBounded(response, maxBytes);
    await atomicWrite(path, bytes);
    await atomicWrite(metaPath, JSON.stringify({ url, size: bytes.length, fetchedAt: new Date().toISOString(), etag: response.headers.get('etag') }));
    return bytes;
  }
}

export async function readBounded(response, maxBytes) {
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw new Error(`Response exceeds ${maxBytes} byte limit`);
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error(`Response exceeds ${maxBytes} byte limit`);
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks);
}

async function readPrefix(response, limit = 8192) {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (size < limit) {
      const { value, done } = await reader.read();
      if (done) break;
      const portion = value.subarray(0, limit - size);
      chunks.push(portion); size += portion.length;
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks);
}

export async function verifyOrigin(origin, client) {
  if (origin.assets?.length) {
    const results = [];
    for (const asset of origin.assets.slice(0, 20)) {
      results.push({ url: asset.url, ...(await verifyOrigin({ fileUrl: asset.url }, client)) });
    }
    const complete = results.length === origin.assets.length;
    return { checkedAt: new Date().toISOString(), method: 'scan_group', status: complete && results.every(r => r.status === 'accessible') ? 'accessible' : 'error', contentVerified: false, checkedPages: results.length, totalPages: origin.assets.length, assetChecks: results, ...(!complete ? { error: 'Only the first 20 scan pages were checked; group availability is not confirmed' } : results.some(r => r.status !== 'accessible') ? { error: 'One or more scan pages are unavailable or unverified' } : {}) };
  }
  const url = origin.archiveUrl || origin.fileUrl || origin.checkUrl || origin.pageUrl;
  const result = { checkedAt: new Date().toISOString(), status: 'error', method: 'GET-prefix' };
  try {
    const response = await client.request(url, { headers: { Range: 'bytes=0-8191' } });
    Object.assign(result, { httpStatus: response.status, contentType: response.headers.get('content-type'), finalUrl: response.url || url });
    if (!response.ok) {
      await response.body?.cancel();
      result.status = [401, 403].includes(response.status) ? 'restricted' : [404, 410].includes(response.status) ? 'unavailable' : 'error';
      result.error = `HTTP ${response.status}`;
      return result;
    }
    const prefix = await readPrefix(response);
    const text = prefix.toString('utf8');
    const finalPath = new URL(result.finalUrl).pathname;
    const htmlTitle = text.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() || '';
    if ((result.finalUrl !== url && /\/(?:login|signin|sign-in|passport|captcha)(?:\/|$)/i.test(finalPath)) || /^(?:sign[ -]?in|log[ -]?in|用户登录|登录|验证码|just a moment|access denied)(?:\b|\s|[！!。:：-]|$)/i.test(htmlTitle)) {
      result.status = 'restricted';
      result.error = 'Source returned a sign-in or access-challenge page';
      return result;
    }
    let extension = '';
    try { extension = decodeURIComponent(new URL(url).pathname).match(/\.([a-z\d]+)$/i)?.[1]?.toLowerCase() || ''; } catch { /* Invalid escapes are treated as an unknown file type. */ }
    if (!prefix.length) throw new Error('Empty response');
    if (text.startsWith('version https://git-lfs.github.com/spec/')) throw new Error('Git LFS pointer; file content has not been checked');
    if (origin.archiveUrl && !(prefix[0] === 0x50 && prefix[1] === 0x4b)) throw new Error('Expected ZIP archive signature');
    const signatures = { pdf: b => b.subarray(0, 1024).includes(Buffer.from('%PDF-')), docx: b => b[0] === 0x50 && b[1] === 0x4b, pptx: b => b[0] === 0x50 && b[1] === 0x4b, doc: b => b.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0])), ppt: b => b.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0])), png: b => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])), jpg: b => b[0] === 0xff && b[1] === 0xd8, jpeg: b => b[0] === 0xff && b[1] === 0xd8, webp: b => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP' };
    if (origin.fileUrl && extension && !['html', 'htm'].includes(extension) && /^\s*(?:<!doctype html|<html)/i.test(text)) throw new Error('Expected attachment but received an HTML page');
    if (origin.fileUrl && signatures[extension] && !signatures[extension](prefix)) throw new Error(`Response does not match .${extension} file signature`);
    if (origin.fileUrl && ['txt', 'md'].includes(extension) && /^\s*(?:<!doctype html|<html)/i.test(text)) throw new Error('Expected text file but received an HTML page');
    result.status = 'accessible';
    result.evidence = origin.archiveUrl ? 'archive_container_signature' : origin.fileUrl && signatures[extension] ? 'file_signature' : 'http_response';
    result.contentVerified = false;
  } catch (error) { result.error = error.message; }
  return result;
}
