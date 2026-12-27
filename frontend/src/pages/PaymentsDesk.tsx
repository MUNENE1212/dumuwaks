import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAppSelector } from '@/store/hooks';
import socketService from '@/services/socket';
import { mailError as apiError } from '@/services/mail.service';
import {
  closeStk, confirmPayment, getDaily, getQueue, getStkReview, kes, PURPOSE, recordSent, rejectPayment, resolveDispute,
  type ConfirmRow, type Daily, type Queue, type SendRow, type StkReviewRow,
} from '@/services/manualPayments.service';

/** Staff: match M-Pesa codes with the statement, send what is owed, close the day. */
const TABS = [['confirm', 'To confirm'], ['send', 'To send'], ['disputes', 'Problems'], ['daily', 'Daily close']] as const;
type Tab = (typeof TABS)[number][0];
const box = 'h-11 w-full rounded-sm border border-line-strong bg-surface-300 px-3 text-body-sm text-ink';
const time = (iso: string) => new Date(iso).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const nairobiToday = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
const whole = (s: string) => /^\d+$/.test(s) && Number(s) > 0;

const Field: React.FC<{ label: string; children: React.ReactElement; className?: string }> = ({ label, children, className = '' }) => (
  <label className={`grid gap-1 ${className}`}>
    <span className="text-caption font-medium text-ink-muted">{label}</span>
    {children}
  </label>
);
const Title: React.FC<{ row: ConfirmRow | SendRow }> = ({ row }) => (
  <div>
    <p className="font-medium text-ink">
      {PURPOSE[row.purpose]} <span className="font-mono">{kes(row.amountDue)}</span>
    </p>
    <p className="mt-0.5 text-body-sm text-ink-muted">
      <Link className="text-lumen-ink underline underline-offset-2" to={`/bookings/${row.booking._id}`}>
        {row.booking.number}
      </Link>{' '}
      · {row.person.name} · <a className="font-mono" href={`tel:${row.person.phoneNumber}`}>{row.person.phoneNumber}</a>
    </p>
  </div>
);

/** Runs one action, says what happened, reloads. `onCode` handles an expected refusal instead. */
function useAct(reload: () => void) {
  const [busy, setBusy] = useState(false);
  const act = async (go: () => Promise<{ message: string }>, onCode?: (code: string | undefined, message: string) => boolean) => {
    setBusy(true);
    try {
      toast.success((await go()).message);
      reload();
    } catch (err) {
      const e = apiError(err, 'That did not save. Reload and check before trying again.');
      if (!onCode?.(e.code, e.message)) {
        toast.error(e.message);
        if (e.code === 'CHANGED') reload();
      }
    } finally {
      setBusy(false);
    }
  };
  return { busy, act };
}

const ToConfirm: React.FC<{ row: ConfirmRow; reload: () => void }> = ({ row, reload }) => {
  const { busy, act } = useAct(reload);
  const [amount, setAmount] = useState('');
  const [differs, setDiffers] = useState<string | null>(null);
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState('');
  const confirm = (acceptDifference?: boolean) =>
    act(() => confirmPayment(row._id, { code: row.code, amount: Number(amount), ...(acceptDifference && { acceptDifference }) }), (c, message) => {
      if (c !== 'AMOUNT_DIFFERS') return false;
      setDiffers(message);
      return true;
    });
  return (
    <li aria-label={row.code} className="grid gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Title row={row} />
        <p className="text-right">
          <span className="block font-mono text-lg text-ink">{row.code}</span>
          <span className="text-caption text-ink-muted">
            {time(row.submittedAt)}
            {row.tries > 0 && ` · try ${row.tries + 1}`}
          </span>
        </p>
      </div>
      {refusing ? (
        <>
          <Field label="Why? The customer reads this.">
            <input className={box} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="This code is not on our statement." />
          </Field>
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary btn-sm" disabled={busy || reason.trim().length < 3} onClick={() => act(() => rejectPayment(row._id, { code: row.code, reason: reason.trim() }))}>
              Send back
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setRefusing(false)}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Amount on the M-Pesa statement" className="w-full sm:w-64">
              <input className={`${box} font-mono`} inputMode="numeric" value={amount} onChange={(e) => { setAmount(e.target.value.trim()); setDiffers(null); }} />
            </Field>
            {!differs && (
              <button type="button" className="btn btn-primary btn-sm h-11" disabled={busy || !whole(amount)} onClick={() => confirm()}>
                Confirm
              </button>
            )}
            <button type="button" className="btn btn-outline btn-sm h-11" disabled={busy} onClick={() => setRefusing(true)}>
              Not on the statement
            </button>
          </div>
          {differs && (
            <div role="alert" className="grid gap-2 rounded-sm border border-line-strong bg-surface-300 p-3 text-body-sm text-ink">
              <p>{differs}</p>
              <button type="button" className="btn btn-primary btn-sm justify-self-start" disabled={busy} onClick={() => confirm(true)}>
                Yes, <span className="ml-1 font-mono">{kes(Number(amount))}</span> <span className="ml-1">arrived</span>
              </button>
            </div>
          )}
        </>
      )}
    </li>
  );
};

