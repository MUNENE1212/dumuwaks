import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronRight, Clock } from 'lucide-react';
import { getProgress, type Progress, type StepKey } from '@/services/onboarding.service';

const STEPS: { key: StepKey; todo: string; gives: string; to?: string }[] = [
  { key: 'work', todo: 'Add your work', gives: 'Customers can search for what you do.', to: '/join?step=work' },
  { key: 'area', todo: 'Say where you work', gives: 'You show up for jobs near you.', to: '/join?step=area' },
  { key: 'email', todo: 'Confirm your email', gives: 'Your profile becomes public. Open the link we emailed you.' },
  { key: 'id', todo: 'Send your ID', gives: 'Your profile says “ID checked”, so customers trust it.', to: '/join?step=id' },
  { key: 'payout', todo: 'Add your payout number', gives: 'We can pay you when a job is done.', to: '/settings' },
];

/** What a technician has left to do. Gone once everything is done. */
const TechnicianChecklist: React.FC = () => {
  const [progress, setProgress] = useState<Progress | null>(null);
  useEffect(() => {
    getProgress().then(setProgress, () => null); // a helper: the dashboard works without it
  }, []);
  if (!progress) return null;
  const left = STEPS.filter((s) => !progress.steps[s.key]).length;
  if (!left) return null;

  return (
    <section aria-label="Get ready for work" className="mb-6 rounded-sm border border-line bg-surface-200 sm:mb-8">
      <header className="flex items-baseline justify-between gap-3 border-b border-line p-4">
        <h2 className="font-display text-lg font-semibold text-ink">Get ready for work</h2>
        <p className="text-body-sm text-ink-muted">
          <span className="font-mono">{STEPS.length - left}</span> of <span className="font-mono">{STEPS.length}</span> done
        </p>
      </header>
      <ul className="divide-y divide-line">
        {STEPS.map(({ key, todo, gives, to }) => {
          const done = progress.steps[key];
          const waiting = key === 'id' && progress.id.state === 'pending';
          const again = key === 'id' && progress.id.state === 'rejected';
          const body = (
            <>
              <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border ${done ? 'border-ok bg-ok/15 text-ok-ink' : 'border-line-strong text-ink-muted'}`}>
                {done ? <Check className="h-4 w-4" aria-hidden="true" /> : waiting ? <Clock className="h-4 w-4" aria-hidden="true" /> : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block font-medium ${done ? 'text-ink-muted' : 'text-ink'}`}>
                  {again ? 'Send your ID again' : waiting ? 'We are checking your ID' : todo}
                  {done && <span className="sr-only"> (done)</span>}
                </span>
                {!done && <span className="mt-0.5 block text-body-sm text-ink-muted">{again ? progress.id.reason : waiting ? 'We will tell you when it is done.' : gives}</span>}
              </span>
            </>
          );
          return (
            <li key={key}>
              {to && !done && !waiting ? (
                <Link to={to} className="flex min-h-[56px] items-center gap-3 p-4 hover:bg-surface-300">
                  {body}
                  <ChevronRight className="h-5 w-5 shrink-0 text-ink-muted" aria-hidden="true" />
                </Link>
              ) : (
                <div className="flex min-h-[56px] items-center gap-3 p-4">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
};

export default TechnicianChecklist;
