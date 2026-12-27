import { MetadataRoute } from 'next';
import { SITE_URL, SERVICES } from '@/lib/constants';
import { getPublicTechnicians } from '@/lib/api';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticPages = [
    {
      url: SITE_URL,
      lastModified: new Date(),
      changeFrequency: 'weekly' as const,
      priority: 1.0,
    },
    {
      url: `${SITE_URL}/services`,
      lastModified: new Date(),
      changeFrequency: 'weekly' as const,
      priority: 0.9,
    },
    {
      url: `${SITE_URL}/about`,
      lastModified: new Date(),
      changeFrequency: 'monthly' as const,
      priority: 0.7,
    },
    {
      url: `${SITE_URL}/faq`,
      lastModified: new Date(),
      changeFrequency: 'monthly' as const,
      priority: 0.8,
    },
    {
      url: `${SITE_URL}/how-it-works`,
      lastModified: new Date(),
      changeFrequency: 'monthly' as const,
      priority: 0.8,
    },
  ];

  // Service category pages
  const servicePages = SERVICES.map((service) => ({
    url: `${SITE_URL}/services/${service.slug}`,
    lastModified: new Date(),
    changeFrequency: 'weekly' as const,
    priority: 0.8,
  }));

  // Every provider the public directory lists, 50 a page
  const technicianPages: MetadataRoute.Sitemap = [];
  for (let page = 1; page <= 40; page += 1) {
    const res = await getPublicTechnicians({ limit: 50, page });
    if (!res) break;
    for (const tech of res.technicians) {
      technicianPages.push({ url: `${SITE_URL}/technicians/${tech._id}`, changeFrequency: 'weekly', priority: 0.6 });
    }
    if (page >= res.pages) break;
  }

  return [...staticPages, ...servicePages, ...technicianPages];
}
