import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { onUpdateReady, startUpdateWatch } from '@/lib/appUpdate';

/**
 * After a deploy: a quiet bar offering the new version, and the next page change
 * loads it in full. Nothing reloads while someone is typing on the page they are on.
 */
const UpdateBanner: React.FC = () => {
  const [ready, setReady] = useState(false);
  const { pathname } = useLocation();
  const firstPath = useRef(pathname);

  useEffect(() => {
    startUpdateWatch();
    return onUpdateReady(() => setReady(true));
  }, []);

  useEffect(() => {
    if (ready && pathname !== firstPath.current) window.location.reload();
    firstPath.current = pathname;
  }, [pathname, ready]);

  if (!ready) return null;
  return (
    <div role="status" className="fixed inset-x-0 bottom-0 z-[60] border-t border-line-strong bg-surface-200 px-4 py-3">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
        <p className="text-body-sm text-ink">A new version of DumuWaks is ready.</p>
        <button type="button" onClick={() => window.location.reload()} className="btn btn-primary btn-sm h-11">
          <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden="true" /> Load it now
        </button>
      </div>
    </div>
  );
};

export default UpdateBanner;
