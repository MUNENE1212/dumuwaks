import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { MessageCircle } from 'lucide-react';
import { getNotificationPreferences, updateNotificationPreferences } from '@/services/notification.service';
import { CHANNELS, type Channel, type ContactChannels } from '@/lib/providerWords';
import { whatsappIntentLink, WA_PAGES, type WaPage } from '@/config/brand';

/** How DumuWaks, its staff and customers may reach this person. Any or all, at least one. */
/**
 * 0799 can only message someone who has written to it at least once. So when a
 * person chooses WhatsApp, offer the one tap that makes it work.
 */
export const WhatsAppHello: React.FC<{ page: WaPage }> = ({ page }) => (
  <p className="mt-2 text-caption text-ink-muted">
    For WhatsApp to reach you,{' '}
    <a href={whatsappIntentLink('HI', page)} target="_blank" rel="noopener noreferrer" className="text-lumen-ink underline">
      say hi to us on WhatsApp
    </a>{' '}
    once. Reply STOP there at any time and we stop.
  </p>
);

const ContactChannelsCard: React.FC<{ isProvider?: boolean }> = ({ isProvider }) => {
  const [channels, setChannels] = useState<ContactChannels | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState<Channel | null>(null);

  useEffect(() => {
    getNotificationPreferences()
      .then((res) => setChannels(res?.preferences?.contactChannels ?? null))
      .catch(() => setLoadFailed(true));
  }, []);

  const toggle = async (key: Channel) => {
    if (!channels || saving) return;
    const next = { ...channels, [key]: !channels[key] };
    if (!Object.values(next).some(Boolean)) {
      toast.error('Keep at least one way to reach you');
      return;
    }
    setSaving(key);
    setChannels(next);
    try {
      await updateNotificationPreferences({ contactChannels: { [key]: next[key] } });
      toast.success('Saved');
    } catch {
      setChannels(channels);
      toast.error('Could not save');
    } finally {
      setSaving(null);
    }
  };

  return (
    <section className="rounded-md border border-line bg-surface-200 p-6" aria-labelledby="contact-channels-heading">
      <h2 id="contact-channels-heading" className="flex items-center gap-2 text-heading">
        <MessageCircle className="h-5 w-5 text-lumen-ink" aria-hidden="true" />
        How to reach you
      </h2>
      <p className="mt-2 max-w-md text-body-sm text-ink-muted">
        {isProvider ? 'How we and your customers may contact you about work.' : 'How we may contact you about your bookings and account.'}{' '}
        Pick any or all. Codes that keep your account safe still come by SMS and email.
      </p>
      {loadFailed ? (
        <p className="mt-3 text-body-sm text-fault-ink">Could not load your choices. Reload the page to try again.</p>
      ) : (
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {CHANNELS.map(({ key, label }) => (
            <label key={key} className="flex min-h-11 cursor-pointer items-center gap-3 text-body-sm text-ink">
              <input
                type="checkbox"
                checked={Boolean(channels?.[key])}
                disabled={!channels || saving !== null}
                onChange={() => toggle(key)}
                className="h-5 w-5 shrink-0 accent-lumen"
              />
              {label}
            </label>
          ))}
        </div>
      )}
      {channels?.whatsapp && <WhatsAppHello page={WA_PAGES.settings} />}
    </section>
  );
};

export default ContactChannelsCard;
