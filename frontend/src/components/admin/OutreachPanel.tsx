/**
 * Outreach: write an email, see who it reaches, test it on yourself, send it.
 * Sending rules live on the server (campaignSender.js); this screen shows them.
 * WhatsApp is not here: the 0799 line only answers people who write to it.
 *
 * @module components/admin/OutreachPanel
 */
import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import clsx from 'clsx';
import { RefreshCw } from 'lucide-react';
import WriteHelper from '@/components/mail/WriteHelper';
import { useCategories } from '@/hooks/useCategories';
import {
  cancelOutreach,
  createOutreach,
  deleteOutreach,
  listOutreach,
  pauseOutreach,
  planOutreach,
  proofOutreach,
  startOutreach,
  updateOutreach,
  type Outreach,
  type OutreachInput,
  type OutreachPlan,
  type OutreachRole,
  type OutreachRules,
} from '@/services/outreach.service';
import { getErrorMessage } from '@/lib/errorUtils';

const STEPS = [
  { value: 'email', label: 'Confirm their email' },
  { value: 'work', label: 'Add their work' },
  { value: 'area', label: 'Set their area' },
  { value: 'id', label: 'Get their ID checked' },
  { value: 'payout', label: 'Add a payout number' },
] as const;

const box = 'h-11 w-full rounded-sm border border-line-strong bg-surface-300 px-3 text-body-sm text-ink';
const ROLES: { value: OutreachRole; label: string }[] = [
  { value: 'customer', label: 'Customers' },
  { value: 'technician', label: 'Service providers' },
  { value: 'corporate', label: 'Business accounts' },
];
const SKIP: Record<string, string> = {
  staff: 'staff accounts',
  inactive: 'suspended, banned or deleted',
  no_email: 'no email address',
  test_address: 'test addresses',
  other_role: 'not in the chosen groups',
  not_in_audience: 'outside the filters',
  not_opted_in: 'did not ask for news',
  email_off: 'chose not to get email',
  address_not_proven: 'email address not confirmed',
  already_sent: 'already sent',
  already_claimed: 'being sent now',
  already_refused: 'mail server refused before',
  already_unknown: 'may have arrived before',
};
const STATUS_TEXT: Record<Outreach['status'], string> = {
  draft: 'Draft',
  sending: 'Sending',
  paused: 'Paused',
  done: 'Sent',
  cancelled: 'Cancelled',
};

const EMPTY: OutreachInput = {
  title: '',
  kind: 'service',
  audience: { roles: ['customer', 'technician'] },
  subject: '',
  heading: '',
  body: 'Hi {first name},\n\n',
  button: { label: '', href: '' },
};

const Field: React.FC<{ label: string; hint?: string; children: React.ReactNode }> = ({ label, hint, children }) => (
  <div className="grid gap-1">
    <label className="grid gap-1">
      <span className="text-caption font-medium text-ink-muted">{label}</span>
      {children}
    </label>
    {hint && <span className="text-caption text-ink-muted">{hint}</span>}
  </div>
);

