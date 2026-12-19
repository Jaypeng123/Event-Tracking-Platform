export function ua(): string {
  return typeof navigator === 'undefined' ? '' : navigator.userAgent;
}
export const isLineBrowser = () => / Line\//i.test(ua());
export const isInAppBrowser = () => isLineBrowser() || /FBAN|FBAV|Instagram|MicroMessenger/i.test(ua());
export const isIOS = () => /iPhone|iPad|iPod/i.test(ua()) || (ua().includes('Mac') && typeof document !== 'undefined' && 'ontouchend' in document);
export const isAndroid = () => /Android/i.test(ua());

/** LINE 內建瀏覽器支援 openExternalBrowser=1，用系統瀏覽器開啟網址 */
export function externalBrowserUrl(url: string): string {
  const u = new URL(url);
  u.searchParams.set('openExternalBrowser', '1');
  return u.toString();
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}
