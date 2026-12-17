/** Just enough XML to read a score: elements, attributes and text. Comments, declarations and doctypes are skipped. */

export interface El {
  name: string;
  attrs: Record<string, string>;
  children: El[];
  text: string;
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

const decode = (s: string) =>
  s.includes('&')
    ? s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) =>
        e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENTITIES[e] ?? all),
      )
    : s;

/** Parses a document and returns its root element. Throws on markup it can't follow. */
export function parseXml(src: string): El {
  const root: El = { name: '', attrs: {}, children: [], text: '' };
  const stack = [root];
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    const top = stack.at(-1)!;
    if (lt < 0) break;
    if (lt > i) top.text += decode(src.slice(i, lt));
    if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt);
      if (end < 0) throw new Error('open CDATA');
      top.text += src.slice(lt + 9, end);
      i = end + 3;
    } else if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt);
      i = end < 0 ? src.length : end + 3;
    } else if (src[lt + 1] === '?' || src[lt + 1] === '!') {
      const end = src.indexOf('>', lt);
      i = end < 0 ? src.length : end + 1;
    } else if (src[lt + 1] === '/') {
      const end = src.indexOf('>', lt);
      const name = src.slice(lt + 2, end).trim();
      if (end < 0 || stack.length < 2 || top.name !== name) throw new Error(`unexpected </${name}>`);
      stack.pop();
      i = end + 1;
    } else {
      const end = src.indexOf('>', lt);
      if (end < 0) throw new Error('open tag');
      const closed = src[end - 1] === '/';
      const inner = src.slice(lt + 1, closed ? end - 1 : end);
      const name = inner.match(/^[^\s/>]+/)?.[0] ?? '';
      const el: El = { name, attrs: {}, children: [], text: '' };
      for (const m of inner.slice(name.length).matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) el.attrs[m[1]!] = decode(m[3] ?? m[4] ?? '');
      top.children.push(el);
      if (!closed) stack.push(el);
      i = end + 1;
    }
  }
  if (stack.length > 1 || !root.children[0]) throw new Error('unclosed document');
  return root.children[0];
}

/** The first child element with this name. */
export const child = (el: El | undefined, name: string): El | undefined => el?.children.find((c) => c.name === name);

/** The text of the element at a path of child names, trimmed; empty if it isn't there. */
export const textAt = (el: El | undefined, ...path: string[]): string => {
  let at = el;
  for (const name of path) at = child(at, name);
  return at?.text.trim() ?? '';
};

/** Every child element with this name. */
export const children = (el: El | undefined, name: string): El[] => el?.children.filter((c) => c.name === name) ?? [];
