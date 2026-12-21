import React, { useEffect, useState } from 'react';
import { myReports, CATEGORIES, STATUS, type MyReport } from '@/services/reports.service';

/** Reports I filed and what came of them. */
const MyReports: React.FC = () => {
  const [rows, setRows] = useState<MyReport[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    myReports().then(setRows, () => setFailed(true));
  }, []);
  return (
    <div className="mx-auto max-w-2xl space-y-6 pb-20 md:pb-0">
      <h1 className="font-display text-2xl font-semibold text-ink">My reports</h1>
      <p className="text-body-sm text-ink-muted">
        If someone is in danger now, call <a className="font-mono underline" href="tel:999">999</a> or <a className="font-mono underline" href="tel:112">112</a>.
      </p>
      {failed && <p role="alert" className="text-body-sm text-fault-ink">We could not load your reports. Check your connection and reload.</p>}
      {rows && rows.length === 0 && <p className="py-10 text-center text-body-sm text-ink-muted">You have not reported anyone.</p>}
      {rows && rows.length > 0 && (
        <ul className="divide-y divide-line rounded-sm border border-line bg-surface-200">
          {rows.map((r) => (
            <li key={r._id} className="grid gap-1 p-4">
              <p className="flex justify-between gap-3 text-body-sm">
                <span className="font-medium text-ink">
                  {r.about} · {CATEGORIES[r.category]}
                </span>
                <span className="shrink-0 text-ink-muted">{STATUS[r.status]}</span>
              </p>
              <p className="text-body-sm text-ink">{r.outcome}</p>
              <p className="font-mono text-caption text-ink-muted">{new Date(r.createdAt).toLocaleDateString('en-KE')}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default MyReports;
