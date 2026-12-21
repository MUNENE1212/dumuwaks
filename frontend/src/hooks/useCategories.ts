import { useEffect, useState } from 'react';
import { getCategories } from '@/services/service.service';
import { STARTER_CATEGORIES, type CategoryOption } from '@/config/categories';

/**
 * The live list of what people can offer and book. Fetched once per page load
 * and shared; the starter list shows until it arrives, or if it cannot.
 */
let options: CategoryOption[] = STARTER_CATEGORIES;
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();

const load = () => {
  pending ??= getCategories()
    .then((res) => {
      const live = (Array.isArray(res?.data) ? res.data : []).map((c) => ({ value: c.slug, label: c.displayName || c.name }));
      if (live.length) options = live;
      listeners.forEach((tell) => tell());
    })
    .catch(() => {
      pending = null; // try again next time a list is shown
    });
  return pending;
};

/** After an admin changes the list, or a provider adds to it. */
export const refreshCategories = () => {
  pending = null;
  return load();
};

const tidy = (slug: string) => {
  const words = slug.replace(/[-_]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const categoryLabel = (slug?: string): string =>
  slug ? options.find((c) => c.value === slug)?.label ?? STARTER_CATEGORIES.find((c) => c.value === slug)?.label ?? tidy(slug) : '';

export function useCategories() {
  const [, redraw] = useState(0);
  useEffect(() => {
    const tell = () => redraw((n) => n + 1);
    listeners.add(tell);
    load();
    return () => {
      listeners.delete(tell);
    };
  }, []);
  return { options, label: categoryLabel };
}
