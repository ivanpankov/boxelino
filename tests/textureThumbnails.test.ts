import { describe, expect, it } from 'vitest';
import { imageThumbnail } from '../src/ui/textureThumbnails';

/** A picture that cannot be read where there is no browser: its thumbnail is settled as null. */
const picture = (n: number) => `data:image/png;base64,AAAA${'A'.repeat(n * 4)}`;

describe('image thumbnails', () => {
  it('tells a listener once when a picture is ready, however often it asked while it was being read', async () => {
    const image = picture(1);
    let told = 0;
    const listener = () => void told++;
    for (let i = 0; i < 5; i++) expect(imageThumbnail(image, listener)).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(told).toBe(1);
  });

  it('tells each different listener once, and keeps the result for the next asker', async () => {
    const image = picture(2);
    const told: string[] = [];
    imageThumbnail(image, () => void told.push('a'));
    imageThumbnail(image, () => void told.push('b'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(told).toEqual(['a', 'b']);
    // Settled now: the answer comes at once, and no one is told again.
    expect(imageThumbnail(image, () => void told.push('c'))).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(told).toEqual(['a', 'b']);
  });
});
