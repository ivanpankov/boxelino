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
    const linked = [...list.matchAll(/link: '\/([^']*)'/g)].map(
      (match) => `${match[1]?.replace(/(^|\/)$/, '$1index') ?? ''}.md`,
    );
    expect(linked.sort()).toEqual(pages().sort());
    // The side menu, and the top bar's Contents for the front page, which has no side menu.
    expect(config).toContain('sidebar: PAGES');
    expect(config).toContain("{ text: 'Contents', items: PAGES }");
  });
});

/** A page's text from its first heading on. */
const withoutFrontMatter = (markdown: string) => markdown.replace(/^---\n[^]*?\n---\n\n/, '');

/** The `description` of a page's front matter, which is quoted, or nothing. */
const descriptionOf = (markdown: string) =>
  /^---\n(?:[^]*?\n)?description: "(.*)"\n(?:[^]*?\n)?---/.exec(markdown)?.[1];

/** What is wrong with the descriptions of these pages, given as path to text: none, a wrong length or a shared one. */
function descriptionProblems(texts: Map<string, string>): string[] {
  const problems: string[] = [];
  const owners = new Map<string, string>();
  for (const [page, markdown] of texts) {
    const description = descriptionOf(markdown);
    if (description === undefined) problems.push(`no description: ${page}`);
    else if (description.length < 50 || description.length > 160)
      problems.push(`${description.length} characters, not 50 to 160: ${page}`);
    else if (owners.has(description)) problems.push(`same description: ${owners.get(description)} and ${page}`);
    else owners.set(description, page);
  }
  return problems;
}

describe('page descriptions', () => {
  it('are on every page, 50 to 160 characters, and no two alike', () => {
    expect(descriptionProblems(new Map(pages().map((page) => [page, read(page)])))).toEqual([]);
  });

  it('would show a missing, a short, a long and a shared description', () => {
    const page = (description?: string) =>
      `---\n${description === undefined ? '' : `description: "${description}"\n`}title: T\n---\n\n# Page\n`;
    const fine = 'x'.repeat(60);
    expect(
      descriptionProblems(
        new Map([
          ['a.md', page()],
          ['b.md', page('short')],
          ['c.md', page('y'.repeat(161))],
          ['d.md', page(fine)],
          ['e.md', page(fine)],
          ['f.md', '# No front matter\n'],
        ]),
      ),
    ).toEqual([
      'no description: a.md',
      '5 characters, not 50 to 160: b.md',
      '161 characters, not 50 to 160: c.md',
      'same description: d.md and e.md',
      'no description: f.md',
    ]);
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
    expect(notice).toContain('made for a mouse and a keyboard');
    expect(notice).toContain('only been tried with a simulated touchscreen, not on a real tablet');
    expect(notice).toContain('works in Chrome, Edge and Firefox');
    expect(notice).toContain('In Firefox, saving downloads a copy');
    expect(notice).toContain('has not been checked in Safari or on macOS');
  });
});

describe('tutorials', () => {
  const tutorials = pages().filter((page) => page.startsWith('tutorials/') && page !== 'tutorials/index.md');

  it('are the bookshelf and the box for 3D printing, each with pictures', () => {
    expect(tutorials.sort()).toEqual(['tutorials/bookshelf.md', 'tutorials/print-box.md']);
    for (const page of tutorials) expect(pictures(page, read(page)).length, page).toBeGreaterThan(2);
  });

  it('are listed on the tutorials page', () => {
    const index = read('tutorials/index.md');
    for (const page of tutorials) expect(index, page).toContain(`(./${page.replace('tutorials/', '')})`);
  });

  it('would show a picture that is missing, or has no text to stand in for it', () => {
    expect(
      pictureProblems('tutorials/bookshelf.md', '![](../images/bookshelf-wood.png)\n![Shelf.](../images/teapot.png)'),
    ).toEqual(['no alternative text: images/bookshelf-wood.png', 'no such picture: images/teapot.png']);
  });
});

describe('Textures', () => {
  it('is explained where the guide says where data is kept', () => {
    const files = plain(read('files.md'));
    expect(files).toContain('your list of [Textures]');
    expect(files).toContain("Clearing the site's data in your browser removes all of them");
    expect(files).toContain('A texture you used in a saved `.boxe` file stays in that file');
    expect(files).toContain('keeps its own, the list of textures included');
  });

  it('says in the materials page what the list starts with, its groups and the ways to add, save and remove', () => {
    const page = plain(read('tools/materials.md'));
    for (const text of [
      'Oak and Pine',
      'Wood, Masonry, Tile, Stone, Surfaces, Metal and Fabric',
      'Other',
      'Get Textures…',
      'Import from .boxe…',
      'Import Image…',
      'already in Textures',
      'Save to Textures',
      'Replace',
      'Keep both',
      'Remove Textures…',
      'Models keep their own copy',
      "clearing the site's data erases it",
    ])
      expect(page, text).toContain(text);
    expect(page).not.toContain('My Textures');
  });

  it('is named on the desktop app page and linked to sections that exist', () => {
    expect(plain(read('desktop-app.md'))).toContain('[Textures](./tools/materials.md#textures)');
    const headings = [...sections(read('tools/materials.md')).keys()];
    for (const heading of ['Textures', 'Adding textures', 'Keeping textures']) expect(headings).toContain(heading);
    expect(plain(read('privacy.md'))).toContain('[Adding textures](./tools/materials.md#adding-textures)');
  });

  it('says in the privacy page that Get Textures… is the only request for textures, and what it sends', () => {
    const privacy = plain(read('privacy.md'));
    for (const text of [
      'Get Textures…',
      'the only time the app asks for textures',
      'no cookies',
      'GitHub can see your internet address',
    ])
      expect(privacy, text).toContain(text);
  });

  it('is not called the library or My Textures anywhere in the guide', () => {
    for (const page of pages()) {
      const text = plain(read(page));
      expect(text, page).not.toContain('My Textures');
      expect(text, page).not.toMatch(/texture library/i);
    }
  });
});

describe('the move to boxelino.com', () => {
  it('is explained where the guide says where data is kept', () => {
    const page = plain(read('files.md'));
    expect(page).toContain('The site moved to boxelino.com');
    expect(page).toContain('starts without the preferences, autosaved work, recent files and API key');
    expect(page).toContain('what it kept can no longer be reached');
    expect(page).toContain('Work you saved as a `.boxe` file opens as before');
  });

  it('keeps the domain: a CNAME file names it', () => {
    expect(readFileSync(join(GUIDE, 'public/CNAME'), 'utf8').trim()).toBe('boxelino.com');
  });
});

describe('front page', () => {
  const front = read('index.md');

  it('has the slogan, and a picture of the app with text for it', () => {
    expect(front).toContain('text: Free 3D software for hobby enthusiasts.');
    const src = /^ {4}src: (\/\S+)$/m.exec(front)?.[1];
    expect(src).toBeDefined();
    expect(existsSync(join(GUIDE, 'public', src ?? ''))).toBe(true);
    expect(/^ {4}alt: .{20,}$/m.test(front)).toBe(true);
  });

  it('offers the app, the Windows download and the ways in', () => {
    for (const link of [
      'link: /app/',
      'releases/latest',
      'link: /getting-started',
      'link: /tutorials/',
      '](./videos.md)',
    ])
      expect(front, link).toContain(link);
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
    const page = withoutFrontMatter(read('ai-assistant.md'));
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
