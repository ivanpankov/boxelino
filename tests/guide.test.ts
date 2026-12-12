/**
 * Keeps the user guide (`guide/`) in step with the app: a section for every tool, the default
 * shortcuts, and the notices a reader must see. It reads the Markdown as text and needs nothing
 * from the guide's own packages. Whether the prose is true it cannot tell.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { comboLabel, commandsFor } from '../src/input/Keymap';
import { createTools } from '../src/tools/catalog';
import { clockTime, readVideoList, videoAddress, type ListedVideo } from '../guide/.vitepress/videoList';

const GUIDE = fileURLToPath(new URL('../guide/', import.meta.url));

/** A page's text with Unix line ends, which a Windows checkout may have changed (`core.autocrlf`). */
const read = (page: string) => readFileSync(join(GUIDE, page), 'utf8').replace(/\r\n/g, '\n');

/** Every page of the guide, as paths below `guide/`; included snippets are not pages. */
function pages(folder = ''): string[] {
  return readdirSync(join(GUIDE, folder), { withFileTypes: true }).flatMap((entry) => {
    if (['node_modules', '.vitepress', 'parts'].includes(entry.name)) return [];
    const path = folder + entry.name;
    if (entry.isDirectory()) return pages(`${path}/`);
    return path.endsWith('.md') ? [path] : [];
  });
}

/** Text as a reader meets it: without emphasis marks and line breaks. */
const plain = (markdown: string) => markdown.replace(/\*\*/g, '').replace(/\s+/g, ' ');

