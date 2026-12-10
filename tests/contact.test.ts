import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ISSUES_URL, SUPPORT_EMAIL, WEBSITE_URL } from '../src/app/contact';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  author: { name: string; email: string; url: string };
  homepage: string;
  bugs: { url: string; email: string };
};

describe('contact details', () => {
  it('are the same in the app as in package.json, which the installers read', () => {
    expect(manifest.author).toEqual({ name: 'Boxelino', email: SUPPORT_EMAIL, url: WEBSITE_URL });
    expect(manifest.homepage).toBe(WEBSITE_URL);
    expect(manifest.bugs).toEqual({ url: ISSUES_URL, email: SUPPORT_EMAIL });
  });
});
