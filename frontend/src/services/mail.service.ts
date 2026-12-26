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
  | 'direct'
  | 'staff_link'
  | 'account_made'
  | 'campaign_service'
  | 'campaign_marketing'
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


export interface Mailbox {
  address: string;
  disabled: boolean;
  canLogin: boolean;
  canSend: boolean;
  appAccount: boolean;
  canResetPassword: boolean;
  canDisable: boolean;
}
export interface MailAlias {
  address: string;
  targets: string[];
  keepsCopy: boolean;
  protected: boolean;
}
export interface ClientSettings {
  incoming: { protocol: string; host: string; port: number; security: string };
  outgoing: { protocol: string; host: string; port: number; security: string };
  username: string;
}
export interface MailboxState {
  domain: string;
  mailboxes: Mailbox[];
  aliases: MailAlias[];
  queue: { queued: number; deferred: number } | null;
  clientSettings: ClientSettings;
}
export interface MailboxAuditRow {
  _id: string;
  verb: 'add-mailbox' | 'set-password' | 'disable' | 'enable' | 'add-alias' | 'remove-alias';
  target?: string;
  targets?: string[];
  result: 'ok' | 'refused' | 'failed';
  code?: string;
  createdAt: string;
  actor?: { firstName?: string; lastName?: string; role?: string };
}
export type MailboxAction = 'add-mailbox' | 'set-password' | 'disable' | 'enable' | 'add-alias' | 'remove-alias';
export interface MailboxResult {
  message: string;
  address: string;
  /** Only for add-mailbox and set-password, and only in this one response. */
  secret?: string;
  clientSettings?: ClientSettings;
}

const ACTION_PATH: Record<MailboxAction, string> = {
  'add-mailbox': '/mail/mailboxes',
  'set-password': '/mail/mailboxes/password',
  disable: '/mail/mailboxes/disable',
  enable: '/mail/mailboxes/enable',
  'add-alias': '/mail/aliases',
  'remove-alias': '/mail/aliases/remove',
};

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
  async mailboxes(): Promise<MailboxState> {
    const res = await axios.get('/mail/mailboxes', { quietErrors: true });
    return res.data.data;
  },
  async mailboxAudit(): Promise<MailboxAuditRow[]> {
    const res = await axios.get('/mail/mailboxes/audit');
    return res.data.data;
  },
  /** Errors are shown inline by the dialog, so no toast. */
  async mailboxAction(action: MailboxAction, body: { local: string; totp: string; targets?: string[] }): Promise<MailboxResult> {
    const res = await axios.post(ACTION_PATH[action], body, { quietErrors: true });
    return { message: res.data.message, ...res.data.data };
  },
};

export default mailService;
