import React, { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { LinkIcon } from 'lucide-react';
import { Button, PasswordInput, Alert } from '@/components/ui';
import AuthShell from '@/components/auth/AuthShell';
import PasswordChecklist from '@/components/auth/PasswordChecklist';
import { passwordSchema } from '@/lib/passwordRules';
import { resetPassword } from '@/services/authFlows';

const schema = z
  .object({ password: passwordSchema, confirmPassword: z.string() })
  .refine((d) => d.password === d.confirmPassword, { message: 'The two passwords are different', path: ['confirmPassword'] });
type FormData = z.infer<typeof schema>;

/** Choose a new password from the link in the reset email. */
const ResetPassword: React.FC = () => {
  const { token = '' } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const [deadLink, setDeadLink] = useState<'TOKEN_EXPIRED' | 'TOKEN_INVALID' | null>(token ? null : 'TOKEN_INVALID');
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({ resolver: zodResolver(schema) });

  const onSubmit = async ({ password }: FormData) => {
    setError(null);
    const result = await resetPassword(token, password);
    if (result.ok) {
      toast.success('Password changed. Log in with your new password.');
      navigate('/login?reset=1', { replace: true });
      return;
    }
    if (result.reason === 'TOKEN_EXPIRED' || result.reason === 'TOKEN_INVALID') setDeadLink(result.reason);
    else if (result.reason === 'WEAK_PASSWORD') setError(result.message || 'That password does not meet the rules below.');
    else if (result.reason === 'rate_limited') setError('Too many tries with this link. Wait 15 minutes, or ask for a new link.');
    else if (result.reason === 'network') setError('We could not reach DumuWaks. Check your connection and try again.');
    else setError('Something went wrong on our side. Try again in a minute, or WhatsApp us.');
  };

  if (deadLink) {
    return (
      <AuthShell title={deadLink === 'TOKEN_EXPIRED' ? 'This link has expired' : 'This link does not work'}>
        <div className="space-y-4 text-center">
          <LinkIcon className="mx-auto h-12 w-12 text-warn-ink" aria-hidden="true" />
          <p className="text-ink">
            {deadLink === 'TOKEN_EXPIRED'
              ? 'Reset links work for 1 hour. Ask for a new one and use it soon after it arrives.'
              : 'It may have been used already, or copied only in part. Ask for a new one.'}
          </p>
          <Button variant="primary" size="lg" className="w-full" onClick={() => navigate('/forgot-password')}>
            Send me a new link
          </Button>
          <Link to="/login" className="block text-sm font-medium text-lumen-ink hover:underline">
            Back to log in
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Choose a new password" description="After this, every device that was logged in is logged out.">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {error && <Alert variant="error" message={error} />}
        <div>
          <PasswordInput
            label="New password"
            autoComplete="new-password"
            error={errors.password?.message}
            {...register('password')}
          />
          <PasswordChecklist value={watch('password') || ''} />
        </div>
        <PasswordInput
          label="Type it again"
          autoComplete="new-password"
          error={errors.confirmPassword?.message}
          {...register('confirmPassword')}
        />
        <Button type="submit" variant="primary" size="lg" className="w-full" isLoading={isSubmitting}>
          Save new password
        </Button>
      </form>
    </AuthShell>
  );
};

export default ResetPassword;
