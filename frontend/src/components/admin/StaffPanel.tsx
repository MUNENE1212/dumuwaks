import React, { useCallback, useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import toast from 'react-hot-toast';
import { UserPlus, X } from 'lucide-react';
import { useAppSelector } from '@/store/hooks';
import staffService, { StaffAction, StaffEvent, StaffFields, StaffPerson } from '@/services/staff.service';
import { mailError } from '@/services/mail.service';

/**
 * Admin: the people who run DumuWaks. Every change asks for the admin's
 * current authenticator code. Nobody sees or types another person's password:
 * they get a link by email.
 */

const name = (p?: { firstName?: string; lastName?: string }) => [p?.firstName, p?.lastName].filter(Boolean).join(' ');
const day = (iso: string) => new Date(iso).toLocaleString('en-KE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

type Field = 'firstName' | 'lastName' | 'email' | 'phoneNumber' | 'role' | 'reason';
interface Pending {
  action: StaffAction;
  person: StaffPerson | null;
  title: string;
  detail: string;
  fields: Field[];
  danger?: boolean;
}

const LABEL: Record<Field, string> = {
  firstName: 'First name',
  lastName: 'Last name',
  email: 'Email address',
  phoneNumber: 'Phone number',
  role: 'Role',
  reason: 'Reason (optional, kept in the record)',
};

const EVENT_TEXT: Record<string, string> = {
  'staff.invite': 'invited',
  'staff.reset-password': 'reset the password of',
  'staff.handover': 'handed over the account of',
  'staff.reset-2fa': 'removed two-step login from',
  'staff.role': 'changed the role of',
  'staff.deactivate': 'deactivated',
  'staff.activate': 'activated',
  'staff.recover': 'recovered, on the server,',
};

const actionsFor = (p: StaffPerson, isMe: boolean): Pending[] => {
  const who = name(p) || p.email;
  const handover: Pending = {
    action: 'handover',
    person: p,
    title: `Hand over ${p.email}`,
    detail: `The account and its records stay, and a new person takes it. ${isMe ? 'You are' : `${who} is`} signed out everywhere at once. The new person gets a link at the address below, so give them that mailbox first if they do not have it.`,
    fields: ['firstName', 'lastName', 'phoneNumber', 'email'],
  };
  if (isMe) return [handover];
  const list: Pending[] = [];
  if (p.status === 'active') {
    list.push(
      { action: 'reset-password', person: p, title: `New sign-in link for ${who}`, detail: `Their password stops working at once and ${p.email} gets a link to choose a new one.`, fields: [] },
      handover
    );
    if (p.twoFactorEnabled) list.push({ action: 'reset-2fa', person: p, title: `Remove two-step login from ${who}`, detail: 'For a lost or changed phone. Speak to them first to be sure it is them.', fields: ['reason'], danger: true });
  } else if (p.roleKnown) {
    list.push({ action: 'activate', person: p, title: `Activate ${who}`, detail: 'They can sign in again with the password they had.', fields: [] });
  }
  list.push({ action: 'role', person: p, title: `Change the role of ${who}`, detail: 'Admins control everything, money included. Support handles requests and customers. Customer removes all staff access.', fields: ['role', 'reason'] });
  if (p.status !== 'deactivated') list.push({ action: 'deactivate', person: p, title: `Deactivate ${who}`, detail: 'They are signed out at once and cannot sign in. Nothing is deleted, and you can activate them again.', fields: ['reason'], danger: true });
  return list;
};

const BUTTON: Record<StaffAction, string> = {
  invite: 'Invite',
  'reset-password': 'New sign-in link',
  handover: 'Hand over',
  'reset-2fa': 'Remove two-step login',
  role: 'Change role',
  deactivate: 'Deactivate',
  activate: 'Activate',
};

const Tag: React.FC<{ tone: 'ok' | 'warn' | 'fault' | 'plain'; children: React.ReactNode }> = ({ tone, children }) => (
  <span className={clsx('rounded-sm px-1.5 py-0.5', { ok: 'bg-ok/15 text-ok-ink', warn: 'bg-warn/15 text-warn-ink', fault: 'bg-fault/15 text-fault-ink', plain: 'bg-surface-300 text-ink-muted' }[tone])}>{children}</span>
);

const StaffPanel: React.FC = () => {
  const me = useAppSelector((s) => s.auth.user);
  const [people, setPeople] = useState<StaffPerson[] | null>(null);
  const [history, setHistory] = useState<StaffEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await staffService.list();
      setPeople(data.people);
      setHistory(data.history);
      setError(null);
    } catch (err) {
      setError(mailError(err, 'Could not load staff.').message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  return (
    <section aria-label="Staff" className="space-y-6 p-4 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-ink">Staff</h1>
          <p className="mt-1 text-body-sm text-ink-muted">The people who run DumuWaks. Each person needs their own account.</p>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => setPending({ action: 'invite', person: null, title: 'Invite someone', detail: 'They get an email with a link to choose their own password. It works for 1 hour.', fields: ['firstName', 'lastName', 'email', 'phoneNumber', 'role'] })}
        >
          <UserPlus className="mr-1.5 h-4 w-4" aria-hidden="true" /> Invite someone
        </button>
      </header>

      {error && (
        <div role="alert" className="rounded-sm border border-line bg-surface-200 p-4 text-body-sm text-ink">
          <p>{error}</p>
          <button type="button" className="btn btn-outline btn-sm mt-3" onClick={load}>
            Try again
          </button>
        </div>
      )}
      {!people && !error && <p className="py-10 text-center text-body-sm text-ink-muted">Loading…</p>}

      {people && (
        <ul className="divide-y divide-line rounded-sm border border-line bg-surface-200">
          {people.map((p) => {
            const isMe = p._id === me?._id;
            return (
              <li key={p._id} aria-label={p.email} className="space-y-3 p-4">
                <div>
                  <p className="font-medium text-ink">
                    {name(p) || 'No name'} {isMe && <span className="text-ink-muted">(you)</span>}
                  </p>
                  <p className="break-all font-mono text-body-sm text-ink-muted">{p.email}</p>
                  <p className="mt-2 flex flex-wrap gap-1.5 text-caption">
                    <Tag tone={p.roleKnown ? 'plain' : 'fault'}>{p.roleKnown ? (p.role === 'admin' ? 'Admin' : 'Support') : `Old role “${p.role}”: choose a new one`}</Tag>
                    <Tag tone={p.status === 'active' ? 'ok' : 'fault'}>{p.status === 'active' ? 'Active' : p.status === 'not set' ? 'Cannot sign in' : p.status}</Tag>
                    <Tag tone={p.twoFactorEnabled ? 'ok' : 'warn'}>{p.twoFactorEnabled ? 'Two-step login on' : 'Two-step login off'}</Tag>
                    {p.linkPending && <Tag tone="warn">Link sent, not used yet</Tag>}
                    <span className="py-0.5 text-ink-muted">{p.lastLogin ? `Last signed in ${day(p.lastLogin)}` : 'Has never signed in'}</span>
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {actionsFor(p, isMe).map((a) => (
                    <button key={a.action} type="button" className="btn btn-outline btn-sm" onClick={() => setPending(a)}>
                      {BUTTON[a.action]}
                    </button>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {people && (
        <div className="rounded-sm border border-line bg-surface-200 p-4">
          <h2 className="font-display text-lg font-semibold text-ink">Recent changes</h2>
          {history.length === 0 ? (
            <p className="mt-2 text-body-sm text-ink-muted">No staff changes yet.</p>
          ) : (
            <ul className="mt-2 divide-y divide-line">
              {history.map((h) => (
                <li key={h._id} className="flex flex-wrap items-baseline gap-x-2 py-2 text-body-sm">
                  <span className="font-mono text-caption text-ink-muted">{day(h.createdAt)}</span>
                  <span className="text-ink">
                    {name(h.actor) || 'The server'} {EVENT_TEXT[h.action] || h.action} {name(h.target) || (h.action === 'staff.invite' ? 'someone' : 'an account')}
                    {h.detail?.from && h.detail?.to && (
                      <span className="text-ink-muted">
                        {' '}
                        ({h.detail.from} → {h.detail.to})
                      </span>
                    )}
                    {h.reason && <span className="text-ink-muted">: {h.reason}</span>}
                  </span>
                  <span className={clsx('text-caption', h.result === 'ok' ? 'text-ok-ink' : h.result === 'refused' ? 'text-warn-ink' : 'text-fault-ink')}>
                    {h.result === 'ok' ? 'done' : h.code === 'BAD_TOTP' ? 'refused (wrong code)' : h.result}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {pending && (
        <ChangeDialog
          pending={pending}
          onCancel={() => setPending(null)}
          onDone={(message, mailed) => {
            setPending(null);
            if (mailed === false) toast.error(message, { duration: 10000 });
            else toast.success(message);
            load();
          }}
        />
      )}
    </section>
  );
};

/* ------------------------------------------------------------------ */

const ChangeDialog: React.FC<{ pending: Pending; onCancel: () => void; onDone: (message: string, mailed?: boolean) => void }> = ({ pending, onCancel, onDone }) => {
  const [values, setValues] = useState<StaffFields>(() => ({
    ...(pending.action === 'handover' && { email: pending.person?.email }),
    ...(pending.action === 'invite' && { role: 'support' }),
  }));
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    form.current?.querySelector<HTMLElement>('input, select')?.focus();
  }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onCancel();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [busy, onCancel]);

  const roles = (pending.action === 'invite' ? ['support', 'admin'] : ['support', 'admin', 'customer']).filter((r) => r !== pending.person?.role);
  const ready = code.length === 6 && pending.fields.every((f) => f === 'reason' || Boolean(values[f]?.trim()));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const { message, mailed } = await staffService.change(pending.action, pending.person?._id ?? null, { ...values, totp: code });
      onDone(message, mailed);
    } catch (err) {
      setError(mailError(err, 'That did not work. Check the account before trying again.').message);
      setCode('');
      setBusy(false);
    }
  };

  const box = 'h-11 w-full rounded-sm border border-line-strong bg-surface-300 px-3 text-body-sm text-ink';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-surface-000/90 p-4">
      <form ref={form} role="dialog" aria-modal="true" aria-labelledby="staff-title" onSubmit={submit} className="max-h-full w-full max-w-md overflow-y-auto rounded-sm border border-line-strong bg-surface-200 p-5">
        <div className="flex items-start justify-between gap-3">
          <h3 id="staff-title" className="break-words font-display text-lg font-semibold text-ink">
            {pending.title}
          </h3>
          <button type="button" onClick={onCancel} disabled={busy} aria-label="Cancel" className="text-ink-muted hover:text-ink">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <p className="mt-2 text-body-sm text-ink-muted">{pending.detail}</p>
        <div className="mt-4 grid gap-3">
          {pending.fields.map((f) => (
            <label key={f} className="grid gap-1">
              <span className="text-caption font-medium text-ink-muted">{LABEL[f]}</span>
              {f === 'role' ? (
                <select className={box} value={values.role || ''} onChange={(e) => setValues((v) => ({ ...v, role: e.target.value }))}>
                  {!values.role && <option value="">Choose…</option>}
                  {roles.map((r) => (
                    <option key={r} value={r}>
                      {r === 'admin' ? 'Admin' : r === 'support' ? 'Support' : 'Customer (no staff access)'}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className={box}
                  type={f === 'email' ? 'email' : f === 'phoneNumber' ? 'tel' : 'text'}
                  autoComplete="off"
                  maxLength={f === 'reason' ? 500 : 120}
                  value={values[f] || ''}
                  onChange={(e) => setValues((v) => ({ ...v, [f]: e.target.value }))}
                />
              )}
            </label>
          ))}
          <label className="grid gap-1">
            <span className="text-caption font-medium text-ink-muted">Code from your authenticator app</span>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              aria-describedby={error ? 'staff-error' : undefined}
              className="h-11 w-40 rounded-sm border border-line-strong bg-surface-300 px-3 font-mono text-lg tracking-[0.3em] text-ink"
            />
          </label>
        </div>
        {error && (
          <p id="staff-error" role="alert" className="mt-3 text-body-sm text-fault-ink">
            {error}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn btn-outline btn-sm" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="submit" disabled={busy || !ready} className={clsx('btn btn-sm', pending.danger ? 'border border-fault text-fault-ink hover:bg-fault/15' : 'btn-primary')}>
            {busy ? 'Working…' : BUTTON[pending.action]}
          </button>
        </div>
      </form>
    </div>
  );
};

export default StaffPanel;
