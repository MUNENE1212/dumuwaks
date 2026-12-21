import React, { useEffect, useState } from 'react';
import { clsx } from 'clsx';
import toast from 'react-hot-toast';
import { Mail } from 'lucide-react';
import { getNotificationPreferences, updateNotificationPreferences } from '@/services/notification.service';

/** News and offers by email. Off unless the person turned it on. */
const EmailNewsCard: React.FC = () => {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getNotificationPreferences()
      .then((res) => setEnabled(res?.preferences?.emailMarketing === true))
      // Do not guess: showing "off" to someone who opted in would hide the way out.
      .catch(() => setLoadFailed(true));
  }, []);

  const toggle = async () => {
    if (enabled === null) return;
    const next = !enabled;
    setSaving(true);
    setEnabled(next);
    try {
      await updateNotificationPreferences({ emailMarketing: next });
      toast.success(next ? 'Email news on' : 'Email news off');
    } catch {
      setEnabled(!next);
      toast.error('Could not save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-md border border-line bg-surface-200 p-6">
      <div className="flex items-start justify-between gap-6">
        <div>
          <h2 className="flex items-center gap-2 text-heading">
            <Mail className="h-5 w-5 text-ink-muted" aria-hidden="true" />
            Email news
          </h2>
          <p className="mt-2 max-w-md text-body-sm text-ink-muted">
            News and offers from DumuWaks. We still email you about your own account and bookings when this is off.
          </p>
          {loadFailed && (
            <p role="alert" className="mt-2 text-body-sm text-fault-ink">
              We could not load your choice. Refresh the page to try again.
            </p>
          )}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={Boolean(enabled)}
          aria-label="Email news"
          onClick={toggle}
          disabled={enabled === null || saving}
          className={clsx(
            'relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50',
            enabled ? 'border-lumen bg-lumen' : 'border-line-strong bg-surface-300'
          )}
        >
          <span
            className={clsx(
              'inline-block h-5 w-5 rounded-full transition-transform',
              enabled ? 'translate-x-6 bg-on-lumen' : 'translate-x-1 bg-ink-muted'
            )}
          />
        </button>
      </div>
    </section>
  );
};

export default EmailNewsCard;
