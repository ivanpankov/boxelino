import type { Platform } from './Platform';
import { WebPlatform } from './WebPlatform';
import { BRIDGE_GLOBAL } from './desktopBridge';

/** True inside the Electron desktop shell, whose preload puts the bridge on the global object. */
export function inDesktop(scope: object = globalThis): boolean {
  return BRIDGE_GLOBAL in scope;
}

/**
 * The platform for where the app runs. The desktop platform is a separate chunk, loaded only inside
 * the desktop shell, so the web build never loads it.
 */
export async function createPlatform(scope: object = globalThis): Promise<Platform> {
  if (!inDesktop(scope)) return new WebPlatform();
  const { createDesktopPlatform } = await import('./DesktopPlatform');
  return createDesktopPlatform();
}