const Editor: React.FC<{ initial: Outreach | null; onSaved: (o: Outreach) => void; onClose: () => void }> = ({ initial, onSaved, onClose }) => {
  const [v, setV] = useState<OutreachInput>(() =>
    initial
      ? {
          title: initial.title,
          kind: initial.kind,
          audience: {
            ...initial.audience,
            joinedAfter: initial.audience.joinedAfter?.slice(0, 10),
            joinedBefore: initial.audience.joinedBefore?.slice(0, 10),
          },
          subject: initial.subject,
          heading: initial.heading,
          body: initial.body,
          button: { label: initial.button?.label || '', href: initial.button?.href || '' },
        }
      : EMPTY
  );
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<OutreachInput>) => setV((x) => ({ ...x, ...patch }));
  const aud = (patch: Partial<OutreachInput['audience']>) => setV((x) => ({ ...x, audience: { ...x.audience, ...patch } }));
  const { options: categories } = useCategories();
  const [placesText, setPlacesText] = useState((initial?.audience.places || []).join(', '));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body = { ...v, button: v.button?.href ? v.button : { label: '', href: '' } };
      onSaved(initial ? await updateOutreach(initial._id, body) : await createOutreach(body));
      toast.success('Saved');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-5 bg-surface-100 p-5">
      <div className="flex items-center justify-between">
        <h2 className="eyebrow">{initial ? 'Edit email' : 'New email'}</h2>
        <button type="button" onClick={onClose} className="btn btn-ghost btn-sm">
          Close
        </button>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Name (only you see it)">
          <input className={box} value={v.title} onChange={(e) => set({ title: e.target.value })} maxLength={80} required />
        </Field>
        <Field
          label="Kind"
          hint={
            v.kind === 'marketing'
              ? 'Offers and news: only people who asked for news and confirmed their email get it.'
              : 'About their account or our service, no offers: every active account in the groups gets it.'
          }
        >
          <select className={box} value={v.kind} onChange={(e) => set({ kind: e.target.value as OutreachInput['kind'] })}>
            <option value="service">Service notice</option>
            <option value="marketing">News or offer</option>
          </select>
        </Field>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-caption font-medium text-ink-muted">Who gets it</legend>
        <div className="flex flex-wrap gap-4">
          {ROLES.map((r) => (
            <label key={r.value} className="flex items-center gap-2 text-body-sm text-ink">
              <input
                type="checkbox"
                checked={v.audience.roles.includes(r.value)}
                onChange={(e) =>
                  aud({ roles: e.target.checked ? [...v.audience.roles, r.value] : v.audience.roles.filter((x) => x !== r.value) })
                }
              />
              {r.label}
            </label>
          ))}
        </div>
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2 text-body-sm text-ink">
            <input type="checkbox" checked={Boolean(v.audience.emailVerifiedOnly)} onChange={(e) => aud({ emailVerifiedOnly: e.target.checked })} />
            Confirmed email only
          </label>
          <label className="flex items-center gap-2 text-body-sm text-ink">
            <input type="checkbox" checked={Boolean(v.audience.idCheckedOnly)} onChange={(e) => aud({ idCheckedOnly: e.target.checked })} />
            Providers whose ID we checked only
          </label>
        </div>
        <fieldset className="grid gap-1">
          <legend className="text-caption font-medium text-ink-muted">Providers offering (optional: any of these)</legend>
          <div className="flex flex-wrap gap-2">
            {categories.map((c) => {
              const on = (v.audience.categories || []).includes(c.value);
              return (
                <button
                  key={c.value}
                  type="button"
                  aria-pressed={on}
                  onClick={() => aud({ categories: on ? (v.audience.categories || []).filter((x) => x !== c.value) : [...(v.audience.categories || []), c.value] })}
                  className={clsx('min-h-9 rounded-sm border px-2.5 text-caption', on ? 'border-lumen bg-surface-300 text-ink' : 'border-line-strong text-ink-muted')}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
        </fieldset>
        <Field label="Town or county (optional, comma between several)">
          <input
            className={box}
            value={placesText}
            onChange={(e) => {
              setPlacesText(e.target.value);
              aud({ places: e.target.value.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 10) });
            }}
            placeholder="Kisumu, Nakuru"
            maxLength={400}
          />
        </Field>
        <fieldset className="grid gap-1">
          <legend className="text-caption font-medium text-ink-muted">Providers who still need to (optional: any of these)</legend>
          <div className="flex flex-wrap gap-4">
            {STEPS.map((s) => {
              const on = (v.audience.missing || []).includes(s.value);
              return (
                <label key={s.value} className="flex items-center gap-2 text-body-sm text-ink">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => aud({ missing: on ? (v.audience.missing || []).filter((x) => x !== s.value) : [...(v.audience.missing || []), s.value] })}
                  />
                  {s.label}
                </label>
              );
            })}
          </div>
        </fieldset>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Joined on or after (optional)">
            <input type="date" className={box} value={v.audience.joinedAfter || ''} onChange={(e) => aud({ joinedAfter: e.target.value || undefined })} />
          </Field>
          <Field label="Joined before (optional)">
            <input type="date" className={box} value={v.audience.joinedBefore || ''} onChange={(e) => aud({ joinedBefore: e.target.value || undefined })} />
          </Field>
        </div>
      </fieldset>

      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Subject line">
          <input className={box} value={v.subject} onChange={(e) => set({ subject: e.target.value })} maxLength={120} required />
        </Field>
        <Field label="Heading inside the email">
          <input className={box} value={v.heading} onChange={(e) => set({ heading: e.target.value })} maxLength={120} required />
        </Field>
      </div>
      <Field label="Message" hint="Plain text. Leave a blank line between paragraphs. {first name} becomes each person's name.">
        <textarea
          className="min-h-[200px] w-full rounded-sm border border-line-strong bg-surface-300 p-3 text-body-sm text-ink"
          value={v.body}
          onChange={(e) => set({ body: e.target.value })}
          maxLength={5000}
          required
        />
      </Field>
      <WriteHelper
        subject={v.subject}
        body={v.body}
        placeholders
        recipientName="{first name}"
        audience={v.audience.roles.length === 1 ? (v.audience.roles[0] === 'technician' ? 'provider' : 'customer') : undefined}
        onApply={(w) => set({ subject: w.subject.slice(0, 120), body: w.body.slice(0, 5000) })}
      />
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Button text (optional)">
          <input className={box} value={v.button?.label || ''} onChange={(e) => set({ button: { ...v.button, label: e.target.value } })} maxLength={40} />
        </Field>
        <Field label="Button link (optional)" hint="Must start with https://dumuwaks.co.ke">
          <input
            className={box}
            value={v.button?.href || ''}
            onChange={(e) => set({ button: { ...v.button, href: e.target.value } })}
            placeholder="https://dumuwaks.co.ke/services"
          />
        </Field>
      </div>
      <button type="submit" className="btn btn-primary btn-sm" disabled={saving || v.audience.roles.length === 0}>
        {saving ? 'Saving…' : 'Save'}
      </button>
    </form>
  );
};

