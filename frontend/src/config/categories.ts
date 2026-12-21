/**
 * What to show until the live list arrives. The real list comes from the
 * database and admins manage it (Admin → Services). A copy of
 * backend/src/config/categories.js: tests/categories.test.js fails if they differ.
 */
export interface CategoryOption {
  value: string;
  label: string;
}

export const STARTER_CATEGORIES: CategoryOption[] = [
  { value: 'electrical', label: 'Electrical' },
  { value: 'plumbing', label: 'Plumbing' },
  { value: 'cctv-security', label: 'CCTV & Security' },
  { value: 'networking-wifi', label: 'Networking & Wi-Fi' },
  { value: 'computer-laptop-repair', label: 'Computer & Laptop Repair' },
  { value: 'phone-repair', label: 'Phone Repair' },
  { value: 'tv-home-theatre', label: 'TV Mounting & Home Theatre' },
  { value: 'solar-installation', label: 'Solar Installation' },
  { value: 'appliance-repair', label: 'Appliance Repair' },
  { value: 'smart-home', label: 'Smart Home' },
  { value: 'carpentry', label: 'Carpentry' },
  { value: 'masonry', label: 'Masonry' },
  { value: 'painting', label: 'Painting' },
  { value: 'hvac', label: 'AC & Refrigeration' },
  { value: 'welding', label: 'Welding' },
  { value: 'other', label: 'Something else' },
];
