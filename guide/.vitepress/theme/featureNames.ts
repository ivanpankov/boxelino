/**
 * Names the cards of the front page. The default theme makes each card a link around an `<article>`, and
 * browsers leave the text of an article out of the link's name, so a screen reader would announce three
 * links with no name. The name given is the card's own text, which is what a person sees.
 */
export function nameFeatureLinks(page: Window): void {
  const { document } = page;
  const name = () => {
    for (const link of document.querySelectorAll<HTMLElement>('a.VPFeature:not([aria-label])')) {
      const text = link.innerText.replace(/\s+/g, ' ').trim();
      if (text) link.setAttribute('aria-label', text);
    }
  };
  name();
  // The front page is drawn after the first look at the document, and again when a link leads back to it.
  new MutationObserver(name).observe(document.body, { childList: true, subtree: true });
}