/** The level-2 sections of a page: heading to text. */
function sections(markdown: string): Map<string, string> {
  return new Map(
    markdown
      .split(/^## /m)
      .slice(1)
      .map((part): [string, string] => {
        const end = part.indexOf('\n');
        return [part.slice(0, end).trim(), part.slice(end + 1)];
      }),
  );
}

const allTools = () => Object.values(createTools()).flat();

const toolSections = () =>
  new Map(
    pages()
      .filter((page) => page.startsWith('tools/'))
      .flatMap((page) => [...sections(read(page))]),
  );

/** The tools that no tool page has a section for. */
const withoutSection = (tools: readonly { label: string }[]) => {
  const found = toolSections();
  return tools.map((tool) => tool.label).filter((label) => !found.has(label));
};

/** Where the shortcut page differs from the app's default keys. Its last section is about fixed keys. */
function shortcutProblems(markdown: string): string[] {
  const expected = new Map(
    commandsFor(allTools())
      .filter((command) => command.defaults.length)
      .map((command) => [command.label, command.defaults.map(comboLabel).join(' ')]),
  );
  const problems: string[] = [];
  const listed = new Set<string>();
  const [commands = ''] = markdown.split('## Keys and buttons that cannot be changed');
  for (const row of commands.split('\n').filter((line) => line.startsWith('|'))) {
    const [label = '', keys = ''] = row
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
    if (label === 'Command' || /^-+$/.test(label)) continue;
    const shown = [...keys.matchAll(/`([^`]+)`/g)].map((match) => match[1]).join(' ');
    if (!expected.has(label)) problems.push(`unknown: ${label}`);
    else if (shown !== expected.get(label)) problems.push(`different: ${label}`);
    listed.add(label);
  }
  for (const label of expected.keys()) if (!listed.has(label)) problems.push(`missing: ${label}`);
  return problems;
}

describe('guide pages', () => {
  it('are all in the navigation, and the navigation names no other', () => {
    const config = read('.vitepress/config.mts');
    const list = config.slice(config.indexOf('const PAGES'), config.indexOf('export default'));
    const linked = [...list.matchAll(/link: '\/([^']*)'/g)].map((match) => `${match[1] || 'index'}.md`);
    expect(linked.sort()).toEqual(pages().sort());
    // The side menu, and the top bar's Contents for the front page, which has no side menu.
    expect(config).toContain('sidebar: PAGES');
    expect(config).toContain("{ text: 'Contents', items: PAGES }");
  });
});

/** The pictures a page shows: what stands in for each, and its file as a path below `guide/`. */
const pictures = (page: string, markdown: string) =>
  [...markdown.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g)].map(([, alt = '', target = '']) => ({
    alt: alt.trim(),
    file: posix.normalize(posix.join(posix.dirname(page), target)),
  }));

/** The pictures of a page that are not there, or have nothing to stand in for them. */
const pictureProblems = (page: string, markdown: string) =>
  pictures(page, markdown).flatMap(({ alt, file }) => [
    ...(alt ? [] : [`no alternative text: ${file}`]),
    ...(existsSync(join(GUIDE, file)) ? [] : [`no such picture: ${file}`]),
  ]);

describe('pictures', () => {
  const shown = () => pages().flatMap((page) => pictures(page, read(page)));

  it('all exist and have alternative text', () => {
    expect(pages().flatMap((page) => pictureProblems(page, read(page)))).toEqual([]);
    // Written as HTML, a picture would escape the check.
    for (const page of pages()) expect(read(page), page).not.toContain('<img');
  });

  it('would show a missing picture and a missing alternative text', () => {
    const page = '![](../images/rotate.png)\n![A teapot.](../images/teapot.png)';
    expect(pictureProblems('tools/modify.md', page)).toEqual([
      'no alternative text: images/rotate.png',
      'no such picture: images/teapot.png',
    ]);
  });

  it('are on Getting started', () => {
    expect(pictures('getting-started.md', read('getting-started.md')).length).toBeGreaterThan(0);
  });

  it('are all shown on some page: none is left over', () => {
    const files = readdirSync(join(GUIDE, 'images')).map((name) => posix.join('images', name));
    expect([...new Set(shown().map(({ file }) => file))].sort()).toEqual(files.sort());
  });
});

describe('support limits notice', () => {
  it.each(['index.md', 'getting-started.md'])('is on %s', (page) => {
    expect(read(page)).toContain('<!--@include: ./parts/support.md-->');
  });

  it('says what is needed, what is not supported and what is not checked', () => {
    const notice = plain(read('parts/support.md'));
    expect(notice).toContain('needs a mouse and a keyboard');
    expect(notice).toContain('Touch and tablets are not supported yet');
    expect(notice).toContain('works in Chrome, Edge and Firefox');
    expect(notice).toContain('In Firefox, saving downloads a copy');
    expect(notice).toContain('has not been checked in Safari or on macOS');
  });
});

describe('tool pages', () => {
  it('have a section headed with the name of every tool', () => {
    expect(withoutSection(allTools())).toEqual([]);
  });

  it('would miss a tool added without one', () => {
    expect(withoutSection([...allTools(), { label: 'Stand-in' }])).toEqual(['Stand-in']);
  });

  it('give each tool its default key, or say that it has none', () => {
    const found = toolSections();
    for (const tool of allTools()) {
      const text = found.get(tool.label) ?? '';
      if (tool.shortcut) expect(text, tool.label).toContain(`\nKey: \`${comboLabel({ key: tool.shortcut })}\`\n`);
      else expect(text, tool.label).toContain('\nNo key until you');
    }
  });
});

describe('shortcut page', () => {
  const page = read('shortcuts.md');

  it('lists every default shortcut, and no other', () => {
    expect(shortcutProblems(page)).toEqual([]);
  });

  it('would show a missing, a different and an unknown key', () => {
    const changed = page
      .replace('| Push/Pull | `P` |\n', '')
      .replace('| Line | `L` |', '| Line | `I` |')
      .replace('| Redo | `Ctrl+Y` `Ctrl+Shift+Z` |', '| Redo | `Ctrl+Y` |')
      .replace('| Arc | `A` |', '| Arc | `A` |\n| Teleport | `J` |');
    expect(shortcutProblems(changed).sort()).toEqual([
      'different: Line',
      'different: Redo',
      'missing: Push/Pull',
      'unknown: Teleport',
    ]);
  });
});

