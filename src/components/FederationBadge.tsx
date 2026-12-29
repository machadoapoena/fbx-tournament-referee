import React, { Suspense, lazy } from 'react';
import { Globe } from 'lucide-react';
import { resolveFederation } from '../lib/federation';

const BrStateFlagCircle = lazy(() => import('./BrStateFlagCircle'));

type BadgeSize = 'xs' | 'sm' | 'md' | 'lg';

interface FederationBadgeProps {
  code?: string | null;
  size?: BadgeSize;
  showCode?: boolean;
  showName?: boolean;
  codeClassName?: string;
  nameClassName?: string;
  className?: string;
}

const SIZE_CLASSES: Record<BadgeSize, string> = {
  xs: 'w-3.5 h-3.5',
  sm: 'w-4 h-4',
  md: 'w-5 h-5',
  lg: 'w-6 h-6',
};

const ICON_SIZE_CLASSES: Record<BadgeSize, string> = {
  xs: 'w-2.5 h-2.5',
  sm: 'w-3 h-3',
  md: 'w-3.5 h-3.5',
  lg: 'w-4 h-4',
};

export function FederationBadge({
  code,
  size = 'sm',
  showCode = true,
  showName = false,
  codeClassName,
  nameClassName,
  className = '',
}: FederationBadgeProps) {
  const resolved = resolveFederation(code);
  if (!resolved) return null;

  const circleSize = SIZE_CLASSES[size];
  const fallbackIconSize = ICON_SIZE_CLASSES[size];

  return (
    <span
      title={resolved.fullLabel}
      aria-label={resolved.fullLabel}
      className={`inline-flex items-center gap-1.5 shrink-0 ${className}`}
    >
      <span
        className={`${circleSize} rounded-full overflow-hidden inline-flex items-center justify-center shrink-0 ring-1 ring-slate-900/15 dark:ring-white/20 bg-slate-100 dark:bg-slate-800`}
      >
        {resolved.kind === 'BR_STATE' && resolved.uf ? (
          <Suspense
            fallback={
              <span className="font-mono text-[8px] font-bold text-slate-600 dark:text-slate-300 leading-none">
                {resolved.uf}
              </span>
            }
          >
            <BrStateFlagCircle uf={resolved.uf} />
          </Suspense>
        ) : resolved.kind === 'COUNTRY' && resolved.flagUrl ? (
          <img
            src={resolved.flagUrl}
            alt={resolved.fullLabel}
            loading="lazy"
            decoding="async"
            className="w-full h-full object-cover rounded-full block"
          />
        ) : resolved.kind === 'FIDE_SPECIAL' ? (
          <span className="w-full h-full bg-[#0F1E36] text-amber-300 inline-flex items-center justify-center">
            <Globe className={fallbackIconSize} />
          </span>
        ) : (
          <span className="font-mono text-[8px] font-bold text-slate-500 dark:text-slate-300 leading-none tracking-tighter">
            {resolved.code.slice(0, 3)}
          </span>
        )}
      </span>

      {showCode && (
        <span
          className={
            codeClassName ||
            'font-mono text-[11px] font-medium text-slate-600 dark:text-slate-300 tabular-nums'
          }
        >
          {resolved.code}
        </span>
      )}

      {showName && (
        <span
          className={
            nameClassName ||
            'text-xs text-slate-600 dark:text-slate-300 truncate max-w-[160px]'
          }
        >
          {resolved.name}
        </span>
      )}
    </span>
  );
}
