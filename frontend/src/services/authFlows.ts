import axios from '@/lib/axios';

/**
 * Calls for the password-reset and email-verification pages. Each returns a
 * small result the page can switch on, instead of throwing.
 */

export type FlowFailure = 'rate_limited' | 'network' | 'server';

/** The parts of an axios error these flows read. */
type ApiError = {
  response?: { status?: number; data?: { code?: string; errors?: { message?: string }[] } };
};
const asApiError = (error: unknown): ApiError => (error && typeof error === 'object' ? (error as ApiError) : {});

const failure = (raw: unknown): FlowFailure => {
  const error = asApiError(raw);
  const status = error.response?.status;
  if (status === 429) return 'rate_limited';
  if (!error?.response) return 'network';
  return 'server';
};

export async function requestPasswordReset(email: string): Promise<{ ok: true } | { ok: false; reason: FlowFailure }> {
  try {
    await axios.post('/auth/forgot-password', { email });
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: failure(error) };
  }
}

export type ResetResult =
  | { ok: true }
  | { ok: false; reason: 'TOKEN_EXPIRED' | 'TOKEN_INVALID' | 'WEAK_PASSWORD' | FlowFailure; message?: string };

export async function resetPassword(token: string, password: string): Promise<ResetResult> {
  try {
    await axios.post(`/auth/reset-password/${encodeURIComponent(token)}`, { password });
    return { ok: true };
  } catch (raw) {
    const error = asApiError(raw);
    const data = error.response?.data;
    if (data?.code === 'TOKEN_EXPIRED' || data?.code === 'TOKEN_INVALID') return { ok: false, reason: data.code };
    if (error.response?.status === 400) return { ok: false, reason: 'WEAK_PASSWORD', message: data?.errors?.[0]?.message };
    return { ok: false, reason: failure(raw) };
  }
}

export type VerifyCode = 'VERIFIED' | 'ALREADY_VERIFIED' | 'TOKEN_EXPIRED' | 'TOKEN_INVALID';

export async function verifyEmailToken(token: string): Promise<{ code: VerifyCode } | { code: null; reason: FlowFailure }> {
  try {
    const res = await axios.get(`/auth/verify-email/${encodeURIComponent(token)}`);
    return { code: (res.data?.code as VerifyCode) || 'VERIFIED' };
  } catch (raw) {
    const code = asApiError(raw).response?.data?.code;
    if (code === 'TOKEN_EXPIRED' || code === 'TOKEN_INVALID') return { code };
    return { code: null, reason: failure(raw) };
  }
}

/** `sent` is known only when the person is logged in and asks for their own address. */
export async function resendVerification(email: string): Promise<{ ok: true; sent?: boolean } | { ok: false; reason: FlowFailure }> {
  try {
    const res = await axios.post('/auth/resend-verification-email', { email });
    return { ok: true, sent: typeof res.data?.sent === 'boolean' ? res.data.sent : undefined };
  } catch (error) {
    return { ok: false, reason: failure(error) };
  }
}
