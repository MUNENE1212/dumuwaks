import { expect, it } from 'vitest';
import { readFileSync } from 'fs';

it('the service worker never stores API responses or the page', () => {
  const sw = readFileSync('public/sw.js', 'utf8');
  expect(sw).not.toMatch(/api\/v1|precacheAndRoute|NavigationRoute|NetworkFirst|StaleWhileRevalidate/);
  expect(sw).toMatch(/startsWith\('\/api\/'\)/);
  expect(sw).toMatch(/caches\.delete/);
});
