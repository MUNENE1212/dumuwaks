import React, { useCallback, useEffect, useState } from 'react';
import { clsx } from 'clsx';
import toast from 'react-hot-toast';
import { AlertCircle, CheckCircle2, Mail, RefreshCw, Search, Send, XCircle } from 'lucide-react';
import { useAppSelector } from '@/store/hooks';
import Mailboxes from '@/components/mail/Mailboxes';
import Inbox from '@/components/mail/Inbox';
import mailService, { DnsVerdict, MailHealth, MailKind, MailLogEntry, MailLogPage, MailState } from '@/services/mail.service';

/**
 * Mail for staff. Customer care: the sent-mail log and resending a
 * verification or reset link. Admin also: the health panel.
 * Admin also: mailboxes and aliases (components/mail/Mailboxes).
 */

const KIND_LABEL: Record<MailKind, string> = {
  verification: 'Verify email',
  password_reset: 'Password reset',
  password_changed: 'Password changed',
  welcome: 'Welcome',
  booking_confirmation: 'Booking confirmed',
  new_job: 'New job',
  payment_receipt: 'Payment receipt',
  desk_reply: 'Desk reply',
  direct: 'From staff',
  staff_link: 'Staff account link',
  account_made: 'Account made by staff',
  campaign_service: 'Outreach',
  campaign_marketing: 'News',
  test: 'Test',
  other: 'Other',
};

const STATE_TEXT: Record<MailState, string> = {
  ok: 'Sending works',
  auth_failed: 'The mail server refused our login',
  unreachable: 'Cannot reach the mail server',
  unconfigured: 'Mail is not configured',
  error: 'Mail failed for another reason',
  unknown: 'Not checked yet',
};

