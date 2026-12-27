/**
 * Brand facts for Dumuwaks. One place for the domain, contact lines and the
 * WhatsApp number every entry point uses. Values must agree with
 * brand.registry.json at the repo root.
 */

export const SITE_URL = 'https://dumuwaks.co.ke';
export const SITE_HOST = 'dumuwaks.co.ke';

export const BRAND = {
  name: 'Dumuwaks',
  /** Parent line, per the Emen brand architecture: products sit inside a line. */
  endorsement: 'An Emen Tech product',
  parentUrl: 'https://ementech.co.ke',
  legalName: 'Emen Engineering Limited',
  email: 'support@dumuwaks.co.ke',
  phone: '+254799954672',
  locality: 'Nairobi, Kenya',
} as const;

/** WhatsApp number linked to the Evolution API instance, digits only (E.164 without +). */
export const WHATSAPP_NUMBER: string =
  (import.meta.env.VITE_WHATSAPP_NUMBER as string | undefined)?.replace(/\D/g, '') || '254799954672';

/**
 * Tell the server a WhatsApp link was tapped (POST /api/v1/track/wa, logged
 * by nginx with the page as Referer). Never throws: a ping must not be able
 * to stop someone reaching us.
 */
export function pingWhatsAppClick(): void {
  try {
    navigator.sendBeacon?.('/api/v1/track/wa');
  } catch {
    /* the link still works */
  }
}

/** Opens a WhatsApp chat with this text typed in. Prefer whatsappIntentLink. */
export function whatsappLink(message = 'Hi DumuWaks'): string {
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
}

/**
 * One WhatsApp number answers every Emen service, DumuWaks included (director,
 * 2026-12-22). So a link must say, in words the person can read, that it is
 * DumuWaks and what they want, and end with a short reference the line's
 * assistant reads before anything else:
 *
 *   "DumuWaks: I need a fundi (ref DW-BOOK-HOME)"
 *
 * The reference routes the chat to DumuWaks at once (no Emen menu) and records
 * which page started it. Its grammar is shared with the Emen line
 * (ementech backend/src/services/lineRefs.js): DW-<INTENT>-<PAGE>, INTENT one
 * of WA_INTENTS, PAGE 1-12 capitals or digits. Never put a name, a phone
 * number or anything private in `detail`: the text sits in the URL.
 */
export const WA_INTENTS = ['BOOK', 'STATUS', 'HELP', 'JOIN', 'PAY', 'LOGIN', 'HI'] as const;
export type WaIntent = (typeof WA_INTENTS)[number];

const WA_WORDS: Record<WaIntent, string> = {
  BOOK: 'DumuWaks: I need a fundi',
  STATUS: 'DumuWaks: I want to check my booking',
  HELP: 'DumuWaks: I need help',
  JOIN: 'DumuWaks: I am a fundi and I want to join',
  PAY: 'DumuWaks: I need help with a payment',
  LOGIN: 'DumuWaks: I cannot get into my account',
  // 0799 can only message people who have written to it first: this opens that chat
  HI: 'DumuWaks: Hi, you can reach me here on WhatsApp',
};

/** Where on the site a link is. Short, so the reference stays short. */
export const WA_PAGES = {
  home: 'HOME',
  widget: 'WIDGET',
  footer: 'FOOT',
  support: 'SUPPORT',
  whatsapp: 'WAPAGE',
  pay: 'PAY',
  escrow: 'ESCROW',
  auth: 'AUTH',
  verify: 'VERIFY',
  register: 'REG',
  careers: 'CAREERS',
  settings: 'SETTINGS',
} as const;
export type WaPage = (typeof WA_PAGES)[keyof typeof WA_PAGES];

export function whatsappMessage(intent: WaIntent, page: WaPage, detail?: string): string {
  // No brackets and no second reference: the line reads the last one, and a detail must not be one.
  const more = detail ? ` ${detail.replace(/[()]/g, '').replace(/DW-/gi, '').trim().slice(0, 80)}` : '';
  return `${WA_WORDS[intent]}${more} (ref DW-${intent}-${page})`;
}

export function whatsappIntentLink(intent: WaIntent, page: WaPage, detail?: string): string {
  return whatsappLink(whatsappMessage(intent, page, detail));
}
