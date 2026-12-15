/** What decides whether the page registers the service worker. */
export interface WorkerConditions {
  /** A production build: not the dev server. */
  production: boolean;
  /** The browser has service workers. */
  supported: boolean;
  /** Inside the desktop shell, which serves the page itself and needs no worker. */
  desktop: boolean;
  /** The page's protocol, such as `https:`; the desktop shell's pages are not http. */
  protocol: string;
}

/** Whether to register the worker: only a production web build, on http or https. Never the desktop shell, never the dev server. */
export function shouldRegisterWorker(c: WorkerConditions): boolean {
  return c.production && c.supported && !c.desktop && (c.protocol === 'https:' || c.protocol === 'http:');
}

/** Registers the worker beside the page, once the page has loaded so that it does not compete with it. A failure is not the person's concern: the app works without it. */
export function registerWorker(conditions: WorkerConditions): void {
  if (!shouldRegisterWorker(conditions)) return;
  const register = () => void navigator.serviceWorker.register('./sw.js').catch(() => {});
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}
