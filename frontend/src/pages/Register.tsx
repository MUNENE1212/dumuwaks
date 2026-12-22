import React from 'react';
import { takeReturn } from '@/lib/returnTo';
import { PAY } from '@/config/payments';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { register as registerUser, clearError } from '@/store/slices/authSlice';
import { Button, Input, Alert, PasswordInput } from '@/components/ui';
import { Wrench, Home } from 'lucide-react';
import PasswordChecklist from '@/components/auth/PasswordChecklist';
import AuthHelp from '@/components/auth/AuthHelp';
import ToolsBackdrop from '@/components/art/ToolsBackdrop';
import { passwordSchema } from '@/lib/passwordRules';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { whatsappIntentLink, WA_PAGES } from '@/config/brand';

const registerSchema = z.object({
  firstName: z.string().min(2, 'First name must be at least 2 characters'),
  lastName: z.string().min(2, 'Last name must be at least 2 characters'),
  email: z.string().email('Invalid email address'),
  // People type "0712 345 678" or "0712-345-678"; accept that and send digits.
  phoneNumber: z
    .string()
    .transform((v) => v.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(/^\+?\d{7,15}$/, 'Please enter a valid phone number')),
  password: passwordSchema,
  confirmPassword: z.string(),
  role: z.enum(['customer', 'technician']),
  marketingOptIn: z.boolean(),
}).refine((data) => data.password === data.confirmPassword, {
  message: "Passwords don't match",
  path: ['confirmPassword'],
});

type RegisterFormData = z.infer<typeof registerSchema>;

const Register: React.FC = () => {
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const { isLoading, error, errorCode } = useAppSelector((state) => state.auth);
  const [searchParams] = useSearchParams();

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<z.input<typeof registerSchema>, unknown, RegisterFormData>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      // Links from the home page and the WhatsApp JOIN reply use ?role=technician
      role: searchParams.get('role') === 'technician' ? 'technician' : 'customer',
      // Consent must be a choice: never pre-ticked.
      marketingOptIn: false,
    },
  });

  const role = watch('role');
  const password = watch('password') || '';

  const onSubmit = async (data: RegisterFormData) => {
    const { confirmPassword, ...userData } = data;
    const result = await dispatch(registerUser({ ...userData, src: searchParams.get('src') || undefined }));
    if (registerUser.fulfilled.match(result)) {
      navigate(userData.role === 'technician' ? '/join' : takeReturn() || '/dashboard');
    }
  };

  return (
    <div className="relative flex items-start justify-center overflow-hidden px-4 py-6 sm:py-14">
      <ToolsBackdrop />
      <Card className="relative w-full max-w-md">
        <CardHeader className="space-y-1">
          <CardTitle className="text-center text-2xl sm:text-3xl font-bold">Create your DumuWaks account</CardTitle>
          <CardDescription className="text-center">
            {role === 'technician'
              ? 'Get booked for jobs near you and paid through M-Pesa when the work is done.'
              : `Book a fundi near you. ${PAY.short}`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {error && (
              <Alert
                variant="error"
                message={error}
                onClose={() => dispatch(clearError())}
              />
            )}
            {errorCode === 'ALREADY_REGISTERED' && (
              // The person usually already has an account they could not get
              // into. Give them the way in instead of a dead end.
              <p className="text-sm" data-testid="already-registered-help">
                <Link
                  to="/login"
                  onClick={() => dispatch(clearError())}
                  className="text-primary-600 hover:text-primary-700 font-medium"
                >
                  Log in to your account
                </Link>
                {' · '}
                <a
                  href={whatsappIntentLink('LOGIN', WA_PAGES.register, 'I already have an account')}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary-600 hover:text-primary-700"
                >
                  Need help? WhatsApp us
                </a>
              </p>
            )}

            <fieldset>
              <legend className="mb-2 block text-sm font-medium text-ink">I want to…</legend>
              <div className="grid grid-cols-2 gap-3">
                {([
                  { value: 'customer', title: 'Hire a fundi', hint: 'Get a job done', Icon: Home },
                  { value: 'technician', title: 'Find work', hint: 'I am a technician', Icon: Wrench },
                ] as const).map(({ value, title, hint, Icon }) => (
                  <label
                    key={value}
                    className={`flex cursor-pointer flex-col gap-1 rounded-sm border-2 p-3 transition-colors focus-within:ring-2 focus-within:ring-lumen ${
                      role === value ? 'border-lumen bg-surface-300' : 'border-line-strong hover:border-ink-muted'
                    }`}
                  >
                    <input type="radio" value={value} {...register('role')} className="sr-only" />
                    <Icon className={`h-5 w-5 ${role === value ? 'text-lumen-ink' : 'text-ink-muted'}`} aria-hidden="true" />
                    <span className="text-sm font-semibold text-ink">{title}</span>
                    <span className="text-xs text-ink-muted">{hint}</span>
                  </label>
                ))}
              </div>
              {errors.role && <p className="mt-1 text-sm text-fault-ink">{errors.role.message}</p>}
            </fieldset>

            <div className="grid grid-cols-2 gap-4">
              <Input
                label="First name"
                autoComplete="given-name"
                placeholder="Wanjiru"
                error={errors.firstName?.message}
                {...register('firstName')}
              />

              <Input
                label="Last name"
                autoComplete="family-name"
                placeholder="Kamau"
                error={errors.lastName?.message}
                {...register('lastName')}
              />
            </div>

            <Input
              label="Email"
              type="email"
              autoComplete="email"
              inputMode="email"
              placeholder="you@example.com"
              error={errors.email?.message}
              {...register('email')}
            />

            <Input
              label="Phone number"
              type="tel"
              autoComplete="tel"
              inputMode="tel"
              placeholder="0712 345 678"
              error={errors.phoneNumber?.message}
              helperText={role === 'technician' ? 'Your M-Pesa number. Customers never see it.' : 'We send booking updates to this number.'}
              {...register('phoneNumber')}
            />

            <div>
              <PasswordInput
                label="Password"
                autoComplete="new-password"
                error={errors.password?.message}
                {...register('password')}
              />
              <PasswordChecklist value={password} />
            </div>

            <PasswordInput
              label="Type the password again"
              autoComplete="new-password"
              error={errors.confirmPassword?.message}
              {...register('confirmPassword')}
            />

            <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm text-ink">
              <input
                type="checkbox"
                {...register('marketingOptIn')}
                className="mt-0.5 h-5 w-5 shrink-0 accent-lumen focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lumen"
              />
              <span>
                Email me news and offers from DumuWaks. <span className="text-ink-muted">You can stop them at any time.</span>
              </span>
            </label>

            <div className="text-sm text-ink-muted">
              By signing up, you agree to our{' '}
              <Link to="/terms" className="text-lumen-ink underline underline-offset-2">
                Terms of Service
              </Link>{' '}
              and{' '}
              <Link to="/privacy" className="text-lumen-ink underline underline-offset-2">
                Privacy Policy
              </Link>
            </div>

            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full"
              isLoading={isLoading}
            >
              {role === 'technician' ? 'Create my technician account' : 'Create my account'}
            </Button>

            <div className="text-center text-sm text-ink-muted">
              Already have an account?{' '}
              <Link
                to="/login"
                className="font-medium text-primary-600 hover:text-primary-700"
              >
                Log in
              </Link>
            </div>
          </form>
          {errorCode !== 'ALREADY_REGISTERED' && <AuthHelp />}
        </CardContent>
      </Card>
    </div>
  );
};

export default Register;
