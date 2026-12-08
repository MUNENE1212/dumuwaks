import React, { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { CheckCircle2, Clock, LinkIcon, WifiOff } from 'lucide-react';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { updateUser } from '@/store/slices/authSlice';
import { Button, Spinner } from '@/components/ui';
import AuthShell from '@/components/auth/AuthShell';
import ResendVerification from '@/components/auth/ResendVerification';
import { verifyEmailToken, VerifyCode } from '@/services/authFlows';

type State = 'checking' | VerifyCode | 'OFFLINE';

/** The page the verification email links to. Every state says what to do next. */
const VerifyEmail: React.FC = () => {
  const { token = '' } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const { user, isAuthenticated } = useAppSelector((s) => s.auth);
  const [state, setState] = useState<State>(token ? 'checking' : 'TOKEN_INVALID');
  const ran = useRef(false);

  useEffect(() => {
    if (!token || ran.current) return; // one request, even under StrictMode
    ran.current = true;
    verifyEmailToken(token).then((r) => {
      if (r.code === null) return setState('OFFLINE');
      setState(r.code);
      if ((r.code === 'VERIFIED' || r.code === 'ALREADY_VERIFIED') && isAuthenticated) dispatch(updateUser({ isEmailVerified: true }));
    });
  }, [token, dispatch, isAuthenticated]);

  const next = isAuthenticated
    ? { label: 'Go to my dashboard', to: '/dashboard' }
    : { label: 'Log in', to: '/login' };

  if (state === 'checking') {
    return (
      <AuthShell title="Confirming your email" noHelp>
        <div className="flex justify-center py-6" role="status" aria-label="Confirming">
          <Spinner />
        </div>
      </AuthShell>
    );
  }

  if (state === 'VERIFIED' || state === 'ALREADY_VERIFIED') {
    return (
      <AuthShell title={state === 'VERIFIED' ? 'Email confirmed' : 'Already confirmed'}>
        <div className="space-y-4 text-center">
          <CheckCircle2 className="mx-auto h-12 w-12 text-ok-ink" aria-hidden="true" />
          <p className="text-ink">
            {state === 'VERIFIED'
              ? 'Thank you. Your email is confirmed.'
              : 'This email was confirmed before. There is nothing more to do.'}
          </p>
          <Button variant="primary" size="lg" className="w-full" onClick={() => navigate(next.to)}>
            {next.label}
          </Button>
        </div>
      </AuthShell>
    );
  }

  if (state === 'OFFLINE') {
    return (
      <AuthShell title="We could not check the link">
        <div className="space-y-4 text-center">
          <WifiOff className="mx-auto h-12 w-12 text-warn-ink" aria-hidden="true" />
          <p className="text-ink">Check your connection, then try the link again.</p>
          <Button variant="primary" size="lg" className="w-full" onClick={() => window.location.reload()}>
            Try again
          </Button>
        </div>
      </AuthShell>
    );
  }

  const expired = state === 'TOKEN_EXPIRED';
  return (
    <AuthShell title={expired ? 'This link has expired' : 'This link does not work'}>
      <div className="space-y-4">
        {expired ? (
          <Clock className="mx-auto h-12 w-12 text-warn-ink" aria-hidden="true" />
        ) : (
          <LinkIcon className="mx-auto h-12 w-12 text-warn-ink" aria-hidden="true" />
        )}
        <p className="text-center text-ink">
          {expired
            ? 'Confirmation links work for 24 hours. Get a new one below.'
            : 'It may have been copied only in part, or replaced by a newer link. Get a new one below.'}
        </p>
        <ResendVerification email={isAuthenticated ? user?.email : undefined} />
        {!isAuthenticated && (
          <p className="text-center text-sm text-ink-muted">
            You can also log in now; confirming your email can wait.
          </p>
        )}
      </div>
    </AuthShell>
  );
};

export default VerifyEmail;
