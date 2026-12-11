import type { MarkdownRenderer } from 'vitepress';
import { clockTime, videoAddress, type ListedVideo } from './videoList';

/**
 * Under the heading of each section that has a published tutorial video, adds a plain link to it:
 * "Watch: <title> (<length>)". It is built into the page, so the page has no script, no player and
 * no request to YouTube until the link is followed. Sections with no video are left alone.
 */
export function watchLinks(md: MarkdownRenderer, videos: readonly ListedVideo[]): void {
  /** Square brackets and backslashes would end the link text early. */
  const escape = (text: string) => text.replace(/[\\[\]]/g, '\\$&');

  md.core.ruler.after('block', 'watch_links', (state) => {
    const page = (state.env as { relativePath?: string }).relativePath?.replace(/\.md$/, '');
    if (!page) return;
    // From the end, so that the places still to look at do not move.
    for (let at = state.tokens.length - 3; at >= 0; at--) {
      const [open, text] = [state.tokens[at], state.tokens[at + 1]];
      if (open?.type !== 'heading_open' || open.tag !== 'h2') continue;
      const video = videos.find((v) => v.page === page && v.section === text?.content);
      if (!video) continue;
      const paragraph = new state.Token('paragraph_open', 'p', 1);
      const inline = new state.Token('inline', '', 0);
      inline.content = `[${escape(`Watch: ${video.title} (${clockTime(video.length)})`)}](${videoAddress(video.id)})`;
      inline.children = [];
      state.tokens.splice(at + 3, 0, paragraph, inline, new state.Token('paragraph_close', 'p', -1));
    }
  });
}
