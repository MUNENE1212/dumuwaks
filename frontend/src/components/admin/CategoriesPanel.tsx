import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Plus } from 'lucide-react';
import axios from '@/lib/axios';
import { mailError as apiError } from '@/services/mail.service';
import { refreshCategories } from '@/hooks/useCategories';

/**
 * Admin: every kind of work people can offer and book. Providers can add
 * their own; those wait at the top until an admin shows or hides them.
 */
interface Category {
  _id: string;
  slug: string;
  displayName: string;
  description?: string;
  isActive: boolean;
  waiting: boolean;
  suggestedBy: string | null;
  sortOrder: number | null;
  technicians: number;
}

const box = 'h-11 w-full rounded-sm border border-line-strong bg-surface-300 px-3 text-body-sm text-ink';

const CategoriesPanel: React.FC = () => {
  const [rows, setRows] = useState<Category[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; displayName: string; description: string; sortOrder: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await axios.get('/admin/categories', { quietErrors: true });
      setRows(res.data.data);
      setError(null);
    } catch (err) {
      setError(apiError(err, 'Could not load the services.').message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const send = async (go: () => Promise<{ data: { message: string } }>, after?: () => void) => {
    setBusy(true);
    try {
      toast.success((await go()).data.message);
      after?.();
      refreshCategories();
      await load();
    } catch (err) {
      toast.error(apiError(err, 'That did not work. Nothing was changed.').message);
    } finally {
      setBusy(false);
    }
  };
  const patch = (id: string, body: object, after?: () => void) => send(() => axios.patch(`/admin/categories/${id}`, body, { quietErrors: true }), after);

  return (
    <section aria-label="Services" className="space-y-6 p-4 sm:p-6">
      <header>
        <h1 className="font-display text-2xl font-semibold text-ink">Services</h1>
        <p className="mt-1 text-body-sm text-ink-muted">
          Every kind of work people can offer and book. Hiding one takes it off the public list; people who already offer it keep it on their profile.
        </p>
      </header>

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send(() => axios.post('/admin/categories', { displayName: name.trim() }, { quietErrors: true }), () => setName(''));
        }}
      >
        <label className="grid w-full max-w-xs gap-1">
          <span className="text-caption font-medium text-ink-muted">New service</span>
          <input className={box} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. Borehole drilling" />
        </label>
        <button type="submit" className="btn btn-primary btn-sm h-11" disabled={busy || name.trim().length < 2}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" /> Add
        </button>
      </form>

      {error && (
        <div role="alert" className="rounded-sm border border-line bg-surface-200 p-4 text-body-sm text-ink">
          <p>{error}</p>
          <button type="button" className="btn btn-outline btn-sm mt-3" onClick={load}>
            Try again
          </button>
        </div>
      )}
      {!rows && !error && <p className="py-10 text-center text-body-sm text-ink-muted">Loading…</p>}

      {rows && (
        <ul className="divide-y divide-line rounded-sm border border-line bg-surface-200">
          {rows.map((c) => (
            <li key={c._id} aria-label={c.displayName} className="p-4">
              {editing?.id === c._id ? (
                <form
                  className="grid gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    patch(c._id, { displayName: editing.displayName.trim(), ...(editing.description.trim() && { description: editing.description.trim() }), ...(editing.sortOrder !== '' && { sortOrder: Number(editing.sortOrder) }) }, () => setEditing(null));
                  }}
                >
                  <label className="grid gap-1">
                    <span className="text-caption font-medium text-ink-muted">Name</span>
                    <input className={box} value={editing.displayName} maxLength={60} onChange={(e) => setEditing({ ...editing, displayName: e.target.value })} />
                  </label>
                  <label className="grid gap-1">
                    <span className="text-caption font-medium text-ink-muted">Description</span>
                    <textarea className={`${box} h-20 py-2`} value={editing.description} maxLength={500} onChange={(e) => setEditing({ ...editing, description: e.target.value })} />
                  </label>
                  <label className="grid gap-1">
                    <span className="text-caption font-medium text-ink-muted">Place in the list (1 is first)</span>
                    <input className={`${box} w-28 font-mono`} type="number" min={0} max={9999} value={editing.sortOrder} onChange={(e) => setEditing({ ...editing, sortOrder: e.target.value })} />
                  </label>
                  <div className="flex gap-2">
                    <button type="submit" className="btn btn-primary btn-sm" disabled={busy || editing.displayName.trim().length < 2}>
                      Save
                    </button>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium text-ink">{c.displayName}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-caption text-ink-muted">
                      {c.waiting ? (
                        <span className="rounded-sm bg-warn/15 px-1.5 py-0.5 text-warn-ink">New{c.suggestedBy ? `, added by ${c.suggestedBy}` : ''}: show it?</span>
                      ) : c.isActive ? (
                        <span className="rounded-sm bg-ok/15 px-1.5 py-0.5 text-ok-ink">Public</span>
                      ) : (
                        <span className="rounded-sm bg-surface-300 px-1.5 py-0.5">Hidden</span>
                      )}
                      <span>
                        <span className="font-mono">{c.technicians}</span> {c.technicians === 1 ? 'person offers' : 'people offer'} it
                      </span>
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {!c.isActive && (
                      <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => patch(c._id, { isActive: true })}>
                        Show
                      </button>
                    )}
                    {(c.isActive || c.waiting) && (
                      <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => patch(c._id, { isActive: false })}>
                        {c.waiting ? 'Keep hidden' : 'Hide'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => setEditing({ id: c._id, displayName: c.displayName, description: c.description || '', sortOrder: c.sortOrder == null ? '' : String(c.sortOrder) })}
                    >
                      Edit
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

export default CategoriesPanel;
