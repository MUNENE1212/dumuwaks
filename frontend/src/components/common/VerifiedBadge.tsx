import React from 'react';
import { clsx } from 'clsx';
import { ShieldCheck } from 'lucide-react';

/**
 * Shown only when our staff have checked this technician's ID. Nothing is shown
 * otherwise. The platform never claims all technicians are checked.
 */

interface VerifiableUser {
  verification?: { isVerified?: boolean; verifiedAt?: string | null };
  kyc?: { verified?: boolean };
}

export const isVerifiedTechnician = (user?: unknown): boolean => {
  const u = user as VerifiableUser | null | undefined;
  return Boolean(u?.verification?.isVerified ?? u?.kyc?.verified);
};

// `user` is any technician shape from the API; only `verification` / `kyc.verified` are read
const VerifiedBadge: React.FC<{ user?: unknown; size?: 'sm' | 'md'; className?: string }> = ({
  user,
  size = 'sm',
  className,
}) => {
  if (!isVerifiedTechnician(user)) return null;
  return (
    <span className={clsx('chip bg-ok/10 text-ok-ink', size === 'md' && 'h-7 px-3', className)} title="DumuWaks has checked this technician’s ID">
      <ShieldCheck className={size === 'md' ? 'h-3.5 w-3.5' : 'h-3 w-3'} aria-hidden="true" />
      ID checked
    </span>
  );
};

export default VerifiedBadge;
