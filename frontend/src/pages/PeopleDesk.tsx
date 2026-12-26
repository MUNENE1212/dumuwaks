import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { formatDistanceToNow } from 'date-fns';
import { Search, UserPlus, Users } from 'lucide-react';
import { createPerson, PeopleApiError, searchPeople, type NewPerson, type PersonRow } from '@/services/people.service';
import { ALL_CHANNELS, CHANNELS, PROVIDER_TITLES, TITLE_MAX, providerLabel, type ContactChannels } from '@/lib/providerWords';

/** Support and admin: find any customer or provider, or make an account for someone. */
const ROLE_LABEL: Record<string, string> = { customer: 'Customer', technician: 'Provider', corporate: 'Business' };
const STATUS_CLASS: Record<string, string> = {
  active: 'text-ok-ink',
  suspended: 'text-warn-ink',
  banned: 'text-fault-ink',
  deleted: 'text-ink-faint',
};
const CHANNEL_SHORT: Record<string, string> = { whatsapp: 'WhatsApp', call: 'Call', sms: 'SMS', email: 'Email' };

const blank = (): NewPerson & { titleChoice: string; contactChannels: ContactChannels } => ({
  role: 'technician',
  firstName: '',
  lastName: '',
  email: '',
  phoneNumber: '',
  city: '',
  county: '',
  titleChoice: 'service provider',
  providerTitle: '',
  contactChannels: { ...ALL_CHANNELS },
});