describe('notices about Claude', () => {
  /** Where the first instruction could start: a sub-heading, a numbered step or a command block. */
  const firstInstruction = (markdown: string) => markdown.search(/^(## |\d+\. |```)/m);

  it('open the AI assistant page, before any setup', () => {
    const page = read('ai-assistant.md');
    expect(page.startsWith('# AI assistant\n\n::: danger Untested\n')).toBe(true);
    const notice = plain(page.slice(0, page.indexOf('\n:::\n')));
    expect(notice).toContain('never been tried with a real Anthropic API key');
    expect(notice).toContain('may fail or behave unexpectedly');
    expect(notice).toContain('billed to your key');
    expect(page.indexOf('\n:::\n')).toBeLessThan(firstInstruction(page));
  });

  it('say on the Claude Code page, before its steps, that the published app is not enough', () => {
    const page = read('claude-code.md');
    const at = page.indexOf('::: warning Not with the published app');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(firstInstruction(page));
    const notice = plain(page.slice(at, page.indexOf('\n:::\n', at)));
    expect(notice).toContain('run from source');
    expect(notice).toContain('desktop app');
    expect(notice).toContain('cannot connect to the app published on this site');
  });

  it('call the assistant untested where the front page first mentions it', () => {
    const page = read('index.md');
    const item = page.split(/\n(?=- |\n)/).find((part) => /assistant/i.test(part));
    expect(item).toContain('untested');
  });
});

/** Where the list of published videos disagrees with the guide's pages, or with itself, naming the task. */
function videoListProblems(list: readonly ListedVideo[], pageText: (page: string) => string | undefined): string[] {
  const problems: string[] = [];
  const [places, tasks] = [new Set<string>(), new Set<string>()];
  for (const video of list) {
    const problem = (what: string) => problems.push(`${video.task}: ${what}`);
    const markdown = pageText(`${video.page}.md`);
    if (markdown === undefined) problem(`unknown page ${video.page}`);
    else if (!sections(markdown).has(video.section)) problem(`unknown section "${video.section}" on ${video.page}`);
    const place = `${video.page}#${video.section}`;
    if (places.has(place)) problem(`section listed twice: ${place}`);
    if (tasks.has(video.task)) problem('task listed twice');
    places.add(place);
    tasks.add(video.task);
    if (!/^[\w-]{11}$/.test(video.id)) problem(`not a YouTube ID: ${video.id}`);
    if (!(video.length > 0)) problem('no length');
  }
  return problems;
}

describe('list of published tutorial videos', () => {
  const pageText = (page: string) => (existsSync(join(GUIDE, page)) ? read(page) : undefined);
  const rectangle: ListedVideo = {
    task: 'rectangle',
    title: 'Draw a rectangle',
    id: 'abcdefghijk',
    length: 16,
    page: 'tools/draw',
    section: 'Rectangle',
  };

  it('puts every video on a page and section the guide has', () => {
    expect(videoListProblems(readVideoList(), pageText)).toEqual([]);
  });

  it('would show an unknown page, an unknown section and a section listed twice, by task', () => {
    const list: ListedVideo[] = [
      rectangle,
      { ...rectangle, task: 'again' },
      { ...rectangle, task: 'nowhere', page: 'tools/teapot' },
      { ...rectangle, task: 'circle', section: 'Square' },
    ];
    expect(videoListProblems(list, pageText)).toEqual([
      'again: section listed twice: tools/draw#Rectangle',
      'nowhere: unknown page tools/teapot',
      'circle: unknown section "Square" on tools/draw',
    ]);
  });

  it('would show a task listed twice, an ID that is not YouTube’s and a missing length', () => {
    const list: ListedVideo[] = [
      rectangle,
      { ...rectangle, section: 'Circle', id: 'watch?v=abc' },
      { ...rectangle, task: 'arc', section: 'Arc', length: 0 },
    ];
    expect(videoListProblems(list, pageText)).toEqual([
      'rectangle: task listed twice',
      'rectangle: not a YouTube ID: watch?v=abc',
      'arc: no length',
    ]);
  });
});

describe('video links', () => {
  it('give lengths as YouTube shows them', () => {
    expect([0, 9.9, 65, 600, 3600, 3725].map(clockTime)).toEqual([
      '0:00',
      '0:09',
      '1:05',
      '10:00',
      '1:00:00',
      '1:02:05',
    ]);
  });

  it('lead to the video', () => {
    expect(videoAddress('abc123')).toBe('https://www.youtube.com/watch?v=abc123');
  });
});
