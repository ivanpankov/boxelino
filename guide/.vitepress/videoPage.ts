/**
 * The part of VitePress's Markdown renderer that this file uses. It is declared here so that the file,
 * and the tests that import it, need none of the guide's own packages.
 */
export interface MarkdownRules {
  core: { ruler: { before(before: string, name: string, rule: (state: { src: string }) => void): void } };
}

import { clockTime, videoAddress, type ListedVideo } from './videoList';

/** Where the generated list goes: a line of this alone on the Videos page. */
export const VIDEO_LIST_MARKER = '<!--video-list-->';

/** The anchor of a `##` heading, as VitePress makes it: lower case words joined by hyphens. */
export const anchorOf = (heading: string): string =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '');

/** Square brackets and backslashes would end the link text early. */
const escape = (text: string) => text.replace(/[\\[\]]/g, '\\$&');

/**
 * The Videos page's list as Markdown: a heading for each playlist, in the order of the first video in it,
 * and a plain link to each video with its length and a link to the guide section it shows. No players and
 * no request to YouTube until a link is followed. With no videos it says so, and shows no empty groups.
 */
export function videoListMarkdown(videos: readonly ListedVideo[]): string {
  if (!videos.length)
    return [
      'The first tutorial videos are on their way. Until then, the [tutorials](./tutorials/index.md) and the',
      '[guide](./getting-started.md) cover the same ground in writing.',
    ].join('\n');
  const playlists = new Map<string, ListedVideo[]>();
  for (const video of videos) {
    const name = video.playlist ?? 'More videos';
    playlists.set(name, [...(playlists.get(name) ?? []), video]);
  }
  const lines = ['Each video opens on YouTube. Nothing is loaded from there until you follow a link.', ''];
  for (const [name, list] of playlists) {
    lines.push(`## ${name}`, '');
    for (const video of list)
      lines.push(
        `- [${escape(`${video.title} (${clockTime(video.length)})`)}](${videoAddress(video.id)}), ` +
          `shown in [${escape(video.section)}](./${video.page}.md#${anchorOf(video.section)})`,
      );
    lines.push('');
  }
  return lines.join('\n').trimEnd();
}

/** Puts the list in place of the marker on the Videos page, before the page is read as Markdown. */
export function videoPage(md: MarkdownRules, videos: readonly ListedVideo[]): void {
  md.core.ruler.before('normalize', 'video_page', (state) => {
    state.src = state.src.replace(VIDEO_LIST_MARKER, () => videoListMarkdown(videos));
  });
}