const Detail: React.FC<{ item: Outreach; rules: OutreachRules | null; onChanged: () => void; onEdit: () => void }> = ({ item, rules, onChanged, onEdit }) => {
  const [plan, setPlan] = useState<OutreachPlan | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    planOutreach(item._id)
      .then((p) => live && setPlan(p))
      .catch((err) => toast.error(getErrorMessage(err)));
    return () => {
      live = false;
    };
  }, [item._id, item.status, item.progress.sent]);

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      const msg = await fn();
      toast.success(typeof msg === 'string' ? msg : ok || 'Done');
      setCode('');
      onChanged();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const editable = item.status === 'draft' || item.status === 'paused';
  const days = plan && rules ? Math.ceil(plan.report.total / rules.dailyCap) : 0;

  return (
    <div className="space-y-5 bg-surface-100 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="eyebrow">{item.kind === 'marketing' ? 'News or offer' : 'Service notice'}</p>
          <h2 className="mt-1 text-body font-semibold text-ink">{item.title}</h2>
          <p className="text-body-sm text-ink-muted">
            {STATUS_TEXT[item.status]} · {item.progress.sent} sent
            {item.progress.refused ? ` · ${item.progress.refused} refused by the mail server` : ''}
            {item.stoppedReason ? ` · ${item.stoppedReason}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {editable && (
            <button className="btn btn-outline btn-sm" onClick={onEdit} disabled={busy}>
              Edit
            </button>
          )}
          <button className="btn btn-outline btn-sm" onClick={() => act(() => proofOutreach(item._id))} disabled={busy || Boolean(item.problem)}>
            Send me a test
          </button>
          {item.status === 'sending' && (
            <button className="btn btn-outline btn-sm" onClick={() => act(() => pauseOutreach(item._id), 'Paused')} disabled={busy}>
              Pause
            </button>
          )}
          {['draft', 'sending', 'paused'].includes(item.status) && (
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => window.confirm('Stop this email for good? What was sent stays sent.') && act(() => cancelOutreach(item._id), 'Cancelled')}
              disabled={busy}
            >
              Cancel
            </button>
          )}
          {item.status === 'draft' && (
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => window.confirm('Delete this draft?') && act(() => deleteOutreach(item._id), 'Deleted')}
              disabled={busy}
            >
              Delete
            </button>
          )}
        </div>
      </div>

      {item.problem && <p className="text-body-sm text-ink">Fix before sending: {item.problem}.</p>}

      {plan && (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-3">
            <p className="font-mono text-[22px] leading-none text-ink">{plan.report.total}</p>
            <p className="text-body-sm text-ink-muted">
              people would get it now{rules && plan.report.total > 0 ? `: about ${days} day${days === 1 ? '' : 's'} at ${rules.dailyCap} a day` : ''}.
            </p>
            {Object.keys(plan.report.skipped).length > 0 && (
              <table className="w-full text-body-sm">
                <caption className="pb-1 text-left text-caption text-ink-muted">Left out, and why</caption>
                <tbody>
                  {Object.entries(plan.report.skipped).map(([k, n]) => (
                    <tr key={k} className="border-b border-line">
                      <td className="py-1 text-ink-muted">{SKIP[k] || k}</td>
                      <td className="py-1 text-right font-mono text-ink">{n}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {rules && (
              <p className="text-caption text-ink-muted">
                Sent {rules.hours} Kenyan time, one every {rules.secondsApart} seconds, at most {rules.dailyCap} a day, never twice to the same person.
                Every email carries an unsubscribe link.
              </p>
            )}
            {editable && !item.problem && plan.report.total > 0 && (
              <div className="flex flex-wrap items-end gap-3 border-t border-line pt-4">
                <label className="grid gap-1">
                  <span className="text-caption font-medium text-ink-muted">Code from your authenticator app</span>
                  <input
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    className="h-11 w-40 rounded-sm border border-line-strong bg-surface-300 px-3 font-mono text-lg tracking-[0.3em] text-ink"
                  />
                </label>
                <button
                  className="btn btn-primary btn-sm"
                  disabled={busy || code.length !== 6}
                  onClick={() => act(() => startOutreach(item._id, code))}
                >
                  {item.status === 'paused' ? 'Resume sending' : `Send to ${plan.report.total} people`}
                </button>
              </div>
            )}
          </div>
          {plan.preview && (
            <div>
              <p className="pb-1 text-caption text-ink-muted">Preview, as Amina would see it</p>
              <iframe
                title="Email preview"
                sandbox=""
                srcDoc={plan.preview.html}
                className="h-[420px] w-full rounded-sm border border-line bg-white"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const OutreachPanel: React.FC = () => {
  const [items, setItems] = useState<Outreach[]>([]);
  const [rules, setRules] = useState<OutreachRules | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<Outreach | 'new' | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await listOutreach();
      setItems(r.items);
      setRules(r.rules);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // While something is sending, keep the numbers moving.
  useEffect(() => {
    if (!items.some((i) => i.status === 'sending')) return undefined;
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [items, load]);

  const current = items.find((i) => i._id === selected) || null;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Users</p>
          <h1 className="mt-2 text-title">Outreach by email</h1>
          <p className="mt-1 max-w-2xl text-body-sm text-ink-muted">
            Write to your customers and service providers. To write to one person, open them under People. WhatsApp only answers people
            who write to 0799, so it is not used for outreach.
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => { setEditing('new'); setSelected(null); }} className="btn btn-primary btn-sm">
            New email
          </button>
          <button onClick={load} className="btn btn-ghost btn-sm" aria-label="Refresh" disabled={loading}>
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {editing && (
        <Editor
          initial={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(o) => {
            setEditing(null);
            setSelected(o._id);
            load();
          }}
        />
      )}

      {current && !editing && <Detail item={current} rules={rules} onChanged={load} onEdit={() => setEditing(current)} />}

      <section aria-label="Emails">
        <h2 className="eyebrow">Emails</h2>
        {items.length === 0 && !loading ? (
          <p className="mt-3 text-body-sm text-ink-muted">Nothing written yet. Start with New email.</p>
        ) : (
          <table className="mt-3 w-full text-body-sm">
            <thead>
              <tr className="border-b border-line text-left text-caption text-ink-muted">
                <th className="py-2 font-medium">Name</th>
                <th className="py-2 font-medium">Kind</th>
                <th className="py-2 font-medium">State</th>
                <th className="py-2 text-right font-medium">Sent</th>
                <th className="py-2 text-right font-medium">Written</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr
                  key={i._id}
                  className={clsx('cursor-pointer border-b border-line hover:bg-surface-100', i._id === selected && 'bg-surface-100')}
                  onClick={() => { setSelected(i._id); setEditing(null); }}
                >
                  <td className="py-2 text-ink">{i.title}</td>
                  <td className="py-2 text-ink-muted">{i.kind === 'marketing' ? 'News or offer' : 'Service notice'}</td>
                  <td className="py-2 text-ink-muted">{STATUS_TEXT[i.status]}</td>
                  <td className="py-2 text-right font-mono text-ink">{i.progress.sent}</td>
                  <td className="py-2 text-right text-ink-muted">{new Date(i.createdAt).toLocaleDateString('en-KE')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
};

export default OutreachPanel;
