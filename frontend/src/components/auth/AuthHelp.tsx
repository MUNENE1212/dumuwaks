import React from 'react';
import { MessageCircle } from 'lucide-react';
import { whatsappIntentLink, WA_PAGES } from '@/config/brand';

/** One tap to a person on WhatsApp, for every auth screen. */
const AuthHelp: React.FC<{ className?: string }> = ({ className }) => (
  <p className={className ?? 'mt-6 text-center text-sm text-ink-muted'}>
    Stuck?{' '}
    <a
      href={whatsappIntentLink('LOGIN', WA_PAGES.auth)}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 font-medium text-lumen-ink underline-offset-2 hover:underline"
    >
      <MessageCircle className="h-4 w-4" aria-hidden="true" />
      WhatsApp us
    </a>{' '}
    and a person will help.
  </p>
);

export default AuthHelp;
