import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import ToolsBackdrop from './ToolsBackdrop';

const mockMotion = (reduced: boolean) => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: reduced && query.includes('reduce'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ToolsBackdrop', () => {
  it('is hidden from assistive tech and never takes clicks', () => {
    mockMotion(false);
    render(<ToolsBackdrop />);
    const el = screen.getByTestId('tools-backdrop');
    expect(el).toHaveAttribute('aria-hidden', 'true');
    expect(el.className).toContain('pointer-events-none');
    expect(el.querySelector('svg')).toHaveAttribute('focusable', 'false');
  });

  it('draws the tile once as a pattern with currentColor strokes', () => {
    mockMotion(false);
    const { container } = render(<ToolsBackdrop />);
    const pattern = container.querySelector('pattern');
    expect(pattern).not.toBeNull();
    expect(pattern!.querySelectorAll('g[transform]').length).toBeGreaterThanOrEqual(12);
    expect(pattern!.firstElementChild).toHaveAttribute('stroke', 'currentColor');
    expect(container.querySelector('image')).toBeNull();
  });

  it('drifts on request, and stays still under reduced motion', () => {
    mockMotion(false);
    const { unmount } = render(<ToolsBackdrop drift />);
    expect(screen.getByTestId('tools-backdrop')).toHaveAttribute('data-drift', 'on');
    unmount();

    mockMotion(true);
    render(<ToolsBackdrop drift />);
    const el = screen.getByTestId('tools-backdrop');
    expect(el).toHaveAttribute('data-drift', 'off');
    expect(el.querySelector('.tools-backdrop-drift')).toBeNull();
  });

  it('gives every instance its own pattern id', () => {
    mockMotion(false);
    const { container } = render(
      <>
        <ToolsBackdrop />
        <ToolsBackdrop />
      </>
    );
    const ids = [...container.querySelectorAll('pattern')].map((p) => p.id);
    expect(new Set(ids).size).toBe(2);
  });
});

describe('tools-tile.svg (the art budget)', () => {
  const root = resolve(__dirname, '../../..');
  const publicTile = readFileSync(resolve(root, 'public/art/tools-tile.svg'), 'utf8');
  const bundledTile = readFileSync(resolve(root, 'src/assets/art/tools-tile.svg'), 'utf8');

  it('is under 10 KB gzipped', () => {
    expect(gzipSync(publicTile).length).toBeLessThan(10 * 1024);
  });

  it('is line art only: no fills, no raster, no gradients or filters', () => {
    expect(publicTile).toMatch(/fill="none"/);
    expect(publicTile).not.toMatch(/<image|data:image|<linearGradient|<radialGradient|<filter/);
    expect(publicTile).not.toMatch(/fill="(?!none)/);
  });

  it('strokes at 1.5 px once scaled (stroke-width × glyph scale)', () => {
    const width = Number(publicTile.match(/stroke-width="([\d.]+)"/)![1]);
    const scale = Number(publicTile.match(/scale\(([\d.]+)\)/)![1]);
    expect(width * scale).toBeCloseTo(1.5, 1);
  });

  it('ships the same file the component inlines, with the lucide licence beside it', () => {
    expect(bundledTile).toBe(publicTile);
    const licence = readFileSync(resolve(root, 'public/art/LICENSE-lucide.txt'), 'utf8');
    expect(licence).toMatch(/ISC License/);
  });
});
