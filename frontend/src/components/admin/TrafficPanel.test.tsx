/** TrafficPanel: the admin's view of visits and what they turned into. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@/test/setup';
import TrafficPanel from './TrafficPanel';
import { waRefFromHref } from '@/lib/traffic';

const getTraffic = vi.fn();
vi.mock('@/services/outreach.service', () => ({ getTraffic: (...a: unknown[]) => getTraffic(...a) }));

const day = (d: string, o = {}) => ({ day: d, views: 0, visitors: 0, wa: 0, signups: 0, technicians: 0, bookings: 0, requests: 0, ...o });
const report = {
  days: 30,
  from: '2027-01-10',
  to: '2027-01-11',
  totals: { views: 50, visitors: 20, wa: 4, signups: 2, technicians: 1, bookings: 1, requests: 3 },
  series: [day('2027-01-10', { visitors: 8 }), day('2027-01-11', { visitors: 12, wa: 4 })],
  pages: [{ key: '/services', count: 30 }],
  sources: [{ key: 'google', count: 12 }],
  devices: [{ key: 'mobile', count: 18 }],
  whatsapp: [{ key: 'DW-BOOK-HOME', count: 3 }],
  countingSince: '2027-01-10',
};

describe('TrafficPanel', () => {
  beforeEach(() => getTraffic.mockReset());

  it('shows totals, rates, sources and what people asked for on WhatsApp', async () => {
    getTraffic.mockResolvedValue(report);
    render(<TrafficPanel />);
    await waitFor(() => expect(screen.getByText('20')).toBeInTheDocument());
    expect(getTraffic).toHaveBeenCalledWith(30);
    expect(screen.getByText('20% of visitors')).toBeInTheDocument();
    expect(screen.getByText('google')).toBeInTheDocument();
    expect(screen.getByText('Book a fundi · from home')).toBeInTheDocument();
  });

  it('switches range and has a table view', async () => {
    getTraffic.mockResolvedValue(report);
    render(<TrafficPanel />);
    await waitFor(() => expect(getTraffic).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    await waitFor(() => expect(getTraffic).toHaveBeenLastCalledWith(7));
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(screen.getAllByRole('table').length).toBeGreaterThan(0);
  });

  it('says so when nothing has been counted yet', async () => {
    getTraffic.mockResolvedValue({ ...report, countingSince: null });
    render(<TrafficPanel />);
    await waitFor(() => expect(screen.getByText(/No visits counted yet/)).toBeInTheDocument());
  });
});

describe('waRefFromHref', () => {
  it('reads the last reference from a WhatsApp link only', () => {
    const msg = encodeURIComponent('DumuWaks: I need a fundi (ref DW-BOOK-HOME)');
    expect(waRefFromHref(`https://wa.me/254799954672?text=${msg}`)).toBe('DW-BOOK-HOME');
    expect(waRefFromHref(`https://example.com/?text=${msg}`)).toBeNull();
    expect(waRefFromHref('https://wa.me/254799954672?text=hello')).toBeNull();
  });
});
