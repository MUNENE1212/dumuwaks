import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import axios from '@/lib/axios';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { homeFor, logout, updateUser } from '@/store/slices/authSlice';
import { Alert, Button, Input, Spinner } from '@/components/ui';
import AuthShell from '@/components/auth/AuthShell';

/**
 * Two-factor setup. Admins land here until 2FA is on: the backend refuses
 * every other admin request with TWO_FACTOR_REQUIRED.
 */
const SetupTwoFactor: React.FC = () => {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const user = useAppSelector((s) => s.auth.user);
  const [qr, setQr] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    axios
      .post('/auth/setup-2fa')
      .then((r) => {
        setQr(r.data.qrCode);
        setSecret(r.data.secret);
      })
      .catch((e) => {
        if (/already enabled/i.test(e?.response?.data?.message || '')) {
          dispatch(updateUser({ twoFactorEnabled: true }));
          navigate(homeFor({ ...user, twoFactorEnabled: true }), { replace: true });
        } else {
          setError('We could not start the setup. Refresh the page to try again.');
        }
      });
  }, [dispatch, navigate, user]);

  const enable = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await axios.post('/auth/enable-2fa', { code: code.trim() });
      dispatch(updateUser({ twoFactorEnabled: true }));
      navigate(homeFor({ ...user, twoFactorEnabled: true }), { replace: true });
    } catch (err) {
      const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setError(message || 'That code did not work. Try the newest one.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Turn on two-factor sign-in"
      description={user?.role === 'admin' ? 'Admin accounts need it before anything else opens.' : 'A code from your phone, every time you log in.'}
    >
      <div className="space-y-4">
        {error && <Alert variant="error" message={error} />}
        <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-muted">
          <li>Install an authenticator app (Google Authenticator, Microsoft Authenticator, Aegis…).</li>
          <li>Scan this code with it, or type the key by hand.</li>
          <li>Enter the 6-digit code the app shows.</li>
        </ol>
        {!qr && !error && (
          <div className="flex justify-center py-6"><Spinner /></div>
        )}
        {qr && (
          <div className="flex flex-col items-center gap-2">
            <img src={qr} alt="QR code for your authenticator app" className="h-48 w-48 bg-white p-2" />
            {secret && (
              <p className="text-center text-sm text-ink-muted">
                Key: <code className="break-all font-mono text-ink">{secret}</code>
              </p>
            )}
          </div>
        )}
        <form onSubmit={enable} className="space-y-3">
          <Input
            label="6-digit code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          />
          <Button type="submit" variant="primary" size="lg" className="w-full" isLoading={busy} disabled={code.length !== 6 || !qr}>
            <ShieldCheck className="mr-2 h-5 w-5" aria-hidden="true" />
            Turn on and continue
          </Button>
        </form>
        <button type="button" className="block w-full text-center text-sm text-ink-muted hover:text-ink" onClick={() => dispatch(logout())}>
          Log out
        </button>
      </div>
    </AuthShell>
  );
};

export default SetupTwoFactor;
