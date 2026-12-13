import { describe, expect, it } from 'vitest';
import type { ListedVideo } from '../guide/.vitepress/videoList';
import { anchorOf, videoListMarkdown } from '../guide/.vitepress/videoPage';

const rectangle: ListedVideo = {
  task: 'rectangle',
  title: 'Draw a rectangle',
  id: 'abcdefghijk',
  length: 65,
  playlist: 'Draw tools',
  page: 'tools/draw',
  section: 'Rectangle',
};

describe('the Videos page list', () => {
  it('says the videos are on their way while there are none, and lists nothing', () => {
    const text = videoListMarkdown([]);
    expect(text).toContain('on their way');
    expect(text).not.toContain('##');
    expect(text).not.toContain('youtube');
  });

  it('links each video with its length, and the guide section it shows', () => {
    const text = videoListMarkdown([rectangle]);
    expect(text).toContain('## Draw tools');
    expect(text).toContain('[Draw a rectangle (1:05)](https://www.youtube.com/watch?v=abcdefghijk)');
    expect(text).toContain('[Rectangle](./tools/draw.md#rectangle)');
    expect(text).not.toContain('<iframe');
  });

  it('groups by playlist in the order each first appears, and puts the rest under More videos', () => {
    const text = videoListMarkdown([
      rectangle,
      {
        ...rectangle,
        task: 'push',
        title: 'Push and pull',
        playlist: 'Modify tools',
        page: 'tools/modify',
        section: 'Push/Pull',
      },
      { ...rectangle, task: 'circle', title: 'Draw a circle', section: 'Circle' },
      { ...rectangle, task: 'loose', title: 'A loose one', playlist: undefined, section: 'Arc' },
    ]);
    expect([...text.matchAll(/^## (.*)$/gm)].map((match) => match[1])).toEqual([
      'Draw tools',
      'Modify tools',
      'More videos',
    ]);
    const draw = text.slice(text.indexOf('## Draw tools'), text.indexOf('## Modify tools'));
    expect(draw).toContain('Draw a rectangle');
    expect(draw).toContain('Draw a circle');
    expect(text).toContain('[Push/Pull](./tools/modify.md#push-pull)');
  });

  it('keeps square brackets in a title from ending the link early', () => {
    expect(videoListMarkdown([{ ...rectangle, title: 'Draw [fast]' }])).toContain('[Draw \\[fast\\] (1:05)](');
  });

  it('makes the anchor VitePress makes for a heading', () => {
    expect(['Rectangle', 'Push/Pull', 'Tape Measure', 'The Materials panel'].map(anchorOf)).toEqual([
      'rectangle',
      'push-pull',
      'tape-measure',
      'the-materials-panel',
    ]);
  });
});
