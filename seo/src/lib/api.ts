const API_BASE = process.env.API_URL || 'https://dumuwaks.co.ke';

export async function fetchAPI<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
    next: { revalidate: 300 }, // Cache for 5 minutes
  });

  if (!res.ok) {
    throw new Error(`API error: ${res.status}`);
  }

  return res.json();
}

export async function getPublicStats() {
  try {
    return await fetchAPI<{
      success: boolean;
      data: {
        totalCustomers: number;
        totalTechnicians: number;
        activeTechnicians: number;
        totalBookings: number;
        averageRating: number;
        totalReviews: number;
      };
    }>('/api/v1/public/stats');
  } catch {
    return null;
  }
}

/** Reviews from completed bookings: first name and town only. */
export interface PublicReview {
  _id: string;
  rating: number;
  text: string;
  customer: { firstName: string; location?: { city?: string } };
  booking?: { serviceCategory?: string };
  createdAt: string;
}

export async function getPublicReviews(limit = 6) {
  try {
    const res = await fetchAPI<{ success: boolean; data: { reviews: PublicReview[] } }>(`/api/v1/public/reviews?limit=${limit}&minRating=4`);
    return res.data?.reviews || [];
  } catch {
    return null;
  }
}

/** A provider as the public directory shows them: town and county only. */
export interface PublicProvider {
  _id: string;
  firstName: string;
  lastName: string;
  providerTitle?: string;
  businessName?: string;
  profilePicture?: string;
  bio?: string;
  skills?: { name?: string; category?: string }[];
  location?: { city?: string; county?: string };
  verification?: { isVerified: boolean };
  isAvailableNow?: boolean;
  publicStats?: { jobsCompleted: number; reviews: number; averageRating: number };
}

export async function getPublicTechnicians(params?: { serviceCategory?: string; location?: string; limit?: number; page?: number }) {
  try {
    const searchParams = new URLSearchParams();
    if (params?.serviceCategory) searchParams.set('serviceCategory', params.serviceCategory);
    if (params?.location) searchParams.set('location', params.location);
    if (params?.limit) searchParams.set('limit', params.limit.toString());
    if (params?.page) searchParams.set('page', params.page.toString());
    const res = await fetchAPI<{ success: boolean; data: { technicians: PublicProvider[]; pages: number } }>(`/api/v1/public/technicians?${searchParams.toString()}`);
    return res.data;
  } catch {
    return null;
  }
}

export async function getServiceCategories() {
  try {
    return await fetchAPI<{
      success: boolean;
      data: Array<{
        _id: string;
        name: string;
        slug: string;
        description: string;
        icon?: string;
        serviceCount?: number;
      }>;
    }>('/api/v1/services/categories');
  } catch {
    return null;
  }
}

export async function getPopularServices() {
  try {
    return await fetchAPI<{
      success: boolean;
      data: Array<{
        _id: string;
        name: string;
        category: string;
        description: string;
        basePrice: number;
      }>;
    }>('/api/v1/services/popular');
  } catch {
    return null;
  }
}
