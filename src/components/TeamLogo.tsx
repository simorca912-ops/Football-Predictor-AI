import { useState } from 'react';
import { Shield } from 'lucide-react';

interface TeamLogoProps {
  logo: string | null;
  name: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  accentColor?: string | null;
  fallbackLogo?: string | null;
}

export function TeamLogo({ logo, name, size = 'md', accentColor, fallbackLogo }: TeamLogoProps) {
  const [failed, setFailed] = useState(false);
  const [usingFallback, setUsingFallback] = useState(false);
  const primaryLogo = logo?.trim() || null;
  const backupLogo = fallbackLogo?.trim() || null;
  const displayedLogo = usingFallback && backupLogo ? backupLogo : primaryLogo || backupLogo;

  const dims =
    size === 'xl'
      ? 'w-[76px] h-[76px] sm:w-20 sm:h-20'
      : size === 'lg'
        ? 'w-14 h-14 sm:w-16 sm:h-16'
        : size === 'sm'
        ? 'w-7 h-7'
        : 'w-10 h-10';

  const iconDims =
    size === 'xl' ? 'w-9 h-9' : size === 'lg' ? 'w-7 h-7' : size === 'sm' ? 'w-4 h-4' : 'w-5 h-5';

  if (!displayedLogo || failed) {
    return (
      <div
        className={`${dims} rounded-xl bg-slate-800/90 border border-slate-700/70 flex items-center justify-center shrink-0`}
        aria-hidden="true"
      >
        <Shield
          className={iconDims}
          style={{ color: accentColor || '#10B981' }}
        />
      </div>
    );
  }

  return (
    <div
      className={`${dims} rounded-xl bg-slate-900/70 border border-slate-800 flex items-center justify-center p-1.5 shrink-0`}
    >
      <img
        src={displayedLogo}
        alt={`شعار ${name}`}
        referrerPolicy="no-referrer"
        onError={() => {
          if (!usingFallback && primaryLogo && backupLogo && primaryLogo !== backupLogo) {
            setUsingFallback(true);
          } else {
            setFailed(true);
          }
        }}
        className="w-full h-full object-contain"
        loading="lazy"
      />
    </div>
  );
}
