/**
 * Tells our own server that a page was shown, or that a WhatsApp link was
 * tapped, so the admin can see traffic (backend routes/traffic.routes.js).
 *
 * No cookie and nothing stored in the browser. Not sent at all when the
 * browser asks not to be tracked, for staff, in tests, or on admin pages.
 */
import React, { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { API_URL } from '@/config/constants';

const STAFF = new Set(['admin', 'support', 'employee']);
const PRIVATE = /^\/(admin|support-dashboard|whatsapp-desk|technician-desk|payments-desk|reports-desk|mail|setup-2fa|staff)/;
const REF = /\bDW-(BOOK|STATUS|HELP|JOIN|PAY|LOGIN)(?:-[A-Z0-9]{1,12})?\b/g;

function optedOut(): boolean {
  if (import.meta.env.MODE === 'test') return true;
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  return nav.doNotTrack === '1' || nav.globalPrivacyControl === true;
}

function send(payload: Record<string, string>) {
  try {
    const body = JSON.stringify(payload);
    const url = `${API_URL}/public/hit`;
    if (navigator.sendBeacon && navigator.sendBeacon(url, new Blob([body], { type: 'text/plain' }))) return;
    void fetch(url, { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => {});
  } catch {
    /* counting must never break a page */
  }
}

/** The DW- reference in a WhatsApp link's message, or null. */
export function waRefFromHref(href: string): string | null {
  try {
    const u = new URL(href);
    if (!/(^|\.)(wa\.me|whatsapp\.com)$/.test(u.hostname)) return null;
    const refs = (u.searchParams.get('text') || '').match(REF);
    return refs ? refs[refs.length - 1] : null;
  } catch {
    return null;
  }
}

let firstView = true;

/** Mount once inside the router. */
export function useTraffic(role?: string) {
  const { pathname } = useLocation();
  const skip = optedOut() || (role ? STAFF.has(role) : false);

  useEffect(() => {
    if (skip || PRIVATE.test(pathname)) return;
    const params = new URLSearchParams(window.location.search);
    // Where the visit came from is only known on the first page of it.
    send({ k: 'page', p: pathname, r: firstView ? document.referrer : '', u: firstView ? params.get('utm_source') || '' : '' });
    firstView = false;
  }, [pathname, skip]);

  useEffect(() => {
    if (skip) return undefined;
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      const ref = a && waRefFromHref(a.href);
      if (ref) send({ k: 'wa', w: ref });
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [skip]);
}

export const TrafficCounter: React.FC<{ role?: string }> = ({ role }) => {
  useTraffic(role);
  return null;
};
