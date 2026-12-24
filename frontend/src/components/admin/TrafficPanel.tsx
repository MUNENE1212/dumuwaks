/**
 * Traffic: who came to the site, from where, and what it turned into.
 * Daily counts only (no cookies, no addresses); see backend traffic.service.js.
 *
 * @module components/admin/TrafficPanel
 */
import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { RefreshCw } from 'lucide-react';
import clsx from 'clsx';
import { getTraffic, type TrafficDay, type TrafficReport } from '@/services/outreach.service';
import { getErrorMessage } from '@/lib/errorUtils';

const RANGES = [7, 30, 90] as const;
const shortDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-KE', { day: 'numeric', month: 'short' });
const num = (n: number) => n.toLocaleString('en-KE');

const Stat: React.FC<{ label: string; value: React.ReactNode; note?: string }> = ({ label, value, note }) => (
  <div className="bg-surface-100 p-5">
    <p className="eyebrow">{label}</p>
    <p className="mt-2 font-mono text-[22px] leading-none text-ink">{value}</p>
    {note && <p className="mt-2 text-body-sm text-ink-muted">{note}</p>}
  </div>
);

/** One measure per day as bars, with a hover tooltip and an exact table beside it. */
const DailyBars: React.FC<{ title: string; series: TrafficDay[]; field: keyof Omit<TrafficDay, 'day'>; showTable: boolean }> = ({
  title,
  series,
  field,
  showTable,
}) => {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...series.map((d) => d[field]));
  const total = series.reduce((a, d) => a + d[field], 0);
  const labelEvery = Math.ceil(series.length / 8);
  return (
    <section aria-label={title} className="bg-surface-100 p-5">
      <div className="flex items-baseline justify-between">
        <h2 className="eyebrow">{title}</h2>
        <span className="font-mono text-body-sm text-ink-muted">{num(total)} in all</span>
      </div>
      {showTable ? (
        <table className="mt-3 w-full text-body-sm">
          <tbody>
            {[...series].reverse().map((d) => (
              <tr key={d.day} className="border-b border-line">
                <td className="py-1 text-ink-muted">{shortDay(d.day)}</td>
                <td className="py-1 text-right font-mono text-ink">{num(d[field])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <>
          <div className="relative mt-4 flex h-36 items-end gap-[2px] border-b border-line" onMouseLeave={() => setHover(null)}>
            {series.map((d, i) => (
              <div
                key={d.day}
                className="flex h-full flex-1 items-end"
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                tabIndex={0}
                aria-label={`${shortDay(d.day)}: ${d[field]}`}
              >
                <div
                  className={clsx('w-full rounded-t-[4px] bg-lumen transition-opacity', hover !== null && hover !== i && 'opacity-50')}
                  style={{ height: `${(d[field] / max) * 100}%`, minHeight: d[field] ? 2 : 0 }}
                />
              </div>
            ))}
            {hover !== null && series[hover] && (
              <div
                className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-sm border border-line-strong bg-surface-300 px-2 py-1 text-caption text-ink shadow"
                style={{ left: `${((hover + 0.5) / series.length) * 100}%` }}
              >
                {shortDay(series[hover].day)} · <span className="font-mono">{num(series[hover][field])}</span>
              </div>
            )}
          </div>
          <div className="mt-1 flex gap-[2px]">
            {series.map((d, i) => (
              <span key={d.day} className="flex-1 text-center font-mono text-[10px] text-ink-muted">
                {i % labelEvery === 0 ? shortDay(d.day) : ''}
              </span>
            ))}
          </div>
        </>
      )}
    </section>
  );
};

/** A ranked list with a bar of its share, the number always written out. */
const Ranked: React.FC<{ title: string; rows: { key: string; count: number }[]; empty: string; format?: (k: string) => string }> = ({
  title,
  rows,
  empty,
  format = (k) => k,
}) => {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <section aria-label={title} className="bg-surface-100 p-5">
      <h2 className="eyebrow">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-3 text-body-sm text-ink-muted">{empty}</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {rows.map((r) => (
            <li key={r.key} title={`${format(r.key)}: ${r.count}`}>
              <div className="flex justify-between gap-3 text-body-sm">
                <span className="truncate text-ink">{format(r.key)}</span>
                <span className="font-mono text-ink-muted">{num(r.count)}</span>
              </div>
              <div className="mt-1 h-1.5 w-full bg-surface-300">
                <div className="h-full rounded-r-[4px] bg-lumen" style={{ width: `${(r.count / max) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

const WA_INTENT: Record<string, string> = {
  BOOK: 'Book a fundi',
  STATUS: 'Check a booking',
  HELP: 'Help',
  JOIN: 'Join as a fundi',
  PAY: 'Payment',
  LOGIN: 'Account access',
};
const waLabel = (ref: string) => {
  const [, intent, page] = ref.split('-');
  return `${WA_INTENT[intent] || intent}${page ? ` · from ${page.toLowerCase()}` : ''}`;
};

const TrafficPanel: React.FC = () => {
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const [data, setData] = useState<TrafficReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [table, setTable] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await getTraffic(days));
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    load();
  }, [load]);

  const t = data?.totals;
  const rate = (a: number, b: number) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '—');

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Analytics</p>
          <h1 className="mt-2 text-title">Traffic</h1>
          <p className="mt-1 text-body-sm text-ink-muted">
            Visits to dumuwaks.co.ke and what they became. Counted without cookies; staff visits and admin pages are not counted.
            {data?.countingSince && ` Counting since ${shortDay(data.countingSince)}.`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {RANGES.map((r) => (
            <button key={r} onClick={() => setDays(r)} className={clsx('btn btn-sm', r === days ? 'btn-primary' : 'btn-outline')} aria-pressed={r === days}>
              {r} days
            </button>
          ))}
          <button onClick={() => setTable((v) => !v)} className="btn btn-outline btn-sm" aria-pressed={table}>
            {table ? 'Charts' : 'Table'}
          </button>
          <button onClick={load} className="btn btn-ghost btn-sm" aria-label="Refresh" disabled={loading}>
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {loading && !data && <p className="text-body-sm text-ink-muted">Loading traffic…</p>}

      {data && t && (
        <>
          {!data.countingSince && (
            <p className="rounded-sm border border-line bg-surface-100 p-4 text-body-sm text-ink-muted">
              No visits counted yet. Counting starts with the first visit after this release; sign-ups, bookings and WhatsApp requests below come from the records and go back further.
            </p>
          )}
          <div className="grid gap-px bg-line sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Visitors" value={num(t.visitors)} note={`${num(t.views)} page views`} />
            <Stat label="WhatsApp taps" value={num(t.wa)} note={`${rate(t.wa, t.visitors)} of visitors`} />
            <Stat label="Sign-ups" value={num(t.signups)} note={`${num(t.technicians)} technicians · ${rate(t.signups, t.visitors)} of visitors`} />
            <Stat label="Bookings · WhatsApp requests" value={`${num(t.bookings)} · ${num(t.requests)}`} note="Made on the site · filed by the 0799 line" />
          </div>

          <div className="grid gap-px bg-line lg:grid-cols-2">
            <DailyBars title="Visitors per day" series={data.series} field="visitors" showTable={table} />
            <DailyBars title="WhatsApp taps per day" series={data.series} field="wa" showTable={table} />
            <DailyBars title="Sign-ups per day" series={data.series} field="signups" showTable={table} />
            <DailyBars title="Bookings per day" series={data.series} field="bookings" showTable={table} />
          </div>

          <div className="grid gap-px bg-line md:grid-cols-2 xl:grid-cols-4">
            <Ranked title="Top pages" rows={data.pages} empty="No page views yet." />
            <Ranked title="Where visitors came from" rows={data.sources} empty="No visits yet." />
            <Ranked title="WhatsApp: what people asked for" rows={data.whatsapp} empty="No taps yet." format={waLabel} />
            <Ranked title="Devices" rows={data.devices} empty="No visits yet." />
          </div>
        </>
      )}
    </div>
  );
};

export default TrafficPanel;
