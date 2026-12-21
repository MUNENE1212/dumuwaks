import axios from '@/lib/axios';

export type MailKind =
  | 'verification'
  | 'password_reset'
  | 'password_changed'
  | 'welcome'
  | 'booking_confirmation'
  | 'new_job'
  | 'payment_receipt'
  | 'desk_reply'
  | 'test'
  | 'other';

export type MailState = 'unknown' | 'ok' | 'auth_failed' | 'unreachable' | 'unconfigured' | 'error';

export interface MailLogEntry {
  _id: string;
  kind: MailKind;
  to: string;
  subject?: string;
  status: 'sent' | 'failed';
  failure?: MailState;
  errorCode?: string;
  createdAt: string;
  user?: { _id: string; firstName?: string; lastName?: string; role?: string; status?: string; isEmailVerified?: boolean };
  by?: { _id: string; firstName?: string; lastName?: string; role?: string };
}

export interface MailLogPage {
  data: MailLogEntry[];
  total: number;
  page: number;
  pages: number;
}

export type DnsVerdict = 'ok' | 'missing' | 'wrong' | 'error';
export interface MailHealth {
  state: MailState;
  lastSuccessAt: string | null;
  lastFailure: { state: MailState; code: string; responseCode?: number; at: string; during: 'verify' | 'send' } | null;
  transport: { host: string; port: number; from: string | null; fromName: string } | null;
  last24h: { sent: number; failed: number; failures: Record<string, number> };
  dns:
    | {
        domain: string;
        spf: { verdict: DnsVerdict; record?: string; reason?: string };
        dkim: { verdict: DnsVerdict; selector: string; reason?: string };
        dmarc: { verdict: DnsVerdict; record?: string; policy?: string; reason?: string };
        mx: { verdict: DnsVerdict; hosts?: string[]; reason?: string };
      }
    | { error: string };
}

export interface MailActionError {
  code?: string;
  message: string;
}

/** Turn an API error into the message the server gave, or a plain fallback. */
export function mailError(err: unknown, fallback: string): MailActionError {
  const data = (err as { response?: { data?: { code?: string; message?: string } } })?.response?.data;
  return { code: data?.code, message: data?.message || fallback };
}

const mailService = {
  async log(params: { q?: string; status?: string; kind?: string; user?: string; page?: number }): Promise<MailLogPage> {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
    const res = await axios.get('/mail/log', { params: clean });
    return res.data;
  },
  async resend(userId: string, kind: 'verification' | 'password_reset'): Promise<string> {
    const res = await axios.post('/mail/resend', { userId, kind });
    return res.data.message;
  },
  async health(): Promise<MailHealth> {
    const res = await axios.get('/mail/health');
    return res.data.data;
  },
  async recheck(): Promise<void> {
    await axios.post('/mail/check');
  },
  async test(): Promise<string> {
    const res = await axios.post('/mail/test');
    return res.data.message;
  },
};

export default mailService;
