import React, { useState } from 'react';
import { Mail, X } from 'lucide-react';
import { useAppSelector } from '@/store/hooks';
import ResendVerification from '@/components/auth/ResendVerification';

/** Shown on the dashboard until the email is confirmed. Resend waits 60 s between sends. */
const EmailVerificationBanner: React.FC = () => {
  const { user, verificationEmailSent } = useAppSelector((state) => state.auth);
  const [dismissed, setDismissed] = useState(false);

  if (!user || user.isEmailVerified || dismissed) return null;

  return (
    <div className="mb-4 flex flex-col gap-3 rounded-md border border-warn/40 bg-warn-100 px-4 py-3 sm:flex-row sm:items-start sm:justify-between" data-testid="email-verification-banner">
      <div className="flex items-start gap-2 text-sm text-ink">
        <Mail className="mt-0.5 h-5 w-5 shrink-0 text-warn-ink" aria-hidden="true" />
        <span>
          {verificationEmailSent === false
            ? 'We could not send your confirmation email when you signed up. Send a new link:'
            : 'Please confirm your email. We sent a link to your inbox; if it is not there, send a new one:'}
        </span>
      </div>
      <div className="flex items-start gap-2 sm:shrink-0">
        <ResendVerification email={user.email} compact />
        <button
          onClick={() => setDismissed(true)}
          className="flex h-9 w-9 items-center justify-center text-ink-muted hover:text-ink"
          aria-label="Hide this message"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};

export default EmailVerificationBanner;
