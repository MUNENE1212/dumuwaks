import React, { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useSearchParams } from 'react-router-dom';
import { MailCheck } from 'lucide-react';
import { Button, Input, Alert } from '@/components/ui';
import AuthShell from '@/components/auth/AuthShell';
import { requestPasswordReset, FlowFailure } from '@/services/authFlows';

const schema = z.object({ email: z.string().trim().email('Enter the email you signed up with') });
type FormData = z.infer<typeof schema>;

const FAILURE_TEXT: Record<FlowFailure, string> = {
  rate_limited: 'You have asked for several links in the last hour. Check your inbox and spam folder, or try again later.',
  network: 'We could not reach DumuWaks. Check your connection and try again.',
  server: 'Something went wrong on our side. Try again in a minute, or WhatsApp us.',
};

/**
 * Asks for an email and always answers the same way, so the page never says
 * whether an account exists.
 */
const ForgotPassword: React.FC = () => {
  const [params] = useSearchParams();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [failure, setFailure] = useState<FlowFailure | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({ resolver: zodResolver(schema), defaultValues: { email: params.get('email') || '' } });

  const onSubmit = async ({ email }: FormData) => {
    setFailure(null);
    const result = await requestPasswordReset(email);
    if (result.ok) setSentTo(email);
    else setFailure(result.reason);
  };

  if (sentTo) {
    return (
      <AuthShell title="Check your email">
        <div className="space-y-4 text-center" role="status">
          <MailCheck className="mx-auto h-12 w-12 text-lumen-ink" aria-hidden="true" />
          <p className="text-ink">
            If an account exists for <span className="font-medium break-all">{sentTo}</span>, we have sent a link to reset
            the password.
          </p>
          <p className="text-sm text-ink-muted">
            The link works for 1 hour. It can take a minute to arrive; check your spam folder too.
          </p>
          <Button variant="secondary" className="w-full" onClick={() => setSentTo(null)}>
            Use a different email
          </Button>
          <Link to="/login" className="block text-sm font-medium text-lumen-ink hover:underline">
            Back to log in
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Forgot your password?" description="Enter your email and we will send you a link to choose a new one.">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {failure && <Alert variant={failure === 'rate_limited' ? 'warning' : 'error'} message={FAILURE_TEXT[failure]} />}
        <Input
          label="Email"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="you@example.com"
          error={errors.email?.message}
          {...register('email')}
        />
        <Button type="submit" variant="primary" size="lg" className="w-full" isLoading={isSubmitting}>
          Send me a reset link
        </Button>
        <p className="text-center text-sm text-ink-muted">
          Remembered it?{' '}
          <Link to="/login" className="font-medium text-lumen-ink hover:underline">
            Log in
          </Link>
        </p>
      </form>
    </AuthShell>
  );
};

export default ForgotPassword;
