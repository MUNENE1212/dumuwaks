import React, { useState } from 'react';
import { Button, Input } from '@/components/ui';
import { resendVerification } from '@/services/authFlows';
import { useCooldown } from '@/hooks/useCooldown';
import { whatsappIntentLink, WA_PAGES } from '@/config/brand';

interface Props {
  /** Known when the person is logged in; otherwise they type it. */
  email?: string;
  compact?: boolean;
}

/**
 * Ask for a new verification link. Disabled for 60 s after each send.
 * When logged in, the server says whether the email actually went out.
 */
const ResendVerification: React.FC<Props> = ({ email: knownEmail, compact }) => {
  const [email, setEmail] = useState(knownEmail || '');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const cooldown = useCooldown(60);

  const send = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!email || cooldown.active) return;
    setBusy(true);
    setNote(null);
    const r = await resendVerification(email);
    setBusy(false);
    if (!r.ok) {
      setNote({
        tone: 'bad',
        text:
          r.reason === 'rate_limited'
            ? 'We have sent several links already. Check your inbox and spam folder, or try again in an hour.'
            : 'We could not send it right now. Try again shortly, or WhatsApp us.',
      });
      return;
    }
    cooldown.start();
    if (r.sent === false) {
      setNote({ tone: 'bad', text: 'Our email did not go out. Try again in a minute, or WhatsApp us and we will confirm you by hand.' });
    } else {
      setNote({ tone: 'ok', text: knownEmail ? `Sent to ${knownEmail}. Check your inbox and spam folder.` : 'If that email needs confirming, a new link is on its way.' });
    }
  };

  const label = busy ? 'Sending…' : cooldown.active ? `Send again in ${cooldown.left}s` : 'Send a new link';

  return (
    <form onSubmit={send} className={compact ? 'flex flex-col gap-2' : 'space-y-3'} noValidate>
      {!knownEmail && (
        <Input
          label="Your email"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
        />
      )}
      <Button type="submit" variant={compact ? 'secondary' : 'primary'} size={compact ? 'sm' : 'lg'} className={compact ? '' : 'w-full'} disabled={busy || cooldown.active || !email}>
        {label}
      </Button>
      {note && (
        <p role="status" className={note.tone === 'ok' ? 'text-sm text-ok-ink' : 'text-sm text-warn-ink'}>
          {note.text}{' '}
          {note.tone === 'bad' && (
            <a className="underline" href={whatsappIntentLink('LOGIN', WA_PAGES.verify, 'my confirmation email did not arrive')} target="_blank" rel="noopener noreferrer">
              WhatsApp us
            </a>
          )}
        </p>
      )}
    </form>
  );
};

export default ResendVerification;
