import { describe, expect, it } from 'vitest';
import { parseInline, parseMarkdown } from '../src/ui/markdown';

const text = (t: string) => ({ type: 'text', text: t });

describe('parseMarkdown (assistant replies)', () => {
  it('splits paragraphs on blank lines and joins wrapped lines', () => {
    expect(parseMarkdown('First line\nstill first.\n\nSecond.')).toEqual([
      { type: 'p', content: [text('First line still first.')] },
      { type: 'p', content: [text('Second.')] },
    ]);
  });

  it('reads bulleted and numbered lists, and headings', () => {
    expect(parseMarkdown('## Plan\n- Top 1.8 m\n- Four legs\n  of 5 cm\n\n1. Draw\n2. Push')).toEqual([
      { type: 'h', level: 2, content: [text('Plan')] },
      { type: 'ul', items: [[text('Top 1.8 m')], [text('Four legs'), text(' '), text('of 5 cm')]] },
      { type: 'ol', items: [[text('Draw')], [text('Push')]] },
    ]);
  });

  it('reads bold, italic and code, but leaves snake_case and unfinished marks alone', () => {
    expect(parseInline('A **solid** top, *oak* or _pine_, via `push_pull`.')).toEqual([
      text('A '),
      { type: 'strong', children: [text('solid')] },
      text(' top, '),
      { type: 'em', children: [text('oak')] },
      text(' or '),
      { type: 'em', children: [text('pine')] },
      text(', via '),
      { type: 'code', text: 'push_pull' },
      text('.'),
    ]);
    expect(parseInline('make_group and connected_to_face')).toEqual([text('make_group and connected_to_face')]);
    expect(parseInline('Still **stream')).toEqual([text('Still **stream')]);
    expect(parseInline('2 * 3 * 4')).toEqual([text('2 * 3 * 4')]);
  });

  it('keeps fenced code as it is, even unfinished while streaming', () => {
    expect(parseMarkdown('Here:\n```js\nconst a = **1**;\n```\nDone.')).toEqual([
      { type: 'p', content: [text('Here:')] },
      { type: 'pre', text: 'const a = **1**;' },
      { type: 'p', content: [text('Done.')] },
    ]);
    expect(parseMarkdown('```\nhalf')).toEqual([{ type: 'pre', text: 'half' }]);
  });

  it('turns markup in a reply into text, never into elements', () => {
    const blocks = parseMarkdown('<script>alert(1)</script> and <b>bold</b>');
    expect(blocks).toEqual([{ type: 'p', content: [text('<script>alert(1)</script> and <b>bold</b>')] }]);
  });
});