const AddPerson: React.FC<{ onDone: (id: string) => void; onCancel: () => void }> = ({ onDone, onCancel }) => {
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; existing?: string } | null>(null);
  const set = <K extends keyof ReturnType<typeof blank>>(k: K, v: ReturnType<typeof blank>[K]) => setF((x) => ({ ...x, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);
    if (!Object.values(f.contactChannels).some(Boolean)) {
      setProblem({ message: 'Keep at least one way to reach them' });
      return;
    }
    setBusy(true);
    try {
      const { titleChoice, ...rest } = f;
      const providerTitle = f.role === 'technician' ? (titleChoice === 'own' ? (f.providerTitle || '').trim() : titleChoice) : undefined;
      const out = await createPerson({ ...rest, providerTitle });
      toast.success(out.message);
      onDone(out.id);
    } catch (err) {
      const e2 = err as PeopleApiError;
      setProblem({ message: e2.message, existing: e2.existing });
    } finally {
      setBusy(false);
    }
  };

  const field = (k: 'firstName' | 'lastName' | 'email' | 'phoneNumber' | 'city' | 'county', label: string, type = 'text', required = true) => (
    <label className="block text-body-sm text-ink">
      {label}
      <input
        type={type}
        required={required}
        value={(f[k] as string) || ''}
        onChange={(e) => set(k, e.target.value)}
        className="input mt-1.5 h-11 w-full"
        autoComplete="off"
      />
    </label>
  );

  return (
    <form onSubmit={submit} className="rounded-md border border-line bg-surface-100 p-5" aria-labelledby="add-person-heading">
      <h2 id="add-person-heading" className="text-heading">Make an account for someone</h2>
      <p className="mt-1 text-body-sm text-ink-muted">
        For someone who asked by phone, WhatsApp or in person. They get an email with a link to choose their own password (it works for 3 days).
      </p>
      <fieldset className="mt-4">
        <legend className="sr-only">Kind of account</legend>
        <div className="flex gap-2">
          {(['technician', 'customer'] as const).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={f.role === r}
              onClick={() => set('role', r)}
              className={`min-h-11 rounded-sm border px-4 text-body-sm ${f.role === r ? 'border-lumen bg-surface-300 text-ink' : 'border-line-strong text-ink-muted'}`}
            >
              {r === 'technician' ? 'Offers a service' : 'Customer'}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {field('firstName', 'First name')}
        {field('lastName', 'Last name')}
        {field('email', 'Email', 'email')}
        {field('phoneNumber', 'Phone', 'tel')}
        {field('city', 'Town', 'text', false)}
        {field('county', 'County', 'text', false)}
      </div>
      {f.role === 'technician' && (
        <fieldset className="mt-4">
          <legend className="text-body-sm text-ink">What customers call them</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {[...PROVIDER_TITLES, 'own'].map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={f.titleChoice === t}
                onClick={() => set('titleChoice', t)}
                className={`min-h-11 rounded-sm border px-3 text-body-sm ${f.titleChoice === t ? 'border-lumen bg-surface-300 text-ink' : 'border-line-strong text-ink-muted'}`}
              >
                {t === 'own' ? 'Their own word' : providerLabel(t)}
              </button>
            ))}
          </div>
          {f.titleChoice === 'own' && (
            <label className="mt-3 block text-body-sm text-ink">
              Their word
              <input type="text" maxLength={TITLE_MAX} value={f.providerTitle || ''} onChange={(e) => set('providerTitle', e.target.value)} className="input mt-1.5 h-11 w-full" />
            </label>
          )}
        </fieldset>
      )}
      <fieldset className="mt-4">
        <legend className="text-body-sm text-ink">How they agreed to be reached</legend>
        <div className="mt-2 flex flex-wrap gap-4">
          {CHANNELS.map(({ key, label }) => (
            <label key={key} className="flex min-h-11 items-center gap-2 text-body-sm text-ink">
              <input
                type="checkbox"
                checked={f.contactChannels[key]}
                onChange={() => set('contactChannels', { ...f.contactChannels, [key]: !f.contactChannels[key] })}
                className="h-5 w-5 accent-lumen"
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      {problem && (
        <p role="alert" className="mt-3 text-body-sm text-fault-ink">
          {problem.message}{' '}
          {problem.existing && (
            <Link to={`/people/${problem.existing}`} className="underline">
              Open their account
            </Link>
          )}
        </p>
      )}
      <div className="mt-5 flex gap-2">
        <button type="submit" disabled={busy} className="btn btn-primary h-11">
          {busy ? 'Making…' : 'Make the account'}
        </button>
        <button type="button" onClick={onCancel} className="btn btn-ghost h-11">
          Cancel
        </button>
      </div>
    </form>
  );
};

const PeopleDesk: React.FC = () => {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') || '';
  const role = params.get('role') || '';
  const status = params.get('status') || '';
  const page = Number(params.get('page')) || 1;
  const [input, setInput] = useState(q);
  const [rows, setRows] = useState<PersonRow[] | null>(null);
  const [meta, setMeta] = useState({ total: 0, pages: 0 });
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState(params.get('add') === '1');

  const load = useCallback(async () => {
    setProblem(null);
    try {
      const data = await searchPeople({ q, role, status, page });
      setRows(data.rows);
      setMeta({ total: data.total, pages: data.pages });
    } catch (e) {
      setProblem((e as Error).message);
    }
  }, [q, role, status, page]);

  useEffect(() => {
    load();
  }, [load]);

  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.delete('page');
    setParams(next, { replace: true });
  };

  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Staff</p>
          <h1 className="mt-2 flex items-center gap-2 font-display text-2xl font-bold text-ink sm:text-3xl">
            <Users className="h-6 w-6 text-lumen-ink" aria-hidden="true" /> People
          </h1>
          <p className="mt-1 text-body-sm text-ink-muted">Customers and everyone offering a service. Find them by name, email or phone.</p>
        </div>
        {!adding && (
          <button type="button" className="btn btn-primary h-11" onClick={() => setAdding(true)}>
            <UserPlus className="mr-2 h-4 w-4" aria-hidden="true" /> Make an account
          </button>
        )}
      </header>

      {adding && (
        <div className="mb-6">
          <AddPerson onDone={(id) => navigate(`/people/${id}`)} onCancel={() => setAdding(false)} />
        </div>
      )}

      <form
        role="search"
        className="flex flex-col gap-3 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          set('q', input.trim());
        }}
      >
        <label className="flex-[2]">
          <span className="sr-only">Name, email or phone</span>
          <input type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Name, email or phone" maxLength={100} className="input h-11 w-full" />
        </label>
        <label className="flex-1">
          <span className="sr-only">Kind of account</span>
          <select value={role} onChange={(e) => set('role', e.target.value)} className="input h-11 w-full">
            <option value="">Everyone</option>
            <option value="technician">Providers</option>
            <option value="customer">Customers</option>
            <option value="corporate">Businesses</option>
          </select>
        </label>
        <label className="flex-1">
          <span className="sr-only">Account state</span>
          <select value={status} onChange={(e) => set('status', e.target.value)} className="input h-11 w-full">
            <option value="">Active</option>
            <option value="suspended">Suspended</option>
            <option value="banned">Banned</option>
            <option value="deleted">Deleted</option>
          </select>
        </label>
        <button type="submit" className="btn btn-outline h-11">
          <Search className="mr-2 h-4 w-4" aria-hidden="true" /> Find
        </button>
      </form>

      <div className="mt-6" aria-live="polite">
        {problem ? (
          <p className="text-body-sm text-fault-ink">{problem}</p>
        ) : rows === null ? (
          <p className="text-body-sm text-ink-muted">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-body-sm text-ink-muted">Nobody found.</p>
        ) : (
          <>
            <p className="text-caption text-ink-muted">
              <span className="font-mono">{meta.total}</span> found
            </p>
            <ul className="mt-2 divide-y divide-line overflow-hidden rounded-md border border-line bg-surface-100">
              {rows.map((r) => (
                <li key={r._id}>
                  <Link to={`/people/${r._id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-surface-200">
                    <span className="min-w-[12rem] flex-1">
                      <span className="block font-medium text-ink">{r.name}</span>
                      <span className="block text-caption text-ink-muted">
                        {r.role === 'technician' ? providerLabel(r.providerTitle) : ROLE_LABEL[r.role]}
                        {r.area ? ` · ${r.area}` : ''}
                      </span>
                    </span>
                    <span className="min-w-[12rem] text-body-sm">
                      <span className="block break-all text-ink">{r.email}</span>
                      <span className="block font-mono text-ink-muted">{r.phoneNumber}</span>
                    </span>
                    <span className="text-caption text-ink-muted">{r.channels.map((c) => CHANNEL_SHORT[c]).join(' · ')}</span>
                    <span className={`text-caption ${STATUS_CLASS[r.status] || ''}`}>
                      {r.status}
                      {!r.emailVerified && ' · email not confirmed'}
                      {r.idChecked && ' · ID checked'}
                    </span>
                    <span className="text-caption text-ink-faint">joined {formatDistanceToNow(new Date(r.joined), { addSuffix: true })}</span>
                  </Link>
                </li>
              ))}
            </ul>
            {meta.pages > 1 && (
              <nav className="mt-4 flex items-center gap-3" aria-label="Pages">
                <button type="button" className="btn btn-outline btn-sm h-11" disabled={page <= 1} onClick={() => set('page', String(page - 1))}>
                  Previous
                </button>
                <span className="font-mono text-caption text-ink-muted">
                  {page} / {meta.pages}
                </span>
                <button type="button" className="btn btn-outline btn-sm h-11" disabled={page >= meta.pages} onClick={() => set('page', String(page + 1))}>
                  Next
                </button>
              </nav>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default PeopleDesk;
