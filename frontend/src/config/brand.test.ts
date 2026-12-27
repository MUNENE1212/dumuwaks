import { describe, expect, it } from 'vitest';
import { WA_INTENTS, WA_PAGES, whatsappIntentLink, whatsappMessage } from './brand';

/**
 * The reference grammar is shared with the Emen line's assistant (ementech
 * backend/src/services/lineRefs.js). If this pattern changes, change it there
 * too, or DumuWaks taps fall back to the Emen menu. HI arrives on the line with
 * ementech PR #162; until then the words "DumuWaks:" still route the chat.
 */
const LINE_REF = new RegExp(`\\bDW-(${['BOOK', 'STATUS', 'HELP', 'JOIN', 'PAY', 'LOGIN', 'HI'].join('|')})(?:-([A-Z0-9]{1,12}))?\\b`);

describe('WhatsApp links carry context, not keywords', () => {
  it('every intent on every page: readable DumuWaks words, then a reference the line reads', () => {
    for (const intent of WA_INTENTS) {
      for (const page of Object.values(WA_PAGES)) {
        const text = whatsappMessage(intent, page);
        expect(text.startsWith('DumuWaks: ')).toBe(true);
        const m = text.match(LINE_REF);
        expect(m?.[1]).toBe(intent);
        expect(m?.[2]).toBe(page);
        expect(text.endsWith(`(ref DW-${intent}-${page})`)).toBe(true);
        expect(text.length).toBeLessThan(140);
      }
    }
  });

  it('no bare keyword is sent any more', () => {
    for (const intent of WA_INTENTS) expect(whatsappMessage(intent, WA_PAGES.home)).not.toBe(intent);
  });

  it('detail is plain and cannot break the reference', () => {
    const t = whatsappMessage('PAY', WA_PAGES.pay, 'for booking BK123 (ref DW-JOIN-X)');
    expect(t).toBe('DumuWaks: I need help with a payment for booking BK123 ref JOIN-X (ref DW-PAY-PAY)');
    expect(t.match(new RegExp(LINE_REF.source, 'g'))).toEqual(['DW-PAY-PAY']);
    expect(t.match(/\(ref DW-[A-Z]+-[A-Z0-9]+\)$/)?.[0]).toBe('(ref DW-PAY-PAY)');
  });

  it('the link is wa.me with the text encoded', () => {
    expect(whatsappIntentLink('BOOK', WA_PAGES.home)).toMatch(/^https:\/\/wa\.me\/\d+\?text=DumuWaks%3A%20I%20need%20a%20fundi%20\(ref%20DW-BOOK-HOME\)$/);
  });
});
