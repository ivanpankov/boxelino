/**
 * The little Markdown the assistant's replies use: paragraphs, headings, bulleted and numbered lists,
 * **bold**, *italic*, `code` and fenced code blocks. Parsing is pure (tested in Node); rendering
 * builds DOM nodes and sets only `textContent`, never HTML, so text in a reply cannot become markup.
 * Unfinished syntax (a reply still streaming) stays plain text.
 */
export type Inline =
  { type: 'text'; text: string } | { type: 'code'; text: string } | { type: 'strong' | 'em'; children: Inline[] };

export type Block =
  | { type: 'p'; content: Inline[] }
  | { type: 'h'; level: 1 | 2 | 3; content: Inline[] }
  | { type: 'ul' | 'ol'; items: Inline[][] }
  | { type: 'pre'; text: string };

const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const FENCE = /^\s*```/;

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: 'p', content: parseInline(paragraph.join(' ')) });
    paragraph = [];
  };

  for (let n = 0; n < lines.length; n++) {
    const line = lines[n]!;
    if (FENCE.test(line)) {
      flush();
      const code: string[] = [];
      while (++n < lines.length && !FENCE.test(lines[n]!)) code.push(lines[n]!);
      blocks.push({ type: 'pre', text: code.join('\n') });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      const level = Math.min(3, heading[1]!.length) as 1 | 2 | 3;
      blocks.push({ type: 'h', level, content: parseInline(heading[2]!) });
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      flush();
      const type = bullet ? 'ul' : 'ol';
      const last = blocks.at(-1);
      const item = parseInline((bullet ?? numbered)![1]!);
      if (last?.type === type) last.items.push(item);
      else blocks.push({ type, items: [item] });
      continue;
    }
    // A line right after a list item continues that item.
    const last = blocks.at(-1);
    if (!paragraph.length && (last?.type === 'ul' || last?.type === 'ol') && /^\s{2,}/.test(line)) {
      last.items[last.items.length - 1]!.push({ type: 'text', text: ' ' }, ...parseInline(line.trim()));
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();
  return blocks;
}

/** `code`, **bold**, *italic* or _italic_ (not inside words, so snake_case stays as it is). */
const INLINE = /`([^`]+)`|\*\*(.+?)\*\*|(?<![\w*])\*(?![\s*])(.+?)(?<!\s)\*(?!\*)|(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)/;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let rest = text;
  while (rest) {
    const m = INLINE.exec(rest);
    if (!m) {
      out.push({ type: 'text', text: rest });
      break;
    }
    if (m.index > 0) out.push({ type: 'text', text: rest.slice(0, m.index) });
    if (m[1] !== undefined) out.push({ type: 'code', text: m[1] });
    else if (m[2] !== undefined) out.push({ type: 'strong', children: parseInline(m[2]) });
    else out.push({ type: 'em', children: parseInline((m[3] ?? m[4])!) });
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

/** The blocks as DOM nodes. Text goes in through `textContent` only. */
export function renderMarkdown(source: string, doc: Document = document): DocumentFragment {
  const fragment = doc.createDocumentFragment();
  const inline = (parent: HTMLElement, content: Inline[]) => {
    for (const part of content) {
      if (part.type === 'text') parent.append(doc.createTextNode(part.text));
      else if (part.type === 'code') {
        const code = doc.createElement('code');
        code.textContent = part.text;
        parent.append(code);
      } else {
        const el = doc.createElement(part.type);
        inline(el, part.children);
        parent.append(el);
      }
    }
  };
  for (const block of parseMarkdown(source)) {
    if (block.type === 'p' || block.type === 'h') {
      const el = doc.createElement(block.type === 'p' ? 'p' : `h${block.level + 2}`);
      inline(el, block.content);
      fragment.append(el);
    } else if (block.type === 'pre') {
      const pre = doc.createElement('pre');
      const code = doc.createElement('code');
      code.textContent = block.text;
      pre.append(code);
      fragment.append(pre);
    } else {
      const list = doc.createElement(block.type);
      for (const item of block.items) {
        const li = doc.createElement('li');
        inline(li, item);
        list.append(li);
      }
      fragment.append(list);
    }
  }
  return fragment;
}
