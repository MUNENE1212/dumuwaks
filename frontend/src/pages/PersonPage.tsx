import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import { ArrowLeft, Mail, Phone } from 'lucide-react';
import { useAppSelector } from '@/store/hooks';
import WriteHelper from '@/components/mail/WriteHelper';
import { addPersonNote, emailPersonFromDesk, getPerson, updatePerson, type PersonEdit, type PersonView } from '@/services/people.service';
import mailService from '@/services/mail.service';
import { setTechnicianVerification, updateUserStatus } from '@/services/admin.service';
import { categoryLabel } from '@/hooks/useCategories';
import { CHANNELS, PROVIDER_TITLES, TITLE_MAX, providerLabel, type ContactChannels } from '@/lib/providerWords';
import { WhatsAppGlyph } from '@/components/common/WhatsAppButton';

/** One customer or provider, for support and admin: details, history, notes, email. */
const SOURCE: Record<string, string> = { emen: 'EmenTech', status: 'WhatsApp Status', wa: 'WhatsApp chat', invite: 'a provider’s invite', staff: 'an account staff made' };
const when = (d?: string | null) => (d ? format(new Date(d), 'd MMM yyyy, HH:mm') : '—');
const waNumber = (phone: string) => {
  const d = phone.replace(/\D/g, '');
  return d.startsWith('0') ? `254${d.slice(1)}` : d;
};

const Section: React.FC<{ title: string; children: React.ReactNode; empty?: boolean }> = ({ title, children, empty }) => (
  <section className="rounded-md border border-line bg-surface-100 p-5">
    <h2 className="text-heading">{title}</h2>
    <div className="mt-3">{empty ? <p className="text-body-sm text-ink-muted">Nothing yet.</p> : children}</div>
  </section>
);

type Draft = Required<Pick<PersonEdit, 'firstName' | 'lastName' | 'email' | 'phoneNumber' | 'businessName' | 'bio' | 'city' | 'county'>> & {
  providerTitle: string;
  contactChannels: ContactChannels;
};

