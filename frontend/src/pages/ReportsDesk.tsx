import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAppSelector } from '@/store/hooks';
import socketService from '@/services/socket';
import { mailError as apiError } from '@/services/mail.service';
import { CATEGORIES, listReports, moveReport, STATUS, type StaffReport, type Status } from '@/services/reports.service';

/** Staff: misconduct reports. Support may suspend; only an admin may ban. */
const box = 'h-11 rounded-sm border border-line-strong bg-surface-300 px-3 text-body-sm text-ink';
const when = (iso: string) => new Date(iso).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const who = (p: StaffReport['reporter']) => (p ? `${p.firstName} ${p.lastName}` : 'Deleted account');

const Row: React.FC<{ r: StaffReport; admin: boolean; me?: string; reload: () => void }> = ({ r, admin, me, reload }) => {
  const [note, setNote] = useState('');
  const [enforce, setEnforce] = useState<'none' | 'suspended' | 'banned'>('none');
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState<{ _id: string; bookingNumber: string; status: string }[] | null>(null);
  const mine = me && [r.reporter?._id, r.targetUser?._id].includes(me);
  const go = async (status: Status) => {
    setBusy(true);
    try {
      const out = await moveReport(r._id, { status, note: note.trim() || undefined, enforce: status === 'actioned' ? enforce : 'none' });
      toast.success('Saved');
      if (out.openBookings.length) setLeft(out.openBookings);
      else reload();
    } catch (e) {
      toast.error(apiError(e, 'That did not save. Reload and check.').message);
      reload();
    } finally {
      setBusy(false);
    }
  };
  return (
    <li aria-label={`Report about ${who(r.targetUser)}`} className="grid gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-medium text-ink">
            {CATEGORIES[r.category]} · <span className="text-ink-muted">{STATUS[r.status]}</span>
          </p>
          <p className="mt-0.5 text-body-sm text-ink-muted">
            About <span className="text-ink">{who(r.targetUser)}</span> ({r.targetUser?.role}
            {r.targetUser?.status && r.targetUser.status !== 'active' && `, ${r.targetUser.status}`})
            {r.reportsAboutThisPerson > 1 && <span className="text-warn-ink"> · {r.reportsAboutThisPerson} reports about them</span>}
          </p>
          <p className="text-body-sm text-ink-muted">
            From {who(r.reporter)} {r.reporter?.phoneNumber && <a className="font-mono" href={`tel:${r.reporter.phoneNumber}`}>{r.reporter.phoneNumber}</a>}
            {r.booking && (
              <>
                {' '}· <Link className="text-lumen-ink underline underline-offset-2" to={`/bookings/${r.booking._id}`}>{r.booking.bookingNumber}</Link>
              </>
            )}
          </p>
        </div>
        <span className="font-mono text-caption text-ink-muted">{when(r.createdAt)}</span>
      </div>
      <p className="whitespace-pre-line text-body-sm text-ink">{r.description}</p>
      {r.evidenceUrls.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {r.evidenceUrls.map((u, i) => (
            <a key={u} href={u} target="_blank" rel="noopener noreferrer" className="text-body-sm text-lumen-ink underline underline-offset-2">
              Photo {i + 1}
            </a>
          ))}
        </div>
      )}
      {r.resolutionNote && (
        <p className="text-body-sm text-ink-muted">
          {r.handledBy && `${r.handledBy.firstName}: `}
          {r.resolutionNote}
          {r.enforcement && r.enforcement !== 'none' && ` (${r.enforcement})`}
        </p>
      )}
      {left && (
        <div role="status" className="rounded-sm border border-line-strong bg-surface-300 p-3 text-body-sm text-ink">
          <p>Their open bookings need someone else. Nothing was cancelled:</p>
          <ul className="mt-1 flex flex-wrap gap-3">
            {left.map((b) => (
              <li key={b._id}>
                <Link className="font-mono text-lumen-ink underline" to={`/bookings/${b._id}`}>{b.bookingNumber}</Link> <span className="text-ink-muted">{b.status}</span>
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-outline btn-sm mt-2" onClick={reload}>
            Done
          </button>
        </div>
      )}
      {mine && ['open', 'reviewing'].includes(r.status) && <p className="text-body-sm text-ink-muted">You are part of this report. Another staff member handles it.</p>}
      {!mine && r.status === 'open' && (
        <button type="button" className="btn btn-primary btn-sm justify-self-start" disabled={busy} onClick={() => go('reviewing')}>
          Start reviewing
        </button>
      )}
      {!mine && r.status === 'reviewing' && !left && (
        <div className="grid gap-2">
          <label className="grid gap-1">
            <span className="text-caption font-medium text-ink-muted">What you found (staff only)</span>
            <textarea className={`${box} h-20 py-2`} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1">
              <span className="text-caption font-medium text-ink-muted">Their account</span>
              <select className={box} value={enforce} onChange={(e) => setEnforce(e.target.value as typeof enforce)}>
                <option value="none">Leave as it is</option>
                <option value="suspended">Suspend</option>
                {admin && <option value="banned">Ban</option>}
              </select>
            </label>
            <button type="button" className="btn btn-primary btn-sm h-11" disabled={busy || note.trim().length < 5} onClick={() => go('actioned')}>
              {enforce === 'none' ? 'Close: acted on' : enforce === 'banned' ? 'Close and ban' : 'Close and suspend'}
            </button>
            <button type="button" className="btn btn-outline btn-sm h-11" disabled={busy || note.trim().length < 5 || enforce !== 'none'} onClick={() => go('dismissed')}>
              Close: no action
            </button>
          </div>
        </div>
      )}
    </li>
  );
};

const ReportsDesk: React.FC = () => {
  const user = useAppSelector((s) => s.auth.user);
  const [status, setStatus] = useState('open');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ data: StaffReport[]; total: number; pages: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    listReports({ status: status || undefined, category: category || undefined, page }).then(
      (d) => {
        setData(d);
        setError(null);
      },
      (e) => setError(apiError(e, 'Could not load reports.').message)
    );
  }, [status, category, page]);
  useEffect(() => {
    load();
    socketService.on('report:new', load);
    return () => socketService.off('report:new', load);
  }, [load]);

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-20 md:pb-0">
      <h1 className="font-display text-2xl font-semibold text-ink">Reports</h1>
      <div className="flex flex-wrap gap-3">
        <label className="grid gap-1">
          <span className="text-caption font-medium text-ink-muted">Status</span>
          <select className={box} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All</option>
            {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="grid gap-1">
          <span className="text-caption font-medium text-ink-muted">Kind</span>
          <select className={box} value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }}>
            <option value="">All</option>
            {Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
      </div>
      {error && <p role="alert" className="text-body-sm text-fault-ink">{error}</p>}
      {data && data.data.length === 0 && <p className="py-10 text-center text-body-sm text-ink-muted">No reports here.</p>}
      {data && data.data.length > 0 && (
        <ul className="divide-y divide-line rounded-sm border border-line bg-surface-200">
          {data.data.map((r) => <Row key={`${r._id}${r.status}`} r={r} admin={user?.role === 'admin'} me={user?._id} reload={load} />)}
        </ul>
      )}
      {data && data.pages > 1 && (
        <div className="flex items-center gap-3">
          <button type="button" className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span className="font-mono text-caption text-ink-muted">{page} / {data.pages}</span>
          <button type="button" className="btn btn-outline btn-sm" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </div>
  );
};

export default ReportsDesk;
