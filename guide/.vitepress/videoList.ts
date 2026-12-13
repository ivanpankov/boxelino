// The tutorial videos published on YouTube, `videos.json`, from which the guide's build puts a
// "Watch:" link under the section each one shows. Once a video is uploaded, add its entry: the task's
// name, the video's title, its YouTube ID, its length in seconds and the guide page and `##` section.
// It uses nothing but Node, so that the guide's build and the tests can both read it.
import { readFileSync } from 'node:fs';

/** One published video, and where in the guide it belongs. */
export interface ListedVideo {
  /** The task the video shows, such as `rectangle`: one name for a video through all its remakes. */
  task: string;
  /** What the guide's link says. */
  title: string;
  /** The video's address on YouTube is `https://www.youtube.com/watch?v=<id>`. */
  id: string;
  /** In seconds. */
  length: number;
  /** The YouTube playlist it is in, which the Videos page groups by. Left out, it is listed under "More videos". */
  playlist?: string;
  /** The guide page below `guide/`, without `.md`, and the `##` heading on it. */
  page: string;
  section: string;
}

export const readVideoList = (file = new URL('./videos.json', import.meta.url)): ListedVideo[] =>
  (JSON.parse(readFileSync(file, 'utf8')) as { videos: ListedVideo[] }).videos;

/** `m:ss`, or `h:mm:ss` from an hour: the way YouTube shows times. Part seconds are left off. */
export function clockTime(seconds: number): string {
  const whole = Math.floor(seconds);
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  const two = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

export const videoAddress = (id: string): string => `https://www.youtube.com/watch?v=${id}`;
