import React, { useState } from 'react';
import { BadgeCheck } from 'lucide-react';
import { useAppDispatch } from '@/store/hooks';
import { updateProfile } from '@/store/slices/authSlice';
import { PROVIDER_TITLES, TITLE_MAX, providerLabel } from '@/lib/providerWords';

/** What customers see you called: a preset word or your own. */
const ProviderTitleCard: React.FC<{ userId: string; current?: string }> = ({ userId, current }) => {
  const dispatch = useAppDispatch();
  const preset = (PROVIDER_TITLES as readonly string[]).includes(current || '') ? (current as string) : current ? 'own' : 'service provider';
  const [choice, setChoice] = useState<string>(preset);
  const [own, setOwn] = useState(preset === 'own' ? current || '' : '');
  const [saving, setSaving] = useState(false);

  const value = choice === 'own' ? own.trim() : choice;
  const valid = choice !== 'own' || (value.length >= 2 && value.length <= TITLE_MAX);
  const changed = value !== (current || 'service provider');

  const save = async () => {
    if (!valid || !changed) return;
    setSaving(true);
    await dispatch(updateProfile({ userId, providerTitle: value }));
    setSaving(false);
  };

  return (
    <section className="rounded-md border border-line bg-surface-200 p-6" aria-labelledby="provider-title-heading">
      <h2 id="provider-title-heading" className="flex items-center gap-2 text-heading">
        <BadgeCheck className="h-5 w-5 text-lumen-ink" aria-hidden="true" />
        What customers call you
      </h2>
      <p className="mt-2 text-body-sm text-ink-muted">
        Shown on your profile as <span className="font-semibold text-ink">{providerLabel(value || current)}</span>.
      </p>
      <div className="mt-4 flex flex-wrap gap-2" role="radiogroup" aria-label="What customers call you">
        {[...PROVIDER_TITLES, 'own'].map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={choice === t}
            onClick={() => setChoice(t)}
            className={`min-h-11 rounded-sm border px-3 text-body-sm ${
              choice === t ? 'border-lumen bg-surface-300 text-ink' : 'border-line-strong text-ink-muted hover:border-ink-muted'
            }`}
          >
            {t === 'own' ? 'My own word' : providerLabel(t)}
          </button>
        ))}
      </div>
      {choice === 'own' && (
        <label className="mt-3 block text-body-sm text-ink">
          Your word
          <input
            type="text"
            value={own}
            maxLength={TITLE_MAX}
            onChange={(e) => setOwn(e.target.value)}
            placeholder="Photographer, tutor, DJ…"
            className="input mt-1.5 w-full"
          />
        </label>
      )}
      <button type="button" onClick={save} disabled={!valid || !changed || saving} className="btn btn-primary btn-sm mt-4 h-11">
        {saving ? 'Saving…' : 'Save'}
      </button>
    </section>
  );
};

export default ProviderTitleCard;