const EditDetails: React.FC<{ v: PersonView; onSaved: () => void }> = ({ v, onSaved }) => {
  const p = v.person;
  const start = (): Draft => ({
    firstName: p.firstName,
    lastName: p.lastName,
    email: p.email,
    phoneNumber: p.phoneNumber,
    businessName: p.businessName || '',
    bio: p.bio || '',
    city: p.city || '',
    county: p.county || '',
    providerTitle: p.providerTitle || '',
    contactChannels: { ...p.contactChannels },
  });
  const [d, setD] = useState<Draft>(start);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setD(start()), [v]); // eslint-disable-line react-hooks/exhaustive-deps

  const changes = (): PersonEdit => {
    const s = start();
    const out: PersonEdit = {};
    (['firstName', 'lastName', 'email', 'phoneNumber', 'businessName', 'bio', 'city', 'county', 'providerTitle'] as const).forEach((k) => {
      if (d[k].trim() !== s[k]) (out as Record<string, string>)[k] = d[k].trim();
    });
    if (CHANNELS.some(({ key }) => d.contactChannels[key] !== s.contactChannels[key])) out.contactChannels = d.contactChannels;
    if (p.role !== 'technician') delete out.providerTitle;
    return out;
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const edit = changes();
    if (!Object.keys(edit).length) return;
    setBusy(true);
    setProblem(null);
    try {
      toast.success(await updatePerson(p._id, edit));
      onSaved();
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const input = (k: keyof Omit<Draft, 'contactChannels'>, label: string, type = 'text') => (
    <label className="block text-body-sm text-ink">
      {label}
      {k === 'bio' ? (
        <textarea value={d[k]} maxLength={1000} rows={3} onChange={(e) => setD({ ...d, [k]: e.target.value })} className="input mt-1.5 w-full" />
      ) : (
        <input type={type} value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} className="input mt-1.5 h-11 w-full" autoComplete="off" />
      )}
    </label>
  );

  return (
    <form onSubmit={save}>
      <div className="grid gap-3 sm:grid-cols-2">
        {input('firstName', 'First name')}
        {input('lastName', 'Last name')}
        {input('email', 'Email', 'email')}
        {input('phoneNumber', 'Phone', 'tel')}
        {input('city', 'Town')}
        {input('county', 'County')}
        {input('businessName', 'Business name')}
      </div>
      {p.role === 'technician' && (
        <fieldset className="mt-4">
          <legend className="text-body-sm text-ink">What customers call them</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {PROVIDER_TITLES.map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={d.providerTitle === t}
                onClick={() => setD({ ...d, providerTitle: t })}
                className={`min-h-11 rounded-sm border px-3 text-body-sm ${d.providerTitle === t ? 'border-lumen bg-surface-300 text-ink' : 'border-line-strong text-ink-muted'}`}
              >
                {providerLabel(t)}
              </button>
            ))}
            <input
              type="text"
              aria-label="Their own word"
              placeholder="Their own word"
              maxLength={TITLE_MAX}
              value={(PROVIDER_TITLES as readonly string[]).includes(d.providerTitle) ? '' : d.providerTitle}
              onChange={(e) => setD({ ...d, providerTitle: e.target.value })}
              className="input h-11 w-48"
            />
          </div>
        </fieldset>
      )}
      <fieldset className="mt-4">
        <legend className="text-body-sm text-ink">How they may be reached</legend>
        <div className="mt-2 flex flex-wrap gap-4">
          {CHANNELS.map(({ key, label }) => (
            <label key={key} className="flex min-h-11 items-center gap-2 text-body-sm text-ink">
              <input
                type="checkbox"
                checked={d.contactChannels[key]}
                onChange={() => setD({ ...d, contactChannels: { ...d.contactChannels, [key]: !d.contactChannels[key] } })}
                className="h-5 w-5 accent-lumen"
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="mt-4">{input('bio', 'About')}</div>
      {problem && (
        <p role="alert" className="mt-3 text-body-sm text-fault-ink">
          {problem}
        </p>
      )}
      <button type="submit" disabled={busy || !Object.keys(changes()).length} className="btn btn-primary mt-4 h-11">
        {busy ? 'Saving…' : 'Save changes'}
      </button>
    </form>
  );
};

const EmailThem: React.FC<{ id: string; name: string; role?: string; providerTitle?: string }> = ({ id, name, role, providerTitle }) => {
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      toast.success(await emailPersonFromDesk(id, subject.trim(), message.trim()));
      setSubject('');
      setMessage('');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={send} className="space-y-3">
      <label className="block text-body-sm text-ink">
        Subject
        <input type="text" required maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} className="input mt-1.5 h-11 w-full" />
      </label>
      <label className="block text-body-sm text-ink">
        Message to {name}
        <textarea required maxLength={5000} rows={5} value={message} onChange={(e) => setMessage(e.target.value)} className="input mt-1.5 w-full" />
      </label>
      <WriteHelper
        subject={subject}
        body={message}
        audience={role === 'technician' ? 'provider' : role === 'customer' || role === 'corporate' ? 'customer' : 'other'}
        recipientName={name}
        providerTitle={providerTitle || undefined}
        onApply={(v) => {
          setSubject(v.subject.slice(0, 120));
          setMessage(v.body.slice(0, 5000));
        }}
      />
      <p className="text-caption text-ink-muted">Sent from DumuWaks; their reply comes to support@.</p>
      <button type="submit" disabled={busy || !subject.trim() || !message.trim()} className="btn btn-primary h-11">
        {busy ? 'Sending…' : 'Send email'}
      </button>
    </form>
  );
};

