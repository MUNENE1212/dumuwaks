import { describe, it, expect, beforeEach, vi } from 'vitest';
import { checkForNewVersion, currentEntry, isUpdateReady, onUpdateReady, _resetForTests } from './appUpdate';

const page = (entry: string) =>
  `<!doctype html><html><head><script type="module" crossorigin src="${entry}"></script></head><body><div id="root"></div></body></html>`;

const respond = (body: string, ok = true) =>
  vi.fn().mockResolvedValue({ ok, text: () => Promise.resolve(body) }) as unknown as typeof fetch;

describe('appUpdate', () => {
  beforeEach(() => {
    _resetForTests();
    document.head.innerHTML = '<script type="module" src="/assets/index-old111.js"></script>';
  });

  it('reads the entry script this tab is running', () => {
    expect(currentEntry()).toBe('/assets/index-old111.js');
  });

  it('stays quiet while the live page names the same script', async () => {
    expect(await checkForNewVersion(respond(page('/assets/index-old111.js')))).toBe(false);
    expect(isUpdateReady()).toBe(false);
  });

  it('notices a deploy and tells listeners once', async () => {
    const seen = vi.fn();
    onUpdateReady(seen);
    expect(await checkForNewVersion(respond(page('/assets/index-new222.js')))).toBe(true);
    expect(await checkForNewVersion(respond(page('/assets/index-new333.js')))).toBe(true);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('does not take an error page, a portal page or no network for a deploy', async () => {
    expect(await checkForNewVersion(respond('Bad gateway', false))).toBe(false);
    expect(await checkForNewVersion(respond('<html><body>Log in to the Wi-Fi</body></html>'))).toBe(false);
    const down = vi.fn().mockRejectedValue(new Error('offline')) as unknown as typeof fetch;
    expect(await checkForNewVersion(down)).toBe(false);
    expect(isUpdateReady()).toBe(false);
  });

  it('does nothing on the dev server, which has no built entry script', async () => {
    document.head.innerHTML = '<script type="module" src="/src/main.tsx"></script>';
    const f = respond(page('/assets/index-new222.js'));
    expect(await checkForNewVersion(f)).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
});
