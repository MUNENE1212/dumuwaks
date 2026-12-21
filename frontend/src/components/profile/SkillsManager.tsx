import React, { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { refreshCategories, useCategories } from '@/hooks/useCategories';
import { suggestCategory } from '@/services/service.service';
import { mailError as apiError } from '@/services/mail.service';

interface Skill {
  name: string;
  category: string;
  yearsOfExperience: number;
}

interface SkillsManagerProps {
  skills: Skill[];
  onChange: (skills: Skill[]) => void;
}

const NEW = '+new';
const EMPTY = { name: '', category: '', years: '' };
const box = 'h-11 w-full rounded-sm border border-line-strong bg-surface-300 px-3 text-body-sm text-ink';

/**
 * What a technician does. Customers find them by the kind of work, so it comes
 * from the shared list; work that is not listed can be added here.
 */
const SkillsManager: React.FC<SkillsManagerProps> = ({ skills, onChange }) => {
  const { options, label } = useCategories();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [newWork, setNewWork] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);

  const years = form.years === '' ? NaN : Number(form.years);
  const adding = form.category === NEW;
  const ready = Boolean(form.category) && years >= 0 && years <= 60 && (!adding || newWork.trim().length >= 2);

  // Not a <form>: this sits inside the profile's own form.
  const add = async () => {
    if (!ready || busy) return;
    let category = form.category;
    let text = '';
    if (adding) {
      setBusy(true);
      setNote(null);
      try {
        const made = await suggestCategory(newWork.trim());
        category = made.slug;
        text = made.message;
        refreshCategories();
      } catch (err) {
        setNote({ text: apiError(err, 'Could not add that. Please try again.').message, bad: true });
        return;
      } finally {
        setBusy(false);
      }
    }
    const name = form.name.trim() || (adding ? newWork.trim() : label(category));
    if (skills.some((s) => s.category === category && s.name.toLowerCase() === name.toLowerCase())) {
      setNote({ text: 'You already have that one.', bad: true });
      return;
    }
    onChange([...skills, { name, category, yearsOfExperience: years }]);
    setNote({ text: `${text ? `${text} ` : ''}Save your profile to keep it.` });
    setForm(EMPTY);
    setNewWork('');
    setOpen(false);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-lg font-semibold text-ink">Your work</h3>
          <p className="mt-1 text-body-sm text-ink-muted">Customers find you by the kind of work you list here.</p>
        </div>
        {!open && (
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setOpen(true)}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" /> Add work
          </button>
        )}
      </div>

      {open && (
        <div className="grid gap-3 rounded-sm border border-line bg-surface-200 p-4">
          <label className="grid gap-1">
            <span className="text-caption font-medium text-ink-muted">Kind of work</span>
            <select className={box} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              <option value="">Choose…</option>
              {options.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
              <option value={NEW}>My work is not listed: add it</option>
            </select>
          </label>
          {adding && (
            <label className="grid gap-1">
              <span className="text-caption font-medium text-ink-muted">What do you do?</span>
              <input className={box} value={newWork} maxLength={60} onChange={(e) => setNewWork(e.target.value)} placeholder="e.g. Borehole drilling" />
            </label>
          )}
          <label className="grid gap-1">
            <span className="text-caption font-medium text-ink-muted">Say more (optional)</span>
            <input className={box} value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. House wiring and fault finding" />
          </label>
          <label className="grid gap-1">
            <span className="text-caption font-medium text-ink-muted">Years doing it</span>
            <input className={`${box} w-28 font-mono`} type="number" inputMode="decimal" min={0} max={60} value={form.years} onChange={(e) => setForm({ ...form, years: e.target.value })} />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={add} disabled={!ready || busy}>
              {busy ? 'Adding…' : 'Add'}
            </button>
          </div>
        </div>
      )}

      {note && (
        <p role={note.bad ? 'alert' : 'status'} className={`text-body-sm ${note.bad ? 'text-fault-ink' : 'text-ink-muted'}`}>
          {note.text}
        </p>
      )}

      {skills.length === 0 ? (
        !open && <p className="rounded-sm border border-line p-4 text-body-sm text-ink-muted">Nothing listed yet, so customers cannot find you.</p>
      ) : (
        <ul className="divide-y divide-line rounded-sm border border-line">
          {skills.map((skill, i) => (
            <li key={`${skill.category}-${skill.name}-${i}`} className="flex items-center justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className="font-medium text-ink">{skill.name}</p>
                <p className="text-caption text-ink-muted">
                  {label(skill.category)} · <span className="font-mono">{skill.yearsOfExperience ?? 0}</span> {skill.yearsOfExperience === 1 ? 'year' : 'years'}
                </p>
              </div>
              <button type="button" aria-label={`Remove ${skill.name}`} className="flex h-11 w-11 shrink-0 items-center justify-center text-ink-muted hover:text-ink" onClick={() => onChange(skills.filter((_, n) => n !== i))}>
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default SkillsManager;
