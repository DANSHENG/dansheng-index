// A small Markdown reader for the preview. It returns `[tag, props, ...children]`
// trees and never HTML, so what is typed cannot become part of the page.

const INLINE = /(`+)(.+?)\1|!\[([^\]]*)\]\(([^)\s]+)[^)]*\)|\[([^\]]+)\]\((https?:\/\/[^)\s]+)[^)]*\)|(https?:\/\/[^\s<>()（）]+)|\$([^$\n]+)\$|\*\*(.+?)\*\*|~~(.+?)~~|(?<![\w*])\*([^*\n]+)\*(?![\w*])/;

export function inline(text) {
  const out = [];
  while (text) {
    const match = text.match(INLINE);
    if (!match) { out.push(text); break; }
    if (match.index) out.push(text.slice(0, match.index));
    const [whole, , code, alt, , label, href, bare, math, bold, gone, slant] = match;
    if (code) out.push(['code', {}, code]);
    else if (alt !== undefined) out.push(['span', { className: 'file' }, `图片：${alt || '未命名'}`]);
    else if (label) out.push(['a', { href }, ...inline(label)]);
    else if (bare) out.push(['a', { href: bare }, bare]);
    else if (math) out.push(['code', { className: 'math' }, math]);
    else if (bold) out.push(['strong', {}, ...inline(bold)]);
    else if (gone) out.push(['del', {}, ...inline(gone)]);
    else out.push(['em', {}, ...inline(slant)]);
    text = text.slice(match.index + whole.length);
  }
  return out;
}

const ITEM = /^(\s*)(?:([-*+])|(\d+)[.)、])\s+(.*)$/;
const cells = row => row.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());
const lines = text => text.flatMap((line, i) => (i ? [['br', {}], ...inline(line)] : inline(line)));

function list(rows) {
  const depth = rows[0][1].length;
  const items = [];
  let inner = [];
  const close = () => { if (inner.length) items.at(-1).push(list(inner)); inner = []; };
  for (const row of rows) {
    if (row[1].length > depth + 1) { inner.push(row); continue; }
    close();
    const task = row[4].match(/^\[([ xX])\]\s+(.*)$/);
    items.push(['li', {}, ...(task ? [task[1] === ' ' ? '☐ ' : '☑ ', ...inline(task[2])] : inline(row[4]))]);
  }
  close();
  return rows[0][2] ? ['ul', {}, ...items] : ['ol', { start: Number(rows[0][3]) }, ...items];
}

export function parse(source) {
  const rows = String(source).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const take = test => { const got = []; while (i < rows.length && test(rows[i])) got.push(rows[i++]); return got; };
  while (i < rows.length) {
    const row = rows[i];
    const heading = row.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (!row.trim()) i++;
    else if (/^\s*(```|\$\$)/.test(row)) {
      const fence = row.trim().slice(0, 2) === '$$' ? '$$' : '```';
      const single = fence === '$$' && row.trim().match(/^\$\$(.+)\$\$$/);
      i++;
      const body = single ? [single[1]] : take(line => !line.trim().startsWith(fence));
      if (!single) i++;
      out.push(['pre', {}, ['code', {}, body.join('\n')]]);
    } else if (heading) { i++; out.push([`h${Math.min(heading[1].length + 2, 6)}`, {}, ...inline(heading[2])]); }
    else if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(row)) { i++; out.push(['hr', {}]); }
    else if (/^\s*>/.test(row)) out.push(['blockquote', {}, ...parse(take(line => /^\s*>/.test(line)).map(line => line.replace(/^\s*>\s?/, '')).join('\n'))]);
    else if (ITEM.test(row)) out.push(list(take(line => ITEM.test(line)).map(line => line.match(ITEM))));
    else if (row.includes('|') && /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/.test(rows[i + 1] || '')) {
      const [head, , ...body] = take(line => line.includes('|'));
      out.push(['div', { className: 'table' }, ['table', {}, ['tr', {}, ...cells(head).map(cell => ['th', {}, ...inline(cell)])], ...body.map(line => ['tr', {}, ...cells(line).map(cell => ['td', {}, ...inline(cell)])])]]);
    } else {
      const text = take(line => line.trim() && !/^\s*(?:#{1,6}\s|>|```|\$\$)/.test(line) && !ITEM.test(line));
      out.push(['p', {}, ...lines(text.length ? text : [rows[i++]])]);
    }
  }
  return out;
}

/** Enter at the end of a list item starts the next one, and ends the list after an empty one. */
export function nextLine(line) {
  const [, space, mark, number, text] = line.match(ITEM) || line.match(/^(\s*)(?:([-*+])|(\d+)[.)、])\s*()$/) || [];
  if (space === undefined) return null;
  if (!text) return { clear: true };
  return { insert: `\n${space}${mark ?? `${Number(number) + 1}.`} ` };
}
