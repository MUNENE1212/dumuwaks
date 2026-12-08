import React, { useEffect, useId, useState } from 'react';
import tile from '@/assets/art/tools-tile.svg?raw';

/**
 * The trade-bench backdrop: original line art of the tools DumuWaks fundis
 * use, tiled like a pegboard behind a page's content.
 *
 * - Inlined once as an SVG <pattern> (no raster, no request, no layout
 *   shift; it never competes for LCP).
 * - Decorative: aria-hidden, pointer-events none, absolutely positioned
 *   behind content. The parent must be `relative` (and usually
 *   `overflow-hidden`); content above it should be `relative`.
 * - Strokes use currentColor at ~5% opacity on the night surfaces, with a
 *   faint amber on three tools per tile. Text over it keeps its contrast.
 * - `drift` (hero only) moves it very slowly; never under reduced motion.
 *
 * Do not use it behind data tables, long forms, or the admin/support desks.
 */

const TILE = 480;
/** The tile without its outer <svg> element, for use inside a <pattern>. */
const TILE_INNER = tile.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const TILE_ROOT_ATTRS = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 / 2.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

function usePrefersReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)';
  const get = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? Boolean(window.matchMedia(query)?.matches) : false);
  const [reduced, setReduced] = useState(get);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mql = window.matchMedia(query);
    if (!mql) return undefined;
    const onChange = () => setReduced(mql.matches);
    mql.addEventListener?.('change', onChange);
    return () => mql.removeEventListener?.('change', onChange);
  }, []);
  return reduced;
}

export interface ToolsBackdropProps {
  /** Slow parallax drift; use on the Home hero only. */
  drift?: boolean;
  /** Opacity of the line art. Night surfaces: 0.04–0.06. */
  opacity?: number;
  className?: string;
}

const ToolsBackdrop: React.FC<ToolsBackdropProps> = ({ drift = false, opacity = 0.05, className }) => {
  const id = `tools-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const reduced = usePrefersReducedMotion();
  const moving = drift && !reduced;

  return (
    <div
      aria-hidden="true"
      data-testid="tools-backdrop"
      data-drift={moving ? 'on' : 'off'}
      className={`tools-backdrop pointer-events-none absolute inset-0 select-none overflow-hidden text-ink ${className ?? ''}`}
      style={{ opacity }}
    >
      <svg
        className={moving ? 'tools-backdrop-drift absolute' : 'absolute'}
        style={moving ? { inset: `-${TILE}px 0 0 -${TILE}px`, width: `calc(100% + ${TILE}px)`, height: `calc(100% + ${TILE}px)` } : { inset: 0, width: '100%', height: '100%' }}
        focusable="false"
      >
        <defs>
          <pattern id={id} width={TILE} height={TILE} patternUnits="userSpaceOnUse">
            <g {...TILE_ROOT_ATTRS} dangerouslySetInnerHTML={{ __html: TILE_INNER }} />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${id})`} />
      </svg>
    </div>
  );
};

export default ToolsBackdrop;
