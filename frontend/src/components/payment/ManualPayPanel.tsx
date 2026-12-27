import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Clock, Copy, Smartphone } from 'lucide-react';
import { useAppSelector } from '@/store/hooks';
import { whatsappIntentLink, WA_PAGES } from '@/config/brand';
import { mailError as apiError } from '@/services/mail.service';
import { getManualPay, kes, PURPOSE, reportProblem, sendCode, sendPrompt, type ManualPayView } from '@/services/manualPayments.service';

/**
 * Paying for one booking: what is due, where to send it, and the M-Pesa code.
 * A code is only a claim until our staff find it on the statement. When Daraja
 * STK is switched on, the customer can instead get the M-Pesa PIN prompt on
 * their phone; Safaricom's answer confirms it.
 */
const box = 'h-12 w-full rounded-sm border border-line-strong bg-surface-300 px-3 text-ink';
const CAN_REPORT = ['en_route', 'arrived', 'in_progress', 'paused', 'completed', 'verified', 'payment_pending', 'paid'];

const CopyRow: React.FC<{ label: string; value: string; copy?: string }> = ({ label, value, copy }) => (
  <div className="flex min-h-[48px] items-center justify-between gap-3 px-3">
    <dt className="text-body-sm text-ink-muted">{label}</dt>
    <dd className="flex items-center gap-1 text-right font-mono text-ink">
      {value}
      {copy && (
        <button
          type="button"
          aria-label={`Copy ${label.toLowerCase()}`}
          className="flex h-11 w-11 items-center justify-center text-ink-muted hover:text-ink"
          onClick={() => navigator.clipboard?.writeText(copy).then(() => toast.success('Copied'), () => null)}
        >
          <Copy className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </dd>
  </div>
);

const ManualPayPanel: React.FC<{ bookingId: string; onChange?: () => void }> = ({ bookingId, onChange }) => {
  const role = useAppSelector((s) => s.auth.user?.role);
  const [view, setView] = useState<ManualPayView | null>(null);
  const [failed, setFailed] = useState(false);
  const [code, setCode] = useState('');
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [report, setReport] = useState('');
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState('');
  const [waiting, setWaiting] = useState(false);
  const customer = role === 'customer' || role === 'corporate';

  const load = useCallback(() => {
    setFailed(false);
    getManualPay(bookingId).then(setView, () => setFailed(true));
  }, [bookingId]);
  useEffect(load, [load]);

  // After a prompt: look every 5 seconds, for up to 3 minutes, until Safaricom has answered
  useEffect(() => {
    if (!waiting) return undefined;
    const started = Date.now();
    const t = setInterval(async () => {
      try {
        const v = await getManualPay(bookingId);
        setView(v);
        if (v.stk?.last?.status !== 'sent' || Date.now() - started > 3 * 60 * 1000) {
          setWaiting(false);
          if (v.stk?.last?.status === 'paid') onChange?.();
        }
      } catch {
        /* the next look may work */
      }
    }, 5000);
    return () => clearInterval(t);
  }, [waiting, bookingId, onChange]);

  if (failed) {
    return (
      <section aria-label="Payment" className="rounded-sm border border-line bg-surface-200 p-4 text-body-sm text-ink">
        <p>We could not load the payment details.</p>
        <button type="button" className="btn btn-outline btn-sm mt-3" onClick={load}>
          Try again
        </button>
      </section>
    );
  }
  if (!view) return null;
  const { due, payTo } = view;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      setView(await sendCode(bookingId, code));
      setCode('');
      setEditing(false);
    } catch (err) {
      setProblem(apiError(err, 'That did not send. Your money is safe: try the code again.').message);
    } finally {
      setBusy(false);
    }
  };
  const prompt = async () => {
    setBusy(true);
    setProblem(null);
    try {
      toast.success(await sendPrompt(bookingId, phone.trim() || undefined));
      setWaiting(true);
      load();
    } catch (err) {
      setProblem(apiError(err, 'That did not send. Pay to the number below and enter the code instead.').message);
    } finally {
      setBusy(false);
    }
  };
  const tell = async () => {
    setBusy(true);
    try {
      await reportProblem(bookingId, report.trim());
      toast.success('We have your report. Nobody is paid until we have talked to you both.');
      setReporting(false);
      load();
      onChange?.();
    } catch (err) {
      setProblem(apiError(err, 'That did not send. Please try again.').message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Payment" className="rounded-sm border border-line bg-surface-200">
      <header className="flex items-baseline justify-between gap-3 border-b border-line p-4">
        <h2 className="font-display text-lg font-semibold text-ink">Payment</h2>
        <p className="text-body-sm text-ink-muted">
          <span className="font-mono text-ink">{kes(view.received)}</span> of <span className="font-mono">{kes(view.total)}</span> received
        </p>
      </header>
      <div className="grid gap-4 p-4">
        {view.status === 'disputed' && <p className="text-body-sm text-ink">You have an open problem report. Nobody is paid until we have talked to you both.</p>}

        {!view.enabled && !['cancelled', 'refunded', 'paid'].includes(view.status) && (
          <p className="text-body-sm text-ink">
            M-Pesa payments are not open on the site yet.{' '}
            <a className="text-lumen-ink underline underline-offset-2" href={whatsappIntentLink('PAY', WA_PAGES.pay, view.bookingNumber ? `for booking ${view.bookingNumber}` : undefined)} target="_blank" rel="noopener noreferrer">
              Message us on WhatsApp
            </a>{' '}
            and we will arrange it with you.
          </p>
        )}

        {view.enabled && due && view.status !== 'disputed' && customer && due.checking && !editing && (
          <div className="flex gap-3">
            <Clock className="mt-0.5 h-5 w-5 shrink-0 text-lumen-ink" aria-hidden="true" />
            <div>
              <p className="font-medium text-ink">We are checking your payment</p>
              <p className="mt-1 text-body-sm text-ink-muted">
                Code <span className="font-mono text-ink">{due.code}</span>. We will tell you when it is confirmed.
              </p>
              <button type="button" className="mt-1 min-h-[44px] text-body-sm text-lumen-ink underline underline-offset-2" onClick={() => setEditing(true)}>
                Wrong code? Change it
              </button>
            </div>
          </div>
        )}

        {view.enabled && due && payTo && view.status !== 'disputed' && customer && (!due.checking || editing) && (
          <>
            {due.refused && !due.checking && (
              <p role="status" className="rounded-sm border border-line-strong bg-surface-300 p-3 text-body-sm text-ink">
                We could not confirm your last code: {due.refused}
              </p>
            )}
            <div>
              <h3 className="font-medium text-ink">
                {due.purpose === 'deposit' ? 'Pay the deposit to confirm your booking' : 'Pay the balance'}
              </h3>
            </div>
            {view.stk?.available && !due.checking && (
              <div className="grid gap-3 rounded-sm border border-line p-3">
                {waiting || view.stk.last?.status === 'sent' ? (
                  <p role="status" className="flex gap-2 text-body-sm text-ink">
                    <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-lumen-ink" aria-hidden="true" />
                    Check your phone and enter your M-Pesa PIN to pay {kes(due.amount)}. This page updates by itself.
                  </p>
                ) : (
                  <>
                    {view.stk.last?.status === 'failed' && view.stk.last.why && (
                      <p role="status" className="text-body-sm text-ink">{view.stk.last.why} You can try again.</p>
                    )}
                    <label className="grid gap-1">
                      <span className="text-body-sm font-medium text-ink">Safaricom number to pay from (leave empty for your account number)</span>
                      <input className={`${box} font-mono`} value={phone} inputMode="tel" autoComplete="tel" maxLength={20} placeholder="07XX XXX XXX" onChange={(e) => setPhone(e.target.value)} />
                    </label>
                    <button type="button" className="btn btn-primary btn-lg w-full" disabled={busy} onClick={prompt}>
                      {busy ? 'Sending…' : `Send the M-Pesa prompt for ${kes(due.amount)}`}
                    </button>
                  </>
                )}
              </div>
            )}
            <p className="text-body-sm text-ink-muted">
              {view.stk?.available ? 'Or pay it yourself: in' : 'In'} M-Pesa choose Lipa na M-Pesa, then {payTo.type === 'till' ? 'Buy Goods and Services' : 'Pay Bill'}.
            </p>
            <dl className="divide-y divide-line rounded-sm border border-line">
              <CopyRow label={payTo.type === 'till' ? 'Till number' : 'Business number'} value={payTo.number} copy={payTo.number} />
              {payTo.type === 'paybill' && <CopyRow label="Account number" value={view.bookingNumber} copy={view.bookingNumber} />}
              <CopyRow label="Amount" value={kes(due.amount)} copy={String(due.amount)} />
              <CopyRow label="M-Pesa must show" value={payTo.name} />
            </dl>
            <p className="text-body-sm text-ink-muted">If M-Pesa shows another name, stop and message us.</p>
            <form onSubmit={submit} className="grid gap-3">
              <label className="grid gap-1">
                <span className="text-body-sm font-medium text-ink">M-Pesa code from the message you get</span>
                <input className={`${box} font-mono uppercase`} value={code} maxLength={14} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="10 letters and numbers" onChange={(e) => setCode(e.target.value)} />
              </label>
              {problem && !reporting && <p role="alert" className="text-body-sm text-fault-ink">{problem}</p>}
              <button type="submit" className="btn btn-primary btn-lg w-full" disabled={busy || code.replace(/\s/g, '').length !== 10}>
                {busy ? 'Sending…' : 'I have paid'}
              </button>
            </form>
          </>
        )}

        {view.enabled && !customer && due && (
          <p className="text-body-sm text-ink">
            {due.purpose === 'deposit' ? 'Waiting for the deposit' : 'Waiting for the balance'} of <span className="font-mono">{kes(due.amount)}</span>
            {due.checking ? '. The customer says they paid; we are checking.' : '.'}
            {role === 'technician' && due.purpose === 'deposit' && ' Do not travel yet.'}
          </p>
        )}
        {role === 'technician' && view.technicianGets !== undefined && !view.moved.some((m) => m.purpose === 'payout') && (
          <p className="text-body-sm text-ink-muted">
            You get <span className="font-mono text-ink">{kes(view.technicianGets)}</span> after our fee, once the job is confirmed and paid.
          </p>
        )}

        {(view.moved.length > 0 || view.owed.length > 0) && (
          <ul className="divide-y divide-line border-t border-line">
            {view.moved.map((m) => (
              <li key={m._id} className="flex justify-between gap-3 py-2 text-body-sm">
                <span className="text-ink">
                  {PURPOSE[m.purpose]} {['payout', 'refund'].includes(m.purpose) ? 'sent' : 'received'}
                  <span className="block font-mono text-caption text-ink-muted">{m.code}</span>
                </span>
                <span className="font-mono text-ink">{kes(m.amount)}</span>
              </li>
            ))}
            {view.owed.map((o) => (
              <li key={o._id} className="flex justify-between gap-3 py-2 text-body-sm">
                <span className="text-ink">
                  {PURPOSE[o.purpose]} <span className="text-ink-muted">on its way</span>
                </span>
                <span className="font-mono text-ink">{kes(o.amount)}</span>
              </li>
            ))}
          </ul>
        )}

        {(customer || role === 'technician') && CAN_REPORT.includes(view.status) && (
          reporting ? (
            <div className="grid gap-3 border-t border-line pt-4">
              <label className="grid gap-1">
                <span className="text-body-sm font-medium text-ink">What went wrong?</span>
                <textarea className={`${box} h-24 py-2`} value={report} maxLength={1000} onChange={(e) => setReport(e.target.value)} />
              </label>
              {problem && <p role="alert" className="text-body-sm text-fault-ink">{problem}</p>}
              <div className="flex gap-2">
                <button type="button" className="btn btn-primary btn-sm" disabled={busy || report.trim().length < 5} onClick={tell}>
                  Send report
                </button>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setReporting(false)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="min-h-[44px] justify-self-start text-body-sm text-lumen-ink underline underline-offset-2" onClick={() => setReporting(true)}>
              Report a problem
            </button>
          )
        )}
      </div>
    </section>
  );
};

export default ManualPayPanel;