const WAITS = { NO_DESTINATION: 'They have not added a payout number yet. Call them.', DESTINATION_NEW: 'They changed this number less than 24 hours ago. Wait, and call them first.' };
const ToSend: React.FC<{ row: SendRow; admin: boolean; reload: () => void }> = ({ row, admin, reload }) => {
  const { busy, act } = useAct(reload);
  const [code, setCode] = useState('');
  const stop = row.frozen ? 'Stopped: this booking has an open problem.' : row.to.problem && WAITS[row.to.problem];
  return (
    <li aria-label={`${PURPOSE[row.purpose]} ${row.booking.number}`} className="grid gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Title row={row} />
        {row.to.number && (
          <p className="text-right text-body-sm text-ink-muted">
            Send to <span className="block font-mono text-lg text-ink">{row.to.number}</span>
            {row.to.bank && `${row.to.bank}, `}
            {row.to.name}
          </p>
        )}
      </div>
      {stop ? (
        <p className="text-body-sm text-warn-ink">{stop}</p>
      ) : admin ? (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="M-Pesa code after you have sent it" className="w-full sm:w-64">
            <input className={`${box} font-mono uppercase`} value={code} maxLength={14} autoComplete="off" onChange={(e) => setCode(e.target.value)} />
          </Field>
          <button type="button" className="btn btn-primary btn-sm h-11" disabled={busy || code.replace(/\s/g, '').length !== 10} onClick={() => act(() => recordSent(row._id, { code, amount: row.amountDue }))}>
            I sent <span className="ml-1 font-mono">{kes(row.amountDue)}</span>
          </button>
        </div>
      ) : (
        <p className="text-body-sm text-ink-muted">Only an admin sends money.</p>
      )}
    </li>
  );
};

const Problem: React.FC<{ row: Queue['disputes'][number]; admin: boolean; reload: () => void }> = ({ row, admin, reload }) => {
  const { busy, act } = useAct(reload);
  const [refund, setRefund] = useState('');
  const [notes, setNotes] = useState('');
  const ok = /^\d+$/.test(refund) && Number(refund) <= row.held && notes.trim().length >= 5;
  return (
    <li aria-label={row.number} className="grid gap-3 p-4">
      <div>
        <p className="font-medium text-ink">
          <Link className="text-lumen-ink underline underline-offset-2" to={`/bookings/${row._id}`}>
            {row.number}
          </Link>{' '}
          · we hold <span className="font-mono">{kes(row.held)}</span>
        </p>
        <p className="mt-1 text-body-sm text-ink-muted">{row.reason}</p>
      </div>
      {admin ? (
        <div className="grid gap-3 sm:grid-cols-[12rem_1fr_auto] sm:items-end">
          <Field label="Refund to the customer">
            <input className={`${box} font-mono`} inputMode="numeric" value={refund} onChange={(e) => setRefund(e.target.value.trim())} placeholder={`0 to ${row.held}`} />
          </Field>
          <Field label="What was decided. Both people read this.">
            <input className={box} value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <button type="button" className="btn btn-primary btn-sm h-11" disabled={busy || !ok} onClick={() => act(() => resolveDispute(row._id, { refund: Number(refund), notes: notes.trim() }))}>
            Close it
          </button>
        </div>
      ) : (
        <p className="text-body-sm text-ink-muted">Talk to both people. An admin decides the money.</p>
      )}
    </li>
  );
};

