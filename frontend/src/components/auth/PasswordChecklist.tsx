import React from 'react';
import { Check, Circle } from 'lucide-react';
import { PASSWORD_CHECKS } from '@/lib/passwordRules';

/** Live checklist under a new-password field. */
const PasswordChecklist: React.FC<{ value: string }> = ({ value }) => (
  <ul className="mt-2 grid grid-cols-1 gap-1 text-sm sm:grid-cols-2" aria-label="Password rules">
    {PASSWORD_CHECKS.map(({ label, test }) => {
      const ok = test(value || '');
      return (
        <li key={label} className={ok ? 'flex items-center gap-1.5 text-ok-ink' : 'flex items-center gap-1.5 text-ink-muted'}>
          {ok ? <Check className="h-4 w-4" aria-hidden="true" /> : <Circle className="h-3 w-3" aria-hidden="true" />}
          <span>{label}</span>
          <span className="sr-only">{ok ? '(done)' : '(not yet)'}</span>
        </li>
      );
    })}
  </ul>
);

export default PasswordChecklist;
