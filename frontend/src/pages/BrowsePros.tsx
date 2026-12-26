import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { MapPin, Search, Star } from 'lucide-react';
import axios from '@/lib/axios';
import { useCategories, categoryLabel } from '@/hooks/useCategories';
import VerifiedBadge from '@/components/common/VerifiedBadge';
import { providerLabel } from '@/lib/providerWords';

/**
 * The public directory: anyone, signed in or not, can see who offers what and
 * where, and open their page. Backed by GET /public/technicians (public fields only).
 */
interface Pro {
  _id: string;
  firstName: string;
  lastName: string;
  providerTitle?: string;
  profilePicture?: string;
  bio?: string;
  businessName?: string;
  skills?: { name: string; category: string }[];
  location?: { city?: string; county?: string };
  verification?: { isVerified: boolean };
  publicStats?: { jobsCompleted: number; reviews: number; averageRating: number };
}

interface Page {
  technicians: Pro[];
  matching: number;
  page: number;
  pages: number;
}

const initials = (p: Pro) => `${p.firstName?.[0] || ''}${p.lastName?.[0] || ''}`.toUpperCase();

const ProCard: React.FC<{ pro: Pro }> = ({ pro }) => {
  const work = Array.from(new Set((pro.skills || []).map((s) => categoryLabel(s.category) || s.name))).slice(0, 3);
  const where = [pro.location?.city, pro.location?.county].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', ');
  const stats = pro.publicStats;
  return (
    <li>
      <Link
        to={`/technicians/${pro._id}`}
        className="flex h-full flex-col gap-3 rounded-md border border-line bg-surface-100 p-5 transition-colors hover:border-line-strong hover:bg-surface-200"
      >
        <div className="flex items-center gap-3">
          {pro.profilePicture ? (
            <img src={pro.profilePicture} alt="" className="h-12 w-12 shrink-0 rounded-sm object-cover" loading="lazy" />
          ) : (
            <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-sm bg-surface-300 font-display font-bold text-ink-muted">
              {initials(pro)}
            </span>
          )}
          <span className="min-w-0">
            <span className="block truncate font-display text-[17px] font-bold text-ink">
              {pro.businessName || `${pro.firstName} ${pro.lastName}`}
            </span>
            <span className="block text-caption text-ink-muted">{providerLabel(pro.providerTitle)}</span>
          </span>
        </div>
        {work.length > 0 && <p className="text-body-sm text-ink">{work.join(' · ')}</p>}
        <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-ink-muted">
          {where && (
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
              {where}
            </span>
          )}
          {stats && stats.reviews > 0 && (
            <span className="inline-flex items-center gap-1 font-mono">
              <Star className="h-3.5 w-3.5" aria-hidden="true" />
              {stats.averageRating.toFixed(1)} ({stats.reviews})
            </span>
          )}
          {stats && stats.jobsCompleted > 0 && <span className="font-mono">{stats.jobsCompleted} jobs done</span>}
          <VerifiedBadge user={pro} />
        </div>
      </Link>
    </li>
  );
};

const BrowsePros: React.FC = () => {
  const { options } = useCategories();
  const [params, setParams] = useSearchParams();
  const category = params.get('category') || '';
  const place = params.get('place') || '';
  const [placeInput, setPlaceInput] = useState(place);
  const [pros, setPros] = useState<Pro[]>([]);
  const [meta, setMeta] = useState<{ matching: number; page: number; pages: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const load = useCallback(
    async (page: number) => {
      setLoading(true);
      setFailed(false);
      try {
        const { data } = await axios.get<{ data: Page }>('/public/technicians', {
          params: { serviceCategory: category || undefined, location: place || undefined, page, limit: 24 },
          quietErrors: true,
        });
        setPros((prev) => (page === 1 ? data.data.technicians : [...prev, ...data.data.technicians]));
        setMeta({ matching: data.data.matching, page: data.data.page, pages: data.data.pages });
      } catch {
        setFailed(true);
      } finally {
        setLoading(false);
      }
    },
    [category, place]
  );

  useEffect(() => {
    load(1);
  }, [load]);

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-10 sm:px-6 sm:py-14">
      <p className="eyebrow">Find a pro</p>
      <h1 className="mt-3 text-title">Fundis, pros and service providers near you</h1>
      <p className="mt-3 max-w-2xl text-body text-ink-muted">
        Anyone with a skill can offer it here. See their work, ratings and whether we checked their ID, then book.
      </p>

      <form
        className="mt-8 flex flex-col gap-3 sm:flex-row"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          set('place', placeInput.trim());
        }}
      >
        <label className="flex-1">
          <span className="sr-only">Kind of work</span>
          <select value={category} onChange={(e) => set('category', e.target.value)} className="input h-11 w-full">
            <option value="">Any kind of work</option>
            {options.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex-1">
          <span className="sr-only">Town or county</span>
          <input
            type="search"
            value={placeInput}
            onChange={(e) => setPlaceInput(e.target.value)}
            placeholder="Town or county, e.g. Kisumu"
            maxLength={80}
            className="input h-11 w-full"
          />
        </label>
        <button type="submit" className="btn btn-primary h-11">
          <Search className="mr-2 h-4 w-4" aria-hidden="true" />
          Search
        </button>
      </form>

      <div className="mt-8" aria-live="polite">
        {failed ? (
          <p className="text-body text-fault-ink">
            Could not load the list.{' '}
            <button type="button" className="underline" onClick={() => load(1)}>
              Try again
            </button>
          </p>
        ) : !loading && pros.length === 0 ? (
          <div className="rounded-md border border-line bg-surface-100 p-6">
            <p className="text-body text-ink">Nobody listed here yet.</p>
            <p className="mt-1 text-body-sm text-ink-muted">
              Try another place or kind of work, or{' '}
              <Link to="/booking-flow" state={category ? { serviceCategory: category } : undefined} className="text-lumen-ink underline">
                tell us what you need
              </Link>{' '}
              and we will find someone.
            </p>
          </div>
        ) : (
          <>
            {meta && <p className="text-caption text-ink-muted"><span className="font-mono">{meta.matching}</span> listed</p>}
            <ul className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {pros.map((p) => (
                <ProCard key={p._id} pro={p} />
              ))}
            </ul>
            {meta && meta.page < meta.pages && (
              <button type="button" className="btn btn-outline mt-6 h-11" disabled={loading} onClick={() => load(meta.page + 1)}>
                {loading ? 'Loading…' : 'Show more'}
              </button>
            )}
          </>
        )}
        {loading && pros.length === 0 && <p className="text-body-sm text-ink-muted">Loading…</p>}
      </div>

      <div className="mt-12 rounded-md border border-line bg-surface-100 p-6">
        <h2 className="text-heading">Do you offer a service?</h2>
        <p className="mt-2 text-body-sm text-ink-muted">
          Plumbing or photography, tutoring or cooking: any skill is welcome. Join free and get your own page to share.
        </p>
        <Link to="/register?role=technician" className="btn btn-primary mt-4 h-11">
          Offer your services
        </Link>
      </div>
    </div>
  );
};

export default BrowsePros;