const DailyClose: React.FC = () => {
  const [date, setDate] = useState(nairobiToday);
  const [day, setDay] = useState<Daily | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let old = false;
    setDay(null);
    setError(null);
    getDaily(date).then((d) => !old && setDay(d), (e) => !old && setError(apiError(e, 'Could not load that day.').message));
    return () => {
      old = true;
    };
  }, [date]);
  const lines = (title: string, rows: Daily['in'], total: number) => (
    <section aria-label={title} className="rounded-sm border border-line bg-surface-200">
      <h2 className="flex justify-between border-b border-line p-3 font-medium text-ink">
        {title} <span className="font-mono">{kes(total)}</span>
      </h2>
      {rows.length ? (
        <ul className="divide-y divide-line">
          {rows.map((l) => (
            <li key={l._id} className="flex justify-between gap-3 p-3 text-body-sm">
              <span>
                <span className="font-mono text-ink">{l.code}</span>
                <span className="block text-caption text-ink-muted">
                  {PURPOSE[l.kind]} · {l.booking} · {time(l.at)}
                  {l.by && ` · ${l.by}`}
                </span>
              </span>
              <span className="font-mono text-ink">{kes(l.amount)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="p-3 text-body-sm text-ink-muted">None.</p>
      )}
    </section>
  );
  return (
    <div className="grid gap-4">
      <Field label="Day" className="w-48">
        <input type="date" className={`${box} font-mono`} value={date} max={nairobiToday()} onChange={(e) => e.target.value && setDate(e.target.value)} />
      </Field>
      {error && <p role="alert" className="text-body-sm text-fault-ink">{error}</p>}
      {day && (
        <>
          <p className="text-body-sm text-ink-muted">Every code below must be on that day’s M-Pesa statement, with the same amount.</p>
          <div className="grid gap-4 md:grid-cols-2">
            {lines('Codes in', day.in, day.totalIn)}
            {lines('Codes out', day.out, day.totalOut)}
          </div>
          <p className="text-body-sm text-ink">
            Received and not sent on by the end of that day: <span className="font-mono">{kes(day.leftAtEndOfDay)}</span>, our fees included. Owed right now:{' '}
            <span className="font-mono">{kes(day.owedNow.payouts)}</span> to technicians and <span className="font-mono">{kes(day.owedNow.refunds)}</span> in refunds.
          </p>
        </>
      )}
    </div>
  );
};

/** An M-Pesa prompt whose money could not be tied to a payment by itself. Staff check the statement. */
const StkToCheck: React.FC<{ row: StkReviewRow; reload: () => void }> = ({ row, reload }) => {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const close = async () => {
    setBusy(true);
    try {
      await closeStk(row._id, note.trim());
      toast.success('Closed');
      reload();
    } catch (e) {
      toast.error(apiError(e, 'That did not save.').message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="grid gap-3 p-4">
      <div>
        <p className="font-medium text-ink">
          {PURPOSE[row.purpose]} <span className="font-mono">{kes(row.amount)}</span> by M-Pesa prompt
        </p>
        <p className="text-body-sm text-ink-muted">
          <Link className="text-lumen-ink underline underline-offset-2" to={`/bookings/${row.booking._id}`}>{row.booking.number}</Link> · {row.person} · phone ending{' '}
          <span className="font-mono">{row.phoneEnd}</span> · {time(row.at)}
          {row.receipt && <> · code <span className="font-mono text-ink">{row.receipt}</span></>}
        </p>
        <p className="mt-1 text-body-sm text-ink">{row.reason}</p>
      </div>
      <Field label="What you found on the statement, and what you did">
        <input className={box} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <button type="button" className="btn btn-outline btn-sm justify-self-start" disabled={busy || note.trim().length < 5} onClick={close}>
        Close it
      </button>
    </li>
  );
};

const PaymentsDesk: React.FC = () => {
  const admin = useAppSelector((s) => s.auth.user?.role) === 'admin';
  const [tab, setTab] = useState<Tab>('confirm');
  const [queue, setQueue] = useState<Queue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [prompts, setPrompts] = useState<StkReviewRow[]>([]);
  const load = useCallback(() => {
    getStkReview().then(setPrompts, () => setPrompts([]));
    getQueue().then(
      (q) => {
        setQueue(q);
        setError(null);
      },
      (e) => setError(apiError(e, 'Could not load the payments. Check your connection.').message)
    );
  }, []);
  useEffect(() => {
    load();
    const every = setInterval(load, 60_000);
    socketService.on('payment:submitted', load);
    socketService.on('payment:stk_review', load);
    return () => {
      clearInterval(every);
      socketService.off('payment:submitted', load);
      socketService.off('payment:stk_review', load);
    };
  }, [load]);

  const list = (rows: React.ReactNode[], empty: string) =>
    rows.length ? <ul className="divide-y divide-line rounded-sm border border-line bg-surface-200">{rows}</ul> : <p className="py-10 text-center text-body-sm text-ink-muted">{empty}</p>;

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-20 md:pb-0">
      <h1 className="font-display text-2xl font-semibold text-ink">Payments</h1>
      <div className="flex gap-1 overflow-x-auto border-b border-line">
        {TABS.map(([key, name]) => {
          const n = (key !== 'daily' && queue ? queue[key].length : 0) + (key === 'confirm' ? prompts.length : 0);
          return (
            <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)} className={`min-h-[44px] shrink-0 border-b-2 px-3 text-body-sm font-medium ${tab === key ? 'border-lumen text-ink' : 'border-transparent text-ink-muted hover:text-ink'}`}>
              {name}
              {n > 0 && <span className="ml-1.5 font-mono text-lumen-ink">{n}</span>}
            </button>
          );
        })}
      </div>
      {error && (
        <div role="alert" className="rounded-sm border border-line bg-surface-200 p-4 text-body-sm text-ink">
          <p>{error}</p>
          <button type="button" className="btn btn-outline btn-sm mt-3" onClick={load}>
            Try again
          </button>
        </div>
      )}
      {!queue && !error && <p className="py-10 text-center text-body-sm text-ink-muted">Loading…</p>}
      {tab === 'daily' && <DailyClose />}
      {tab === 'confirm' && prompts.length > 0 && (
        <section aria-label="M-Pesa prompts to check" className="grid gap-2">
          <h2 className="font-medium text-ink">M-Pesa prompts to check</h2>
          <p className="text-body-sm text-ink-muted">Money may have moved, but it could not be matched to a payment by itself. Find it on the statement, settle it the usual way, then close it here.</p>
          {list(prompts.map((r) => <StkToCheck key={r._id} row={r} reload={load} />), '')}
        </section>
      )}
      {queue && tab === 'confirm' && list(queue.confirm.map((r) => <ToConfirm key={`${r._id}${r.code}`} row={r} reload={load} />), 'Nothing to confirm.')}
      {queue && tab === 'send' && list(queue.send.map((r) => <ToSend key={r._id} row={r} admin={admin} reload={load} />), 'Nothing is owed.')}
      {queue && tab === 'disputes' && list(queue.disputes.map((r) => <Problem key={r._id} row={r} admin={admin} reload={load} />), 'No open problems.')}
    </div>
  );
};

export default PaymentsDesk;
