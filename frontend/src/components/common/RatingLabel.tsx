import React from 'react';
import { Star } from 'lucide-react';
import { clsx } from 'clsx';

/** Stars only when customers have left reviews. Takes { average, count } or a bare average. */
const RatingLabel: React.FC<{ rating?: { average?: number; count?: number } | number | null; className?: string }> = ({ rating, className }) => {
  const average = typeof rating === 'number' ? rating : rating?.average ?? 0;
  const count = typeof rating === 'number' ? undefined : rating?.count ?? 0;
  if (!average || count === 0) return <span className={clsx('text-ink-muted', className)}>New on DumuWaks</span>;
  return (
    <span className={clsx('inline-flex items-center gap-1 text-ink', className)}>
      <Star className="h-4 w-4 fill-current text-lumen-ink" aria-hidden="true" />
      <span className="font-mono">{average.toFixed(1)}</span>
      {count !== undefined && <span className="text-ink-muted">({count === 1 ? '1 review' : `${count} reviews`})</span>}
    </span>
  );
};

export default RatingLabel;