const when = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString('en-KE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

const name = (u?: { firstName?: string; lastName?: string }) => [u?.firstName, u?.lastName].filter(Boolean).join(' ');

type Tab = 'inbox' | 'sent' | 'health' | 'mailboxes';

const MailCenter: React.FC = () => {
  const role = useAppSelector((s) => s.auth.user?.role);
  const isAdmin = role === 'admin';
  const [tab, setTab] = useState<Tab>('inbox');
  const tabs: { key: Tab; label: string }[] = [{ key: 'inbox', label: 'Inbox' }, { key: 'sent', label: 'Sent by the platform' }, ...(isAdmin ? [{ key: 'health' as Tab, label: 'Health' }, { key: 'mailboxes' as Tab, label: 'Mailboxes' }] : [])];

  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-6">
        <p className="eyebrow">Staff</p>
        <h1 className="mt-2 flex items-center gap-2 font-display text-2xl font-bold text-ink sm:text-3xl">
          <Mail className="h-6 w-6 text-lumen-ink" aria-hidden="true" /> Mail
        </h1>
        <p className="mt-1 text-body-sm text-ink-muted">
          Read and answer support@ and your own mailbox here. Also every email the platform sends, and whether it went.
        </p>
      </header>

      <div role="tablist" aria-label="Mail sections" className="mb-5 flex gap-1 border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.key}
            role="tab"
            type="button"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={clsx(
              '-mb-px border-b-2 px-4 py-2.5 text-body-sm font-medium',
              tab === t.key ? 'border-lumen text-ink' : 'border-transparent text-ink-muted hover:text-ink'
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'inbox' && <Inbox />}
      {tab === 'sent' && <SentMail isAdmin={isAdmin} />}
      {tab === 'health' && isAdmin && <Health />}
      {tab === 'mailboxes' && isAdmin && <Mailboxes />}
    </div>
  );
};

/* ------------------------------------------------------------------ */

const SentMail: React.FC<{ isAdmin: boolean }> = ({ isAdmin }) => {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<MailLogPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setResult(await mailService.log({ q: query, status, kind, page }));
    } catch {
      setResult(null); // the interceptor has already said why
    } finally {
      setLoading(false);
    }
  }, [query, status, kind, page]);

  useEffect(() => {
    load();
  }, [load]);

  const resend = async (row: MailLogEntry, what: 'verification' | 'password_reset') => {
    if (!row.user) return;
    const key = `${row._id}:${what}`;
    setBusy(key);
    try {
      const message = await mailService.resend(row.user._id, what);
      setDone((d) => ({ ...d, [row._id]: message }));
      toast.success(message);
      load();
    } catch {
      /* toast shown by the interceptor */
    } finally {
      setBusy(null);
    }
  };

  const canResendTo = (row: MailLogEntry) => row.user && (isAdmin || !['admin', 'support'].includes(row.user.role || ''));

  return (
    <section aria-label="Sent mail">
      <form
        className="mb-4 grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setQuery(q.trim());
        }}
      >
        <label className="relative">
          <span className="sr-only">Search by email address</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
          <input
            type="search"
            inputMode="email"
            autoComplete="off"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Email address, or its start"
            className="h-10 w-full rounded-sm border border-line-strong bg-surface-300 pl-9 pr-3 text-body-sm text-ink placeholder:text-ink-faint"
          />
        </label>
        <select
          aria-label="Status"
          value={status}
          onChange={(e) => { setPage(1); setStatus(e.target.value); }}
          className="h-10 rounded-sm border border-line-strong bg-surface-300 px-3 text-body-sm text-ink"
        >
          <option value="">Sent and failed</option>
          <option value="sent">Sent</option>
          <option value="failed">Failed</option>
        </select>
        <select
          aria-label="Kind"
          value={kind}
          onChange={(e) => { setPage(1); setKind(e.target.value); }}
          className="h-10 rounded-sm border border-line-strong bg-surface-300 px-3 text-body-sm text-ink"
        >
          <option value="">Every kind</option>
          {Object.entries(KIND_LABEL).map(([k, label]) => (
            <option key={k} value={k}>{label}</option>
          ))}
        </select>
        <button type="submit" className="btn btn-primary h-10">Search</button>
      </form>

      {loading && <p className="py-10 text-center text-body-sm text-ink-muted">Loading…</p>}

      {!loading && result && result.data.length === 0 && (
        <div className="rounded-sm border border-line bg-surface-200 p-10 text-center">
          <p className="font-medium text-ink">{query || status || kind ? 'Nothing matches' : 'No mail sent yet'}</p>
          <p className="mt-1 text-body-sm text-ink-muted">
            {query ? 'Check the spelling, or search the first part of the address.' : 'Emails appear here the moment the platform sends them.'}
          </p>
        </div>
      )}

      {!loading && result && result.data.length > 0 && (
        <>
          <ul className="divide-y divide-line rounded-sm border border-line bg-surface-200">
            {result.data.map((row) => (
              <li key={row._id} className="grid gap-2 p-4 sm:grid-cols-[1fr_auto] sm:items-center">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {row.status === 'sent' ? (
                      <span className="inline-flex items-center gap-1 text-caption font-medium text-ok-ink">
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Sent
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-caption font-medium text-fault-ink" title={row.errorCode}>
                        <XCircle className="h-4 w-4" aria-hidden="true" /> Failed: {STATE_TEXT[row.failure || 'error']}
                      </span>
                    )}
                    <span className="rounded-sm bg-surface-300 px-1.5 py-0.5 text-caption text-ink-muted">{KIND_LABEL[row.kind]}</span>
                    <span className="font-mono text-caption text-ink-muted">{when(row.createdAt)}</span>
                  </div>
                  <p className="mt-1 truncate text-body-sm text-ink">
                    {row.to}
                    {row.user && (
                      <span className="text-ink-muted">
                        {' '}· {name(row.user) || 'User'} ({row.user.role}{row.user.isEmailVerified === false ? ', not verified' : ''})
                      </span>
                    )}
                  </p>
                  {row.by && <p className="text-caption text-ink-muted">Sent by {name(row.by)} ({row.by.role})</p>}
                  {done[row._id] && <p className="mt-1 text-caption text-ok-ink" role="status">{done[row._id]}</p>}
                </div>
                {canResendTo(row) && (
                  <div className="flex flex-wrap gap-2 sm:justify-end">
                    {row.user?.isEmailVerified === false && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        disabled={busy !== null}
                        onClick={() => resend(row, 'verification')}
                      >
                        <Send className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        {busy === `${row._id}:verification` ? 'Sending…' : 'Resend verify link'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={busy !== null}
                      onClick={() => resend(row, 'password_reset')}
                    >
                      <Send className="mr-1.5 h-4 w-4" aria-hidden="true" />
                      {busy === `${row._id}:password_reset` ? 'Sending…' : 'Send reset link'}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <nav className="mt-4 flex items-center justify-between text-body-sm text-ink-muted" aria-label="Pages">
            <span className="font-mono">
              {result.total} email{result.total === 1 ? '' : 's'} · page {result.page} of {Math.max(1, result.pages)}
            </span>
            <span className="flex gap-2">
              <button type="button" className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
              <button type="button" className="btn btn-outline btn-sm" disabled={page >= result.pages} onClick={() => setPage((p) => p + 1)}>Next</button>
            </span>
          </nav>
        </>
      )}
    </section>
  );
};

/* ------------------------------------------------------------------ */

const VERDICT: Record<DnsVerdict, { text: string; cls: string; Icon: typeof CheckCircle2 }> = {
  ok: { text: 'In place', cls: 'text-ok-ink', Icon: CheckCircle2 },
  missing: { text: 'Missing', cls: 'text-fault-ink', Icon: XCircle },
  wrong: { text: 'Wrong', cls: 'text-fault-ink', Icon: XCircle },
  error: { text: 'Could not check', cls: 'text-warn-ink', Icon: AlertCircle },
};

const Verdict: React.FC<{ label: string; verdict: DnsVerdict; detail?: string }> = ({ label, verdict, detail }) => {
  const v = VERDICT[verdict];
  return (
    <li className="flex items-start justify-between gap-3 py-2.5">
      <span>
        <span className="block text-body-sm font-medium text-ink">{label}</span>
        {detail && <span className="block break-all font-mono text-caption text-ink-muted">{detail}</span>}
      </span>
      <span className={clsx('inline-flex shrink-0 items-center gap-1 text-caption font-medium', v.cls)}>
        <v.Icon className="h-4 w-4" aria-hidden="true" /> {v.text}
      </span>
    </li>
  );
};

const Health: React.FC = () => {
  const [health, setHealth] = useState<MailHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'check' | 'test' | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setHealth(await mailService.health());
    } catch {
      setHealth(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (what: 'check' | 'test') => {
    setBusy(what);
    try {
      if (what === 'check') {
        await mailService.recheck();
        toast.success('Checked the mail server');
      } else {
        toast.success(await mailService.test());
      }
      await load();
    } catch {
      /* interceptor toast */
    } finally {
      setBusy(null);
    }
  };

  if (loading && !health) return <p className="py-10 text-center text-body-sm text-ink-muted">Loading…</p>;
  if (!health) return <p className="py-10 text-center text-body-sm text-ink-muted">Could not load mail health.</p>;

  const ok = health.state === 'ok';
  const dns = 'error' in health.dns ? null : health.dns;

  return (
    <section aria-label="Mail health" className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-sm border border-line bg-surface-200 p-5">
        <p className="eyebrow">Sending</p>
        <p className={clsx('mt-2 flex items-center gap-2 text-lg font-semibold', ok ? 'text-ok-ink' : 'text-fault-ink')}>
          {ok ? <CheckCircle2 className="h-5 w-5" aria-hidden="true" /> : <XCircle className="h-5 w-5" aria-hidden="true" />}
          {STATE_TEXT[health.state]}
        </p>
        <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-body-sm">
          <dt className="text-ink-muted">Server</dt>
          <dd className="font-mono text-ink">{health.transport ? `${health.transport.host}:${health.transport.port}` : '—'}</dd>
          <dt className="text-ink-muted">From</dt>
          <dd className="font-mono text-ink">{health.transport?.from || '—'}</dd>
          <dt className="text-ink-muted">Last worked</dt>
          <dd className="font-mono text-ink">{when(health.lastSuccessAt)}</dd>
          <dt className="text-ink-muted">Last failure</dt>
          <dd className="font-mono text-ink">
            {health.lastFailure ? `${when(health.lastFailure.at)} · ${health.lastFailure.code}${health.lastFailure.responseCode ? ` ${health.lastFailure.responseCode}` : ''}` : '—'}
          </dd>
          <dt className="text-ink-muted">Last 24 h</dt>
          <dd className="font-mono text-ink">
            {health.last24h.sent} sent · {health.last24h.failed} failed
          </dd>
        </dl>
        <div className="mt-5 flex flex-wrap gap-2">
          <button type="button" className="btn btn-outline btn-sm" disabled={busy !== null} onClick={() => act('check')}>
            <RefreshCw className={clsx('mr-1.5 h-4 w-4', busy === 'check' && 'animate-spin')} aria-hidden="true" />
            Check now
          </button>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy !== null} onClick={() => act('test')}>
            <Send className="mr-1.5 h-4 w-4" aria-hidden="true" />
            {busy === 'test' ? 'Sending…' : 'Send me a test'}
          </button>
        </div>
        <p className="mt-2 text-caption text-ink-muted">The test goes to your own address only.</p>
      </div>

      <div className="rounded-sm border border-line bg-surface-200 p-5">
        <p className="eyebrow">DNS{dns ? ` · ${dns.domain}` : ''}</p>
        {!dns && <p className="mt-2 text-body-sm text-warn-ink">Could not read DNS right now. Try again in a minute.</p>}
        {dns && (
          <ul className="mt-2 divide-y divide-line">
            <Verdict label="SPF (who may send)" verdict={dns.spf.verdict} detail={dns.spf.reason || dns.spf.record} />
            <Verdict label={`DKIM (signature, ${dns.dkim.selector}._domainkey)`} verdict={dns.dkim.verdict} detail={dns.dkim.reason} />
            <Verdict
              label="DMARC (policy)"
              verdict={dns.dmarc.verdict}
              detail={dns.dmarc.reason || (dns.dmarc.policy ? `p=${dns.dmarc.policy}` : undefined)}
            />
            <Verdict label="MX (where replies land)" verdict={dns.mx.verdict} detail={dns.mx.hosts?.join(', ') || dns.mx.reason} />
          </ul>
        )}
        <p className="mt-3 text-caption text-ink-muted">
          All four must be in place before mail is sent from @{dns?.domain || 'dumuwaks.co.ke'}; otherwise it lands in spam.
          The records to add are in docs/GAPS.md.
        </p>
      </div>
    </section>
  );
};

export default MailCenter;
