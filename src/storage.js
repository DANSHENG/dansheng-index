import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export async function readJson(path, fallback = null) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

export async function atomicWrite(path, content) {
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${randomUUID()}.tmp`;
  try { await writeFile(temp, content, 'utf8'); await rename(temp, path); }
  finally { await rm(temp, { force: true }); }
}

/** The optional local list of courses to search for; it is not published. */
export async function readTargets(root) {
  try { return parseTargets(await readFile(join(root, 'targets.txt'), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

export function parseTargets(text) {
  return text.split(/\r?\n/).filter(line => line.trim()).flatMap(line => {
    const match = line.match(/^\s*([a-z]+)\s*[—–-]\s*(.+)$/i);
    if (!match) throw new Error(`Invalid target: ${line}`);
    return match[2].split('、').map(course => ({ course: course.trim(), teacherInitials: match[1].toLowerCase() }));
  });
}

