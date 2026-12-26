import React, { useCallback, useEffect, useState } from 'react';
import { Phone } from 'lucide-react';
import toast from 'react-hot-toast';
import { formatDistanceToNow } from 'date-fns';
import { mailError as apiError } from '@/services/mail.service';
import {
  decideIdCheck, getIdChecks, getLaunchList, getPhoto, getReadiness, PHOTO_SIDES,
  type IdCheckRow, type LaunchRow, type Readiness, type StepKey,
} from '@/services/onboarding.service';

/** Staff: check IDs, and call technicians who are not ready yet. */
const MISSING: Record<StepKey, string> = { email: 'Email', work: 'Work', area: 'Area', id: 'ID', payout: 'Payout number' };
const SIDE = { front: 'Front', back: 'Back', selfie: 'Face' };
const SOURCE: Record<string, string> = { emen: 'EmenTech', status: 'WhatsApp Status', wa: 'WhatsApp chat', invite: 'a provider’s invite', staff: 'staff' };
const TABS = [['pending', 'IDs to check'], ['list', 'Launch list'], ['decided', 'Decided']] as const;
type Tab = (typeof TABS)[number][0];

const Call: React.FC<{ number: string; name: string }> = ({ number, name }) => (
  <a href={`tel:${number}`} aria-label={`Call ${name}`} className="btn btn-outline btn-sm shrink-0 font-mono">
    <Phone className="mr-1.5 h-4 w-4" aria-hidden="true" />
    {number}
  </a>
);

/** Fetched with the staff login, shown from memory, and forgotten when closed. */
const Photo: React.FC<{ link: string; label: string }> = ({ link, label }) => {
  const [url, setUrl] = useState<string | null>(null);
  const [problem, setProblem] = useState(false);
  useEffect(() => {
    let mine: string | null = null;
    let gone = false;
    getPhoto(link).then(
      (blob) => {
        if (gone) return;
        mine = URL.createObjectURL(blob);
        setUrl(mine);
      },
      () => !gone && setProblem(true)
    );
    return () => {
      gone = true;
      if (mine) URL.revokeObjectURL(mine);
    };
  }, [link]);
  return (
    <figure>
      <figcaption className="mb-1 text-caption text-ink-muted">{label}</figcaption>
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer">
          <img src={url} alt={`${label}: open full size`} className="h-48 w-full rounded-sm bg-surface-300 object-contain" />
        </a>
      ) : (
        <p className="flex h-48 items-center justify-center rounded-sm bg-surface-300 p-3 text-center text-body-sm text-ink-muted">
          {problem ? 'Could not open it. Close and open this check again.' : 'Loading…'}
        </p>
      )}
    </figure>
  );
};

