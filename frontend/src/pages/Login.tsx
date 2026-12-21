import React from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { login, clearError, verifyTwoFactor, cancelTwoFactor, homeFor } from '@/store/slices/authSlice';
import { takeReturn } from '@/lib/returnTo';

/** Customers go back where they were (a booking link); everyone else to their own home. */
const afterSignIn = (user: Parameters<typeof homeFor>[0]) => {
  const back = takeReturn();
  return back && ['customer', 'corporate'].includes(user?.role ?? '') ? back : homeFor(user);
};
import { Button, Input, Alert, PasswordInput } from '@/components/ui';
import AuthHelp from '@/components/auth/AuthHelp';
import ToolsBackdrop from '@/components/art/ToolsBackdrop';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';

const loginSchema = z.object({
  email: z.string().email('Invalid email address'),
  // Only "required" here: the rules belong to choosing a password, not to typing one.
  password: z.string().min(1, 'Enter your password'),
});

type LoginFormData = z.infer<typeof loginSchema>;

const Login: React.FC = () => {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const justReset = params.get('reset') === '1';
  const dispatch = useAppDispatch();
  const { isLoading, error, twoFactorTempToken } = useAppSelector((state) => state.auth);
  const [code, setCode] = React.useState('');

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema),
  });

  const onSubmit = async (data: LoginFormData) => {
    const result = await dispatch(login(data));
    if (login.fulfilled.match(result) && !result.payload.requires2FA) {
      navigate(afterSignIn(result.payload.user), { replace: true });
    }
  };

  const onCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!twoFactorTempToken) return;
    const result = await dispatch(verifyTwoFactor({ tempToken: twoFactorTempToken, code }));
    if (verifyTwoFactor.fulfilled.match(result)) navigate(afterSignIn(result.payload.user), { replace: true });
  };

  if (twoFactorTempToken) {
    return (
      <div className="flex items-start justify-center py-6 sm:py-14 bg-surface-100 px-3 sm:px-4">
        <Card className="w-full max-w-md">
          <CardHeader className="space-y-1 px-4 sm:px-6">
            <CardTitle className="text-center text-2xl sm:text-3xl font-bold">Enter your code</CardTitle>
            <CardDescription className="text-center text-sm sm:text-base">
              Open your authenticator app and type the 6-digit code for DumuWaks.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onCode} className="space-y-4">
              {error && <Alert variant="error" message={error} onClose={() => dispatch(clearError())} />}
              <Input
                label="6-digit code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                autoFocus
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              />
              <Button type="submit" variant="primary" size="lg" className="w-full" isLoading={isLoading} disabled={code.length !== 6}>
                Log in
              </Button>
              <button type="button" className="block w-full text-center text-sm text-ink-muted hover:text-ink" onClick={() => { setCode(''); dispatch(cancelTwoFactor()); }}>
                Back
              </button>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="relative flex items-start justify-center overflow-hidden py-6 sm:py-14 bg-surface-100 px-3 sm:px-4">
      <ToolsBackdrop />
      <Card className="relative w-full max-w-md">
        <CardHeader className="space-y-1 px-4 sm:px-6">
          <CardTitle className="text-center text-2xl sm:text-3xl font-bold">Log in</CardTitle>
          <CardDescription className="text-center text-sm sm:text-base">
            Use the email and password you signed up with.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {justReset && !error && (
              <Alert variant="success" message="Your password has been changed. Log in with your new password." />
            )}
            {error && (
              <Alert
                variant="error"
                message={error}
                onClose={() => dispatch(clearError())}
              />
            )}

            <Input
              label="Email"
              type="email"
              autoComplete="email"
              inputMode="email"
              placeholder="you@example.com"
              error={errors.email?.message}
              {...register('email')}
            />

            <PasswordInput
              label="Password"
              autoComplete="current-password"
              error={errors.password?.message}
              {...register('password')}
            />

            {/* "Remember me" was a checkbox wired to nothing: sessions already persist. */}
            <div className="flex justify-end">
              <Link
                to="/forgot-password"
                className="text-sm text-primary-600 hover:text-primary-700"
              >
                Forgot password?
              </Link>
            </div>

            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full"
              isLoading={isLoading}
            >
              Log in
            </Button>

            <div className="text-center text-sm text-ink-muted">
              Don't have an account?{' '}
              <Link
                to="/register"
                className="font-medium text-primary-600 hover:text-primary-700"
              >
                Sign up
              </Link>
            </div>
          </form>
          <AuthHelp />
        </CardContent>
      </Card>
    </div>
  );
};

export default Login;
