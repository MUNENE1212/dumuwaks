import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SITE_NAME, SITE_URL, APP_URL, SERVICES } from '@/lib/constants';

/** Next 15+: params arrive as a promise. */
interface Props {
  params: Promise<{ id: string }>;
}

/** The public card (GET /api/v1/users/:id): town and county only, no contact details. */
interface Provider {
  _id: string;
  role: string;
  firstName: string;
  lastName: string;
  providerTitle?: string;
  businessName?: string;
  profilePicture?: string | { url?: string };
  bio?: string;
  skills?: { name?: string; category?: string }[];
  location?: { city?: string; county?: string };
  kyc?: { verified?: boolean };
  rating?: { average?: number; count?: number };
  stats?: { completedBookings?: number; reviews?: { avgRating?: number; totalReviews?: number } };
}

const ID = /^[a-f0-9]{24}$/;

async function getProvider(id: string): Promise<Provider | null> {
  if (!ID.test(id)) return null;
  try {
    const res = await fetch(`${process.env.API_URL || 'https://dumuwaks.co.ke'}/api/v1/users/${id}`, { next: { revalidate: 600 } });
    if (!res.ok) return null;
    const user = (await res.json())?.user as Provider | undefined;
    return user && user.role === 'technician' ? user : null; // customers have no public page
  } catch {
    return null;
  }
}

/** What the provider chose to be called: technician, fundi, service provider, pro, or their own words. */
const titleOf = (p: Provider) => {
  const t = (p.providerTitle || 'service provider').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const pictureOf = (p: Provider) => (typeof p.profilePicture === 'string' ? p.profilePicture : p.profilePicture?.url) || undefined;
const workOf = (p: Provider) => [...new Set((p.skills || []).map((s) => s.name || s.category).filter(Boolean) as string[])];
const nameOf = (p: Provider) => p.businessName || `${p.firstName} ${p.lastName?.charAt(0) || ''}.`.trim();

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const p = await getProvider(id);
  if (!p) return { title: 'Provider not found', robots: { index: false } };
  const name = nameOf(p);
  const work = workOf(p).slice(0, 3).join(', ') || 'home and business services';
  const place = p.location?.city || p.location?.county || 'Kenya';
  const checked = p.kyc?.verified ? 'ID checked by DumuWaks. ' : '';
  return {
    title: `${name}: ${titleOf(p)} for ${work} in ${place}`,
    description: `${name}, ${titleOf(p).toLowerCase()} in ${place}: ${work}. ${checked}Book on ${SITE_NAME}; the price is agreed before work starts.`,
    alternates: { canonical: `${SITE_URL}/technicians/${id}` },
    openGraph: { title: `${name} | ${SITE_NAME}`, url: `${SITE_URL}/technicians/${id}`, images: pictureOf(p) ? [{ url: pictureOf(p)! }] : [] },
  };
}

export default async function TechnicianProfilePage({ params }: Props) {
  const { id } = await params;
  const p = await getProvider(id);
  if (!p) notFound();

  const name = nameOf(p);
  const title = titleOf(p);
  const work = workOf(p);
  const rating = p.stats?.reviews?.avgRating || p.rating?.average || 0;
  const reviews = p.stats?.reviews?.totalReviews || p.rating?.count || 0;
  const jobs = p.stats?.completedBookings || 0;
  const picture = pictureOf(p);
  const known = new Set(SERVICES.map((s) => s.slug));
  const slug = (w: string) => w.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const firstCategory = p.skills?.find((s) => s.category)?.category;
  const book = `${APP_URL}/booking-flow?technician=${id}${firstCategory ? `&category=${encodeURIComponent(firstCategory)}` : ''}&src=seo`;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name,
    description: p.bio || `${title} on ${SITE_NAME}`,
    url: `${SITE_URL}/technicians/${id}`,
    image: picture,
    areaServed: p.location?.city || p.location?.county,
    address: p.location ? { '@type': 'PostalAddress', addressLocality: p.location.city, addressRegion: p.location.county, addressCountry: 'KE' } : undefined,
    knowsAbout: work.length ? work : undefined,
    aggregateRating: rating && reviews ? { '@type': 'AggregateRating', ratingValue: rating.toFixed(1), reviewCount: reviews, bestRating: 5 } : undefined,
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }} />
      <div className="container section">
        <nav className="breadcrumb" aria-label="Breadcrumb">
          <Link href="/">Home</Link>
          <span>/</span>
          <Link href="/services">Services</Link>
          <span>/</span>
          <span>{name}</span>
        </nav>

        <div className="glass-card" style={{ padding: 32 }}>
          <div style={{ display: 'flex', gap: 24, alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <div style={{ width: 96, height: 96, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 36, background: 'rgba(0, 144, 197, 0.15)', color: '#0090C5', flexShrink: 0 }}>
              {picture ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={picture} alt={name} width={96} height={96} style={{ objectFit: 'cover' }} />
              ) : (
                `${p.firstName?.[0] || ''}${p.lastName?.[0] || ''}`
              )}
            </div>
            <div style={{ flex: 1 }}>
              <h1 style={{ fontSize: 28, marginBottom: 4 }}>{name}</h1>
              <p style={{ color: '#0090C5', marginBottom: 12 }}>
                {title}
                {work.length > 0 && ` · ${work.slice(0, 4).join(' · ')}`}
              </p>
              <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', marginBottom: 16, color: '#9BA4B0', fontSize: 14 }}>
                {reviews > 0 && (
                  <span>
                    <span className="stars">{'★'.repeat(Math.round(rating))}</span> {rating.toFixed(1)} ({reviews} review{reviews === 1 ? '' : 's'})
                  </span>
                )}
                {jobs > 0 && <span>{jobs} job{jobs === 1 ? '' : 's'} done through {SITE_NAME}</span>}
                {p.location && <span>{[p.location.city, p.location.county].filter(Boolean).join(', ')}</span>}
                {p.kyc?.verified && <span>ID checked by {SITE_NAME}</span>}
              </div>
              {p.bio && <p style={{ marginBottom: 24, lineHeight: 1.7 }}>{p.bio}</p>}
              <Link href={book} className="btn btn-primary">
                Book {p.firstName}
              </Link>
            </div>
          </div>
        </div>

        {work.length > 0 && (
          <section style={{ marginTop: 32 }}>
            <h2 style={{ marginBottom: 16, fontSize: 22 }}>Work offered</h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {work.map((w) =>
                known.has(slug(w)) ? (
                  <Link key={w} href={`/services/${slug(w)}`} style={{ padding: '8px 16px', border: '1px solid rgba(0, 144, 197, 0.2)', fontSize: 14, color: '#0090C5' }}>
                    {w}
                  </Link>
                ) : (
                  <span key={w} style={{ padding: '8px 16px', border: '1px solid rgba(255,255,255,0.1)', fontSize: 14 }}>
                    {w}
                  </span>
                )
              )}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