const Check: React.FC<{ row: IdCheckRow; onChange: () => void }> = ({ row, onChange }) => {
  const [open, setOpen] = useState(false);
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const decide = async (approve: boolean) => {
    setBusy(true);
    try {
      toast.success(await decideIdCheck(row._id, approve ? { approve } : { approve, reason: reason.trim() }));
    } catch (err) {
      toast.error(apiError(err, 'That did not save. Try again.').message);
    }
    setBusy(false);
    onChange();
  };
  return (
    <li aria-label={row.technician.name} className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-ink">{row.technician.name}</p>
          <p className="mt-0.5 text-body-sm text-ink-muted">
            {[row.technician.work.join(', ') || 'No work listed', row.technician.area || 'No area'].join(' · ')}
          </p>
          <p className="mt-0.5 text-caption text-ink-muted">
            {row.status === 'pending'
              ? `Sent ${formatDistanceToNow(new Date(row.sentAt), { addSuffix: true })}`
              : `${row.status === 'approved' ? 'Approved' : 'Sent back'} by ${row.decidedBy || 'a former account'}, ${new Date(row.decidedAt || row.sentAt).toLocaleString('en-KE')}${row.reason ? `: ${row.reason}` : ''}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Call number={row.technician.phoneNumber} name={row.technician.name} />
          {row.photos ? (
            <button type="button" className="btn btn-primary btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? 'Close' : 'Open photos'}
            </button>
          ) : (
            <span className="self-center text-caption text-ink-muted">Photos deleted</span>
          )}
        </div>
      </div>
      {open && row.photos && (
        <div className="mt-4 grid gap-4">
          <div className="grid gap-3 sm:grid-cols-3">
            {PHOTO_SIDES.map((s) => (
              <Photo key={s} link={row.photos![s]} label={SIDE[s]} />
            ))}
          </div>
          {row.status === 'pending' && (
            <>
              <p className="text-body-sm text-ink-muted">
                Approve only if the name on the ID is <strong className="text-ink">{row.technician.name}</strong> and the face is the same person.
              </p>
              {refusing && (
                <label className="grid gap-1">
                  <span className="text-body-sm font-medium text-ink">What should they fix? They will read this.</span>
                  <input autoFocus className="h-11 rounded-sm border border-line-strong bg-surface-300 px-3 text-ink" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="The back of the ID is blurred." />
                </label>
              )}
              <div className="flex flex-wrap gap-2">
                {refusing ? (
                  <>
                    <button type="button" className="btn btn-primary btn-sm" disabled={busy || reason.trim().length < 3} onClick={() => decide(false)}>
                      Send back
                    </button>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => setRefusing(false)}>
                      Cancel
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => decide(true)}>
                      Approve
                    </button>
                    <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => setRefusing(true)}>
                      Send back…
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </li>
  );
};

const TechnicianDesk: React.FC = () => {
  const [tab, setTab] = useState<Tab>('pending');
  const [counts, setCounts] = useState<Readiness | null>(null);
  const [checks, setChecks] = useState<IdCheckRow[] | null>(null);
  const [people, setPeople] = useState<LaunchRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [c, rows] = await Promise.all([getReadiness(), tab === 'list' ? getLaunchList() : getIdChecks(tab)]);
      setCounts(c);
      if (tab === 'list') setPeople(rows as LaunchRow[]);
      else setChecks(rows as IdCheckRow[]);
    } catch (err) {
      setError(apiError(err, 'Could not load this. Check your connection.').message);
    }
  }, [tab]);
  useEffect(() => {
    setChecks(null);
    load();
  }, [load]);

  const tiles: [string, number][] = counts
    ? [['Technicians', counts.technicians], ['With work listed', counts.withSkill], ['With an area', counts.withLocation], ['ID checked', counts.idChecked], [`Checked within ${counts.radiusKm} km of Ruiru`, counts.idCheckedNearRuiru]]
    : [];
  const loading = !error && (tab === 'list' ? !people : !checks);

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-20 md:pb-0">
      <h1 className="font-display text-2xl font-semibold text-ink">Technicians</h1>
      <dl className="grid grid-cols-2 gap-px border border-line bg-line sm:grid-cols-5">
        {tiles.map(([k, v]) => (
          <div key={k} className="flex flex-col-reverse justify-end bg-surface-200 p-3">
            <dt className="text-caption text-ink-muted">{k}</dt>
            <dd className="font-mono text-2xl text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="flex gap-1 border-b border-line">
        {TABS.map(([key, name]) => (
          <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)} className={`min-h-[44px] border-b-2 px-3 text-body-sm font-medium ${tab === key ? 'border-lumen text-ink' : 'border-transparent text-ink-muted hover:text-ink'}`}>
            {name}
          </button>
        ))}
      </div>
      {error && (
        <div role="alert" className="rounded-sm border border-line bg-surface-200 p-4 text-body-sm text-ink">
          <p>{error}</p>
          <button type="button" className="btn btn-outline btn-sm mt-3" onClick={load}>
            Try again
          </button>
        </div>
      )}
      {loading && <p className="py-10 text-center text-body-sm text-ink-muted">Loading…</p>}
      {tab !== 'list' && checks && (checks.length ? (
        <ul className="divide-y divide-line rounded-sm border border-line bg-surface-200">
          {checks.map((row) => (
            <Check key={row._id} row={row} onChange={load} />
          ))}
        </ul>
      ) : (
        <p className="py-10 text-center text-body-sm text-ink-muted">{tab === 'pending' ? 'No IDs are waiting.' : 'Nothing decided yet.'}</p>
      ))}
      {tab === 'list' && people && (
        <ul className="divide-y divide-line rounded-sm border border-line bg-surface-200">
          {people.map((p) => (
            <li key={p._id} aria-label={p.name} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <p className="font-medium text-ink">{p.name}</p>
                <p className="mt-0.5 text-body-sm text-ink-muted">
                  {[p.work.join(', '), p.area, p.source && `from ${SOURCE[p.source]}`].filter(Boolean).join(' · ') || 'No details yet'}
                </p>
                <p className="mt-1 text-caption">
                  {p.missing.length ? (
                    <span className="text-warn-ink">Missing: {p.missing.map((m) => (m === 'id' && p.id === 'pending' ? 'ID (waiting for us)' : MISSING[m])).join(', ')}</span>
                  ) : (
                    <span className="text-ok-ink">Ready</span>
                  )}
                </p>
              </div>
              <Call number={p.phoneNumber} name={p.name} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default TechnicianDesk;
