import React, { useCallback, useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import toast from 'react-hot-toast';
import { AlertCircle, Copy, KeyRound, Lock, Mail, Plus, Power, Trash2, Unlock, X } from 'lucide-react';
import mailService, {
  ClientSettings,
  MailboxAction,
  MailboxAuditRow,
  MailboxResult,
  MailboxState,
  mailError,
} from '@/services/mail.service';

/**
 * Admin: @dumuwaks.co.ke mailboxes and aliases. Every change asks for the
 * current authenticator code. A new password is shown once, here, and is
 * stored nowhere.
 */

const LOCAL = /^[a-z0-9](?:[a-z0-9_-]|\.(?!\.)){0,62}[a-z0-9]$|^[a-z0-9]$/;
const local = (address: string) => address.split('@')[0];

interface Pending {
  action: MailboxAction;
  local: string;
  targets?: string[];
  title: string;
  detail: string;
  danger?: boolean;
}

const VERB_TEXT: Record<MailboxAuditRow['verb'], string> = {
  'add-mailbox': 'created mailbox',
  'set-password': 'reset the password of',
  disable: 'disabled',
  enable: 'enabled',
  'add-alias': 'set alias',
  'remove-alias': 'removed alias',
};

const when = (iso: string) => new Date(iso).toLocaleString('en-KE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const Mailboxes: React.FC = () => {
  const [state, setState] = useState<MailboxState | null>(null);
  const [loadError, setLoadError] = useState<{ code?: string; message: string } | null>(null);
  const [audit, setAudit] = useState<MailboxAuditRow[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [secret, setSecret] = useState<MailboxResult | null>(null);
  const [newBox, setNewBox] = useState('');
  const [aliasName, setAliasName] = useState('');
  const [aliasTargets, setAliasTargets] = useState<string[]>([]);

  const load = useCallback(async () => {
    try {
      setState(await mailService.mailboxes());
      setLoadError(null);
    } catch (err) {
      setState(null);
      setLoadError(mailError(err, 'Could not read the mail server.'));
    }
    try {
      setAudit(await mailService.mailboxAudit());
    } catch {
      /* the interceptor has said why */
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const domain = state?.domain || 'dumuwaks.co.ke';

  if (loadError) {
    const notYet = loadError.code === 'NOT_INSTALLED' || loadError.code === 'NOT_PERMITTED';
    return (
      <section aria-label="Mailboxes" className="rounded-sm border border-line bg-surface-200 p-6">
        <p className="flex items-center gap-2 font-medium text-ink">
          <AlertCircle className="h-5 w-5 text-warn-ink" aria-hidden="true" />
          {notYet ? 'Mailbox control is not switched on yet' : 'Could not read the mail server'}
        </p>
        <p className="mt-2 text-body-sm text-ink-muted">{loadError.message}</p>
        {notYet && (
          <p className="mt-2 text-body-sm text-ink-muted">
            It needs a small helper installed on the mail server, which is a one-time step for whoever runs the server
            (scripts/mail/README.md). Until then, mailboxes are managed on the server directly.
          </p>
        )}
        <button type="button" className="btn btn-outline btn-sm mt-4" onClick={load}>
          Try again
        </button>
      </section>
    );
  }

  if (!state) return <p className="py-10 text-center text-body-sm text-ink-muted">Loading…</p>;

  const live = state.mailboxes.filter((m) => !m.disabled);
  const newBoxOk = LOCAL.test(newBox);
  const aliasOk = LOCAL.test(aliasName) && aliasTargets.length > 0;

  return (
    <section aria-label="Mailboxes" className="space-y-6">
      {secret && <SecretPanel result={secret} onDone={() => setSecret(null)} />}

      {/* ---------------- mailboxes ---------------- */}
      <div className="rounded-sm border border-line bg-surface-200">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line p-4">
          <h2 className="font-display text-lg font-semibold text-ink">Mailboxes</h2>
          {state.queue && (
            <span className="font-mono text-caption text-ink-muted">
              {state.queue.queued} waiting to send{state.queue.deferred ? ` · ${state.queue.deferred} retrying` : ''}
            </span>
          )}
        </div>
        <ul className="divide-y divide-line">
          {state.mailboxes.map((m) => (
            <li key={m.address} className="grid gap-2 p-4 sm:grid-cols-[1fr_auto] sm:items-center">
              <div className="min-w-0">
                <p className="truncate font-mono text-body-sm text-ink">{m.address}</p>
                <p className="mt-1 flex flex-wrap gap-1.5 text-caption">
                  {m.disabled ? (
                    <span className="rounded-sm bg-fault/15 px-1.5 py-0.5 text-fault-ink">Disabled: no login, no sending; mail still arrives</span>
                  ) : (
                    <span className="rounded-sm bg-ok/15 px-1.5 py-0.5 text-ok-ink">Active</span>
                  )}
                  {m.appAccount && <span className="rounded-sm bg-surface-300 px-1.5 py-0.5 text-ink-muted">Used by the platform</span>}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 sm:justify-end">
                {m.canResetPassword && !m.disabled && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() =>
                      setPending({
                        action: 'set-password',
                        local: local(m.address),
                        title: `New password for ${m.address}`,
                        detail: 'The old password stops working at once, on every phone and computer using it. You will see the new one once.',
                      })
                    }
                  >
                    <KeyRound className="mr-1.5 h-4 w-4" aria-hidden="true" /> New password
                  </button>
                )}
                {m.disabled ? (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() =>
                      setPending({ action: 'enable', local: local(m.address), title: `Enable ${m.address}`, detail: 'It can log in and send again with its current password.' })
                    }
                  >
                    <Unlock className="mr-1.5 h-4 w-4" aria-hidden="true" /> Enable
                  </button>
                ) : (
                  m.canDisable && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() =>
                        setPending({
                          action: 'disable',
                          local: local(m.address),
                          title: `Disable ${m.address}`,
                          detail: 'Login and sending stop at once. Mail sent to it is still delivered and kept, and nothing is deleted. You can enable it again.',
                          danger: true,
                        })
                      }
                    >
                      <Lock className="mr-1.5 h-4 w-4" aria-hidden="true" /> Disable
                    </button>
                  )
                )}
              </div>
            </li>
          ))}
        </ul>
        <form
          className="flex flex-wrap items-end gap-2 border-t border-line p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newBoxOk) return;
            setPending({
              action: 'add-mailbox',
              local: newBox,
              title: `Create ${newBox}@${domain}`,
              detail: 'A strong password is made for it and shown to you once, with the settings for a mail app.',
            });
          }}
        >
          <label className="grid gap-1">
            <span className="text-caption font-medium text-ink-muted">New mailbox</span>
            <span className="flex items-center">
              <input
                value={newBox}
                onChange={(e) => setNewBox(e.target.value.trim().toLowerCase())}
                placeholder="name"
                autoComplete="off"
                aria-invalid={newBox !== '' && !newBoxOk}
                className="h-10 w-44 rounded-sm border border-line-strong bg-surface-300 px-3 font-mono text-body-sm text-ink placeholder:text-ink-faint"
              />
              <span className="ml-1.5 font-mono text-body-sm text-ink-muted">@{domain}</span>
            </span>
          </label>
          <button type="submit" className="btn btn-primary btn-sm h-10" disabled={!newBoxOk}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" /> Create
          </button>
          {newBox !== '' && !newBoxOk && (
            <p className="w-full text-caption text-fault-ink">Lower-case letters, digits, “.”, “_” or “-”, starting and ending with a letter or digit.</p>
          )}
        </form>
      </div>

      {/* ---------------- aliases ---------------- */}
      <div className="rounded-sm border border-line bg-surface-200">
        <div className="border-b border-line p-4">
          <h2 className="font-display text-lg font-semibold text-ink">Aliases</h2>
          <p className="text-caption text-ink-muted">An alias has no inbox of its own: its mail goes to the mailboxes listed.</p>
        </div>
        <ul className="divide-y divide-line">
          {state.aliases.map((a) => (
            <li key={a.address} className="grid gap-2 p-4 sm:grid-cols-[1fr_auto] sm:items-center">
              <p className="min-w-0 text-body-sm">
                <span className="font-mono text-ink">{a.address}</span>
                <span className="text-ink-muted"> → </span>
                <span className="font-mono text-ink-muted">{[...(a.keepsCopy ? [a.address] : []), ...a.targets].join(', ')}</span>
              </p>
              {a.protected ? (
                <span className="text-caption text-ink-muted">Required by mail standards</span>
              ) : (
                <button
                  type="button"
                  className="btn btn-outline btn-sm justify-self-start sm:justify-self-end"
                  onClick={() =>
                    setPending({
                      action: 'remove-alias',
                      local: local(a.address),
                      title: `Remove ${a.address}`,
                      detail: 'Mail sent to this address will bounce back to the sender from now on.',
                      danger: true,
                    })
                  }
                >
                  <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" /> Remove
                </button>
              )}
            </li>
          ))}
        </ul>
        <form
          className="grid gap-3 border-t border-line p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!aliasOk) return;
            const exists = state.aliases.some((a) => local(a.address) === aliasName);
            setPending({
              action: 'add-alias',
              local: aliasName,
              targets: aliasTargets,
              title: `${exists ? 'Change' : 'Create'} ${aliasName}@${domain}`,
              detail: `Mail to it will go to ${aliasTargets.map((t) => `${t}@${domain}`).join(', ')}.`,
            });
          }}
        >
          <label className="grid gap-1">
            <span className="text-caption font-medium text-ink-muted">Alias (new, or an existing one to change)</span>
            <span className="flex items-center">
              <input
                value={aliasName}
                onChange={(e) => setAliasName(e.target.value.trim().toLowerCase())}
                placeholder="sales"
                autoComplete="off"
                className="h-10 w-44 rounded-sm border border-line-strong bg-surface-300 px-3 font-mono text-body-sm text-ink placeholder:text-ink-faint"
              />
              <span className="ml-1.5 font-mono text-body-sm text-ink-muted">@{domain}</span>
            </span>
          </label>
          <fieldset>
            <legend className="text-caption font-medium text-ink-muted">Delivers to</legend>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {live.map((m) => {
                const name = local(m.address);
                return (
                  <label key={m.address} className="flex items-center gap-1.5 font-mono text-body-sm text-ink">
                    <input
                      type="checkbox"
                      checked={aliasTargets.includes(name)}
                      onChange={(e) => setAliasTargets((t) => (e.target.checked ? [...t, name] : t.filter((x) => x !== name)))}
                    />
                    {m.address}
                  </label>
                );
              })}
            </div>
          </fieldset>
          <div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={!aliasOk}>
              <Mail className="mr-1.5 h-4 w-4" aria-hidden="true" /> Save alias
            </button>
          </div>
        </form>
      </div>

      {/* ---------------- audit ---------------- */}
      <div className="rounded-sm border border-line bg-surface-200 p-4">
        <h2 className="font-display text-lg font-semibold text-ink">Recent changes</h2>
        {audit.length === 0 ? (
          <p className="mt-2 text-body-sm text-ink-muted">No changes made from the site yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line">
            {audit.map((r) => (
              <li key={r._id} className="flex flex-wrap items-baseline gap-x-2 py-2 text-body-sm">
                <span className="font-mono text-caption text-ink-muted">{when(r.createdAt)}</span>
                <span className="text-ink">
                  {[r.actor?.firstName, r.actor?.lastName].filter(Boolean).join(' ') || 'An admin'} {VERB_TEXT[r.verb]}{' '}
                  <span className="font-mono">{r.target}@{domain}</span>
                  {r.targets && r.targets.length > 0 && <span className="text-ink-muted"> → {r.targets.join(', ')}</span>}
                </span>
                <span className={clsx('text-caption', r.result === 'ok' ? 'text-ok-ink' : r.result === 'refused' ? 'text-warn-ink' : 'text-fault-ink')}>
                  {r.result === 'ok' ? 'done' : `${r.result}${r.code ? ` (${r.code === 'BAD_TOTP' ? 'wrong code' : r.code})` : ''}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {pending && (
        <ConfirmWithCode
          pending={pending}
          onCancel={() => setPending(null)}
          onDone={(result) => {
            setPending(null);
            if (result.password) setSecret(result);
            else toast.success(result.message);
            if (pending.action === 'add-mailbox') setNewBox('');
            if (pending.action === 'add-alias') {
              setAliasName('');
              setAliasTargets([]);
            }
            load();
          }}
        />
      )}
    </section>
  );
};

/* ------------------------------------------------------------------ */

const ConfirmWithCode: React.FC<{ pending: Pending; onCancel: () => void; onDone: (r: MailboxResult) => void }> = ({ pending, onCancel, onDone }) => {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onCancel();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [busy, onCancel]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setError('Enter the 6 digits from your authenticator app.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onDone(await mailService.mailboxAction(pending.action, { local: pending.local, totp: code, targets: pending.targets }));
    } catch (err) {
      const { code: c, message } = mailError(err, 'That did not work. Nothing was changed.');
      setError(message);
      if (c === 'BAD_TOTP') {
        setCode('');
        input.current?.focus();
      }
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-surface-000/90 p-4">
      <form role="dialog" aria-modal="true" aria-labelledby="mbx-title" onSubmit={submit} className="w-full max-w-md rounded-sm border border-line-strong bg-surface-200 p-5">
        <div className="flex items-start justify-between gap-3">
          <h3 id="mbx-title" className="font-display text-lg font-semibold text-ink">
            {pending.title}
          </h3>
          <button type="button" onClick={onCancel} disabled={busy} aria-label="Cancel" className="text-ink-muted hover:text-ink">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <p className="mt-2 text-body-sm text-ink-muted">{pending.detail}</p>
        <label className="mt-4 grid gap-1">
          <span className="text-caption font-medium text-ink-muted">Code from your authenticator app</span>
          <input
            ref={input}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'mbx-error' : undefined}
            className="h-11 w-40 rounded-sm border border-line-strong bg-surface-300 px-3 font-mono text-lg tracking-[0.3em] text-ink"
          />
        </label>
        {error && (
          <p id="mbx-error" role="alert" className="mt-2 text-body-sm text-fault-ink">
            {error}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn btn-outline btn-sm" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className={clsx('btn btn-sm', pending.danger ? 'border border-fault text-fault-ink hover:bg-fault/15' : 'btn-primary')} disabled={busy || code.length !== 6}>
            <Power className="mr-1.5 h-4 w-4" aria-hidden="true" />
            {busy ? 'Working…' : 'Confirm'}
          </button>
        </div>
      </form>
    </div>
  );
};

/* ------------------------------------------------------------------ */

const Settings: React.FC<{ s: ClientSettings }> = ({ s }) => (
  <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-body-sm">
    <dt className="text-ink-muted">Incoming ({s.incoming.protocol})</dt>
    <dd className="font-mono text-ink">
      {s.incoming.host}:{s.incoming.port}, {s.incoming.security}
    </dd>
    <dt className="text-ink-muted">Outgoing ({s.outgoing.protocol})</dt>
    <dd className="font-mono text-ink">
      {s.outgoing.host}:{s.outgoing.port}, {s.outgoing.security}
    </dd>
    <dt className="text-ink-muted">Username</dt>
    <dd className="text-ink">{s.username}</dd>
  </dl>
);

const SecretPanel: React.FC<{ result: MailboxResult; onDone: () => void }> = ({ result, onDone }) => {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(result.password || '');
      toast.success('Password copied');
    } catch {
      toast.error('Could not copy; select it and copy by hand');
    }
  };
  return (
    <div role="region" aria-label="New password" className="rounded-sm border border-lumen bg-surface-200 p-5">
      <p className="font-medium text-ink">{result.message}</p>
      <p className="mt-1 text-body-sm text-warn-ink">
        This password is shown once and is not stored anywhere. Give it to the person now, in person or by phone, not by email.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <code className="select-all rounded-sm bg-surface-300 px-3 py-2 font-mono text-body text-ink">{result.password}</code>
        <button type="button" className="btn btn-outline btn-sm" onClick={copy}>
          <Copy className="mr-1.5 h-4 w-4" aria-hidden="true" /> Copy
        </button>
      </div>
      <p className="mt-3 font-mono text-body-sm text-ink">{result.address}</p>
      {result.clientSettings && <Settings s={result.clientSettings} />}
      <button type="button" className="btn btn-primary btn-sm mt-4" onClick={onDone}>
        I have passed it on
      </button>
    </div>
  );
};

export default Mailboxes;
