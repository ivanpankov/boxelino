/** Set by the build from package.json (vite.config.ts `define`). */
declare const __APP_VERSION__: string | undefined;

/** The app's version, shown in Help → About. */
export const VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
