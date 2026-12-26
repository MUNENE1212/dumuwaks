/**
 * "Technician", "fundi", "service provider" and "pro" mean the same here.
 * Each provider picks the word they want, or their own ("Photographer");
 * the backend checks it (backend/src/services/contactPrefs.js).
 */
export const PROVIDER_TITLES = ['service provider', 'fundi', 'technician', 'pro'] as const;
export const TITLE_MAX = 40;

/** The neutral word when a provider has not chosen one. */
export const DEFAULT_PROVIDER_WORD = 'service provider';

/** "Fundi", "Service provider", "Photographer": for a label or badge. */
export const providerLabel = (title?: string | null): string => {
  const t = (title || DEFAULT_PROVIDER_WORD).trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export type Channel = 'email' | 'whatsapp' | 'sms' | 'call';
export type ContactChannels = Record<Channel, boolean>;

export const CHANNELS: { key: Channel; label: string }[] = [
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'call', label: 'Phone call' },
  { key: 'sms', label: 'SMS' },
  { key: 'email', label: 'Email' },
];

export const ALL_CHANNELS: ContactChannels = { email: true, whatsapp: true, sms: true, call: true };
