/**
 * Booking links from the WhatsApp assistant:
 * /booking-flow?category=&service=&technician=&area=&src=wa
 * Every value is checked against real data and a bad one is ignored. A link
 * never carries a price, phone or name, and never submits anything.
 */
import { getCategories, getCategoryServices, getCategoryTechnicians } from '@/services/service.service';
import { anyJob } from '@/components/services/ServiceDiscovery';
import { TOWNS, type Town } from '@/config/towns';
import type { Service } from '@/types/service';
import type { AvailableTechnician } from '@/types/booking';

export const LINK_KEYS = ['category', 'service', 'technician', 'area', 'src'] as const;
export const SRC_KEY = 'dumuwaks_booking_src';
const OBJECT_ID = /^[a-f0-9]{24}$/i;
const SLUG = /^[a-z0-9-]{2,60}$/;

export interface LinkFill {
  service?: Service;
  technicians?: AvailableTechnician[];
  technician?: AvailableTechnician;
  town?: Town;
  src?: 'wa';
  /** The first step still missing */
  step: number;
}

export const isBookingLink = (params: URLSearchParams) => LINK_KEYS.some((k) => params.has(k));

export async function readBookingLink(params: URLSearchParams): Promise<LinkFill> {
  const fill: LinkFill = { step: 1 };
  if (params.get('src') === 'wa') fill.src = 'wa';
  const area = (params.get('area') || '').trim().toLowerCase();
  fill.town = TOWNS.find((t) => t.name.toLowerCase() === area);

  const slug = (params.get('category') || '').trim().toLowerCase();
  if (!SLUG.test(slug)) return fill;
  const category = (await getCategories().catch(() => ({ data: [] }))).data.find((c) => c.slug === slug && c.isActive !== false);
  if (!category) return fill;

  const wanted = params.get('service') || '';
  const listed = OBJECT_ID.test(wanted) ? (await getCategoryServices(category._id).catch(() => ({ data: [] as Service[] }))).data : [];
  fill.service = listed.find((s) => s._id === wanted) || anyJob(category);
  fill.technicians = await getCategoryTechnicians(slug).catch(() => []);
  fill.step = 2;

  const who = params.get('technician') || '';
  if (OBJECT_ID.test(who)) {
    fill.technician = fill.technicians.find((t) => t._id === who);
    if (fill.technician) fill.step = 3;
  }
  return fill;
}
