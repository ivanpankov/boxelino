/** VitePress's default theme, with what the guide needs on top of it to be accessible. */
import type { Theme } from 'vitepress';
import DefaultTheme from 'vitepress/theme';
import { jumpWhenMotionIsReduced } from './reducedMotion';
import { returnFocusAfterSearch } from './searchFocus';
import './guide.css';

export default {
  extends: DefaultTheme,
  enhanceApp() {
    // The pages are also rendered at build time, where there is no window.
    if (typeof window === 'undefined') return;
    jumpWhenMotionIsReduced(window);
    returnFocusAfterSearch(window);
  },
} satisfies Theme;