const PersonPage: React.FC = () => {
  const { id = '' } = useParams();
  const isAdmin = useAppSelector((s) => s.auth.user?.role === 'admin');
  const [v, setV] = useState<PersonView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    try {
      setV(await getPerson(id));
      setProblem(null);
    } catch (e) {
      setProblem((e as Error).message);
    }
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  if (problem) {
    return (
      <div className="mx-auto max-w-3xl">
        <Link to="/people" className="inline-flex min-h-11 items-center text-body-sm text-ink-muted hover:text-ink">
          <ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" /> People
        </Link>
        <p className="mt-4 text-body text-fault-ink">{problem}</p>
      </div>
    );
  }
  if (!v) return <p className="mx-auto max-w-6xl text-body-sm text-ink-muted">Loading…</p>;
  const p = v.person;

  const link = async (kind: 'verification' | 'password_reset') => {
    try {
      toast.success(await mailService.resend(p._id, kind));
      load();
    } catch {
      /* the shared client shows the server's message */
    }
  };
  const saveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await addPersonNote(p._id, note.trim());
      setNote('');
      load();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
  const setStatus = async (status: 'active' | 'suspended' | 'banned') => {
    const reason = status === 'active' ? undefined : window.prompt(`Why ${status === 'banned' ? 'ban' : 'suspend'} ${p.name}? They are not told who reported them.`);
    if (status !== 'active' && !reason) return;
    try {
      await updateUserStatus(p._id, status, reason || undefined);
      toast.success('Saved');
      load();
    } catch {
      /* shown by the shared client */
    }
  };
  const toggleId = async () => {
    try {
      await setTechnicianVerification(p._id, !p.idChecked);
      toast.success(p.idChecked ? 'ID-checked badge removed' : 'Marked as ID checked');
      load();
    } catch {
      /* shown by the shared client */
    }
  };

  return (
    <div className="mx-auto max-w-6xl">
      <Link to="/people" className="inline-flex min-h-11 items-center text-body-sm text-ink-muted hover:text-ink">
        <ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" /> People
      </Link>
      <header className="mt-2 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-ink sm:text-3xl">{p.name}</h1>
          <p className="mt-1 text-body-sm text-ink-muted">
            {p.role === 'technician' ? providerLabel(p.providerTitle) : p.role === 'customer' ? 'Customer' : 'Business'} · {p.status}
            {p.statusReason ? ` (${p.statusReason})` : ''} · joined {when(p.joined)} · last sign-in {when(p.lastLogin)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {p.contactChannels.call && (
            <a href={`tel:${p.phoneNumber}`} className="btn btn-outline btn-sm h-11 font-mono">
              <Phone className="mr-1.5 h-4 w-4" aria-hidden="true" /> {p.phoneNumber}
            </a>
          )}
          {p.contactChannels.whatsapp && (
            <a href={`https://wa.me/${waNumber(p.phoneNumber)}`} target="_blank" rel="noopener noreferrer" className="btn btn-outline btn-sm h-11">
              <WhatsAppGlyph className="mr-1.5 h-4 w-4" /> WhatsApp
            </a>
          )}
          <a href={`mailto:${p.email}`} className="btn btn-outline btn-sm h-11">
            <Mail className="mr-1.5 h-4 w-4" aria-hidden="true" /> {p.email}
          </a>
          {p.role === 'technician' && (
            <Link to={`/technicians/${p._id}`} className="btn btn-ghost btn-sm h-11">
              Public page
            </Link>
          )}
        </div>
      </header>
      <p className="mt-2 text-caption text-ink-muted">
        Reach them by: {CHANNELS.filter(({ key }) => p.contactChannels[key]).map(({ label }) => label).join(', ')}
        {' · '}news by email {p.newsByEmail ? 'on' : 'off'} · email {p.emailVerified ? 'confirmed' : 'not confirmed'} · ID {p.idChecked ? 'checked' : 'not checked'}
        {p.source ? ` · joined from ${SOURCE[p.source] || p.source}` : ''}
        {p.invitedBy && (
          <>
            {' · invited by '}
            <Link to={`/people/${p.invitedBy._id}`} className="underline">
              {p.invitedBy.name}
            </Link>
          </>
        )}
        {p.invited > 0 && ` · invited ${p.invited} ${p.invited === 1 ? 'person' : 'people'}`}
      </p>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <div className="space-y-6">
          <Section title="Details">
            <EditDetails v={v} onSaved={load} />
          </Section>
          <Section title="Sign-in help">
            <div className="flex flex-wrap gap-2">
              {!p.emailVerified && (
                <button type="button" className="btn btn-outline btn-sm h-11" onClick={() => link('verification')}>
                  Send the confirm-email link
                </button>
              )}
              <button type="button" className="btn btn-outline btn-sm h-11" onClick={() => link('password_reset')}>
                Send a password link
              </button>
            </div>
          </Section>
          {isAdmin && (
            <Section title="Admin">
              <div className="flex flex-wrap gap-2">
                {p.status !== 'active' && (
                  <button type="button" className="btn btn-outline btn-sm h-11" onClick={() => setStatus('active')}>
                    Make active
                  </button>
                )}
                {p.status === 'active' && (
                  <button type="button" className="btn btn-outline btn-sm h-11" onClick={() => setStatus('suspended')}>
                    Suspend
                  </button>
                )}
                {p.status !== 'banned' && (
                  <button type="button" className="btn btn-outline btn-sm h-11 text-fault-ink" onClick={() => setStatus('banned')}>
                    Ban
                  </button>
                )}
                {p.role === 'technician' && (
                  <button type="button" className="btn btn-outline btn-sm h-11" onClick={toggleId}>
                    {p.idChecked ? 'Remove ID-checked badge' : 'Mark ID checked'}
                  </button>
                )}
              </div>
            </Section>
          )}
          <Section title="Email them">
            <EmailThem id={p._id} name={p.firstName} role={p.role} providerTitle={p.providerTitle} />
          </Section>
        </div>

        <div className="space-y-6">
          <Section title="Staff notes">
            <form onSubmit={saveNote} className="space-y-2">
              <label className="block text-body-sm text-ink">
                <span className="sr-only">New note</span>
                <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={2} placeholder="Only staff see notes" className="input w-full" />
              </label>
              <button type="submit" disabled={!note.trim()} className="btn btn-outline btn-sm h-11">
                Add note
              </button>
            </form>
            <ul className="mt-3 space-y-3">
              {v.notes.map((n) => (
                <li key={n._id} className="border-l-2 border-line pl-3">
                  <p className="whitespace-pre-wrap text-body-sm text-ink">{n.text}</p>
                  <p className="text-caption text-ink-faint">
                    {n.by} · {when(n.createdAt)}
                  </p>
                </li>
              ))}
            </ul>
          </Section>
          {p.role === 'technician' && (
            <Section title="Work" empty={!p.skills.length}>
              <p className="text-body-sm text-ink">{Array.from(new Set(p.skills.map((s) => categoryLabel(s.category) || s.name))).join(' · ')}</p>
            </Section>
          )}
          <Section title="Bookings" empty={!v.bookings.length}>
            <ul className="space-y-2">
              {v.bookings.map((b) => (
                <li key={b._id} className="text-body-sm">
                  <Link to={`/bookings/${b._id}`} className="font-mono text-lumen-ink underline-offset-2 hover:underline">
                    {b.number}
                  </Link>{' '}
                  <span className="text-ink">{categoryLabel(b.category)}</span> <span className="text-ink-muted">· {b.status} · as {b.as}</span>
                  {b.amount != null && <span className="font-mono text-ink-muted"> · KES {b.amount.toLocaleString('en-KE')}</span>}
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Support tickets" empty={!v.tickets.length}>
            <ul className="space-y-2">
              {v.tickets.map((t) => (
                <li key={t._id} className="text-body-sm">
                  <span className="font-mono text-ink">{t.ticketNumber}</span> <span className="text-ink">{t.subject}</span>{' '}
                  <span className="text-ink-muted">· {t.status}</span>
                </li>
              ))}
            </ul>
          </Section>
          <Section title="WhatsApp requests" empty={!v.whatsapp.length}>
            <ul className="space-y-2">
              {v.whatsapp.map((w) => (
                <li key={w._id} className="text-body-sm text-ink">
                  {w.kind} <span className="text-ink-muted">· {w.status} · {when(w.createdAt)}</span>
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Emails we sent" empty={!v.emails.length}>
            <ul className="space-y-2">
              {v.emails.map((m) => (
                <li key={m._id} className="text-body-sm">
                  <span className="text-ink">{m.subject || m.kind}</span>{' '}
                  <span className={m.status === 'failed' ? 'text-fault-ink' : 'text-ink-muted'}>· {m.status} · {when(m.createdAt)}</span>
                </li>
              ))}
            </ul>
          </Section>
          <Section title="Changes by staff" empty={!v.history.length}>
            <ul className="space-y-2">
              {v.history.map((h, i) => (
                <li key={i} className="text-body-sm text-ink">
                  {h.action}
                  {h.fields?.length ? ` (${h.fields.join(', ')})` : ''} <span className="text-ink-muted">· {h.by} · {when(h.createdAt)}</span>
                </li>
              ))}
            </ul>
          </Section>
        </div>
      </div>
    </div>
  );
};

export default PersonPage;
