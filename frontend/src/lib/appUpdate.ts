/**
 * Notices when a deploy has replaced the code this tab is running.
 *
 * index.html is never cached (nginx sends no-store, the service worker leaves
 * pages alone), so it always names the newest entry script. If it no longer
 * names the one this tab loaded, a newer version is live. The tab then says so
 * and loads the new version on the next page change, never while someone is
 * typing on the page they are on.
 */

const CHECK_EVERY_MS = 5 * 60_000;

let ready = false;
const listeners = new Set<() => void>();

export function isUpdateReady(): boolean {
  return ready;
}

export function onUpdateReady(fn: () => void): () => void {
  listeners.add(fn);
  if (ready) fn();
  return () => {
    listeners.delete(fn);
  };
}

function markReady(): void {
  if (ready) return;
  ready = true;
  listeners.forEach((fn) => fn());
}

/** The path of the entry script this tab is running, e.g. /assets/index-abc123.js. */
export function currentEntry(doc: Document = document): string | null {
  const s = doc.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]');
  if (!s) return null; // the dev server: nothing to compare
  try {
    return new URL(s.src, window.location.href).pathname;
  } catch {
    return null;
  }
}

/** True when the live index.html names a different entry script. Network trouble is not an update. */
export async function checkForNewVersion(fetchImpl: typeof fetch = fetch): Promise<boolean> {
  if (ready) return true;
  const entry = currentEntry();
  if (!entry) return false;
  try {
    const res = await fetchImpl('/', { cache: 'no-store', headers: { Accept: 'text/html' } });
    if (!res.ok) return false;
    const html = await res.text();
    // Only a real page of ours counts: an error page or a captive portal does not
    if (!/<script[^>]+type="module"[^>]+\/assets\//.test(html)) return false;
    if (html.includes(entry)) return false;
    markReady();
    return true;
  } catch {
    return false;
  }
}

let started = false;

/** Check now and then, and when the tab comes back into view. */
export function startUpdateWatch(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  window.setInterval(() => void checkForNewVersion(), CHECK_EVERY_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void checkForNewVersion();
  });
}

/** Test helper. */
export function _resetForTests(): void {
  ready = false;
  listeners.clear();
}
