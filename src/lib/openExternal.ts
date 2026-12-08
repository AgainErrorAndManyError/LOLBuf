import { isTauri } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';

/**
 * Открыть страницу в системном браузере по умолчанию. В Tauri — плагин opener (разрешённые адреса —
 * src-tauri/capabilities/default.json), в превью макета — новая вкладка браузера.
 */
export async function openExternal(url: string): Promise<void> {
  if (isTauri()) await openUrl(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}
