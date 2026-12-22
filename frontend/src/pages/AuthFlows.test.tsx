import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import authReducer, { AuthState } from '@/store/slices/authSlice';
import ForgotPassword from './ForgotPassword';
import ResetPassword from './ResetPassword';
import VerifyEmail from './VerifyEmail';
import EmailVerificationBanner from '@/components/common/EmailVerificationBanner';
import * as flows from '@/services/authFlows';

vi.mock('@/services/authFlows', () => ({
  requestPasswordReset: vi.fn(),
  resetPassword: vi.fn(),
  verifyEmailToken: vi.fn(),
  resendVerification: vi.fn(),
}));
const mocked = vi.mocked(flows);

const auth = (over: Partial<AuthState> = {}): AuthState => ({
  user: null,
  token: null,
  refreshToken: null,
  isAuthenticated: false,
  isLoading: false,
  error: null,
  errorCode: null,
  verificationEmailSent: null,
  ...over,
});

const renderAt = (path: string, state: AuthState = auth()) => {
  const store = configureStore({ reducer: { auth: authReducer }, preloadedState: { auth: state } });
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password/:token" element={<ResetPassword />} />
          <Route path="/verify-email/:token" element={<VerifyEmail />} />
          <Route path="/dashboard" element={<EmailVerificationBanner />} />
          <Route path="/login" element={<p>login page</p>} />
        </Routes>
      </MemoryRouter>
    </Provider>
  );
  return store;
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Forgot password', () => {
  it('answers the same way whatever the server knows, and offers WhatsApp help', async () => {
    mocked.requestPasswordReset.mockResolvedValue({ ok: true });
    renderAt('/forgot-password');
    expect(screen.getByRole('link', { name: /whatsapp us/i })).toHaveAttribute('href', expect.stringMatching(/^https:\/\/wa\.me\/\d+\?text=DumuWaks%3A%20I%20cannot%20get%20into%20my%20account%20\(ref%20DW-LOGIN-AUTH\)$/));
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'someone@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /send me a reset link/i }));
    expect(await screen.findByText(/if an account exists for/i)).toBeInTheDocument();
    expect(mocked.requestPasswordReset).toHaveBeenCalledWith('someone@example.com');
  });

  it('explains a rate limit in plain words', async () => {
    mocked.requestPasswordReset.mockResolvedValue({ ok: false, reason: 'rate_limited' });
    renderAt('/forgot-password');
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'someone@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /send me a reset link/i }));
    expect(await screen.findByText(/several links in the last hour/i)).toBeInTheDocument();
  });

  it('uses the right input hints', () => {
    renderAt('/forgot-password');
    const input = screen.getByLabelText(/email/i);
    expect(input).toHaveAttribute('autocomplete', 'email');
    expect(input).toHaveAttribute('inputmode', 'email');
  });
});

describe('Reset password', () => {
  const fill = (pw: string, again = pw) => {
    fireEvent.change(screen.getByLabelText(/^new password$/i), { target: { value: pw } });
    fireEvent.change(screen.getByLabelText(/type it again/i), { target: { value: again } });
    fireEvent.click(screen.getByRole('button', { name: /save new password/i }));
  };

  it('applies the Register rules before calling the server', async () => {
    renderAt('/reset-password/tok');
    fill('weak');
    expect(await screen.findByText(/at least 8 characters/i)).toBeInTheDocument();
    expect(mocked.resetPassword).not.toHaveBeenCalled();
  });

  it('can show the password', () => {
    renderAt('/reset-password/tok');
    const input = screen.getByLabelText(/^new password$/i);
    expect(input).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getAllByRole('button', { name: /show password/i })[0]);
    expect(input).toHaveAttribute('type', 'text');
  });

  it('sends the person to log in on success', async () => {
    mocked.resetPassword.mockResolvedValue({ ok: true });
    renderAt('/reset-password/tok');
    fill('GoodPass1!');
    expect(await screen.findByText('login page')).toBeInTheDocument();
    expect(mocked.resetPassword).toHaveBeenCalledWith('tok', 'GoodPass1!');
  });

  it('an expired link says so and offers a new one', async () => {
    mocked.resetPassword.mockResolvedValue({ ok: false, reason: 'TOKEN_EXPIRED' });
    renderAt('/reset-password/tok');
    fill('GoodPass1!');
    expect(await screen.findByText(/this link has expired/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /send me a new link/i }));
    expect(await screen.findByRole('button', { name: /send me a reset link/i })).toBeInTheDocument();
  });
});

describe('Verify email', () => {
  it.each([
    ['VERIFIED', /email confirmed/i, /log in/i],
    ['ALREADY_VERIFIED', /already confirmed/i, /log in/i],
    ['TOKEN_EXPIRED', /this link has expired/i, /send a new link/i],
    ['TOKEN_INVALID', /this link does not work/i, /send a new link/i],
  ] as const)('%s shows the state and its next action', async (code, heading, action) => {
    mocked.verifyEmailToken.mockResolvedValue({ code });
    renderAt('/verify-email/tok');
    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: action })).toBeInTheDocument();
  });

  it('marks the logged-in user verified', async () => {
    mocked.verifyEmailToken.mockResolvedValue({ code: 'VERIFIED' });
    const store = renderAt('/verify-email/tok', auth({ isAuthenticated: true, user: { email: 'a@example.com', isEmailVerified: false } as AuthState['user'] }));
    await screen.findByRole('heading', { name: /email confirmed/i });
    expect(store.getState().auth.user?.isEmailVerified).toBe(true);
    expect(screen.getByRole('button', { name: /go to my dashboard/i })).toBeInTheDocument();
  });
});

describe('Dashboard verification banner', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resend works, then waits 60 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mocked.resendVerification.mockResolvedValue({ ok: true, sent: true });
    renderAt('/dashboard', auth({ isAuthenticated: true, user: { email: 'a@example.com', isEmailVerified: false } as AuthState['user'] }));
    fireEvent.click(screen.getByRole('button', { name: /send a new link/i }));
    expect(await screen.findByText(/sent to a@example.com/i)).toBeInTheDocument();
    const btn = screen.getByRole('button', { name: /send again in 60s/i });
    expect(btn).toBeDisabled();
    for (let i = 0; i < 61; i++) {
      await act(async () => { vi.advanceTimersByTime(1000); });
    }
    await waitFor(() => expect(screen.getByRole('button', { name: /send a new link/i })).toBeEnabled());
  });

  it('says when the email did not go out', async () => {
    mocked.resendVerification.mockResolvedValue({ ok: true, sent: false });
    renderAt('/dashboard', auth({ isAuthenticated: true, user: { email: 'a@example.com', isEmailVerified: false } as AuthState['user'] }));
    fireEvent.click(screen.getByRole('button', { name: /send a new link/i }));
    expect(await screen.findByText(/did not go out/i)).toBeInTheDocument();
  });
});
