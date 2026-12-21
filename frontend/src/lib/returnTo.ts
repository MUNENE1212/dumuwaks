/** Where to go back to after signing in or up: only a path on this site. */
const KEY = 'dumuwaks_return_to';
const safe = (p: string | null): p is string => !!p && /^\/(?!\/)/.test(p) && !p.includes('\\');

export const rememberReturn = (path: string) => {
  if (safe(path)) sessionStorage.setItem(KEY, path);
};
export const takeReturn = (): string | null => {
  const p = sessionStorage.getItem(KEY);
  sessionStorage.removeItem(KEY);
  return safe(p) ? p : null;
};
