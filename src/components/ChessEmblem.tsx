export function ChessEmblem({ className = 'w-7 h-7' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect x="2" y="2" width="28" height="28" rx="6" className="fill-slate-900 dark:fill-slate-100" />
      <path
        d="M11 23H21M12.5 20L13.5 14.5L10.5 12.5L13 8.5L16 10L19 8.5L21.5 12.5L18.5 14.5L19.5 20H12.5Z"
        className="stroke-white dark:stroke-slate-900"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="6.5" r="1" className="fill-amber-400 dark:fill-amber-600" />
    </svg>
  );
}

export function ChessPawnIcon({
  pieceColor,
  className = 'w-5 h-5',
}: {
  pieceColor: 'white' | 'black';
  className?: string;
}) {
  const isWhite = pieceColor === 'white';
  return (
    <svg
      viewBox="0 0 45 45"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label={isWhite ? 'Peças brancas' : 'Peças negras'}
    >
      <title>{isWhite ? 'Brancas' : 'Negras'}</title>
      <path
        d="M22.5 7.5C19.5 7.5 17.1 9.9 17.1 12.9C17.1 14.7 18 16.3 19.3 17.2C17.7 17.7 16.8 18.6 16.8 19.5C16.8 20.3 17.6 20.9 18.8 21.2C18.1 25.5 16.2 29.4 13.4 32.3C11.7 32.8 10.6 34.1 10.6 35.8V37.6C10.6 38.5 11.3 39.2 12.2 39.2H32.8C33.7 39.2 34.4 38.5 34.4 37.6V35.8C34.4 34.1 33.3 32.8 31.6 32.3C28.8 29.4 26.9 25.5 26.2 21.2C27.4 20.9 28.2 20.3 28.2 19.5C28.2 18.6 27.3 17.7 25.7 17.2C27 16.3 27.9 14.7 27.9 12.9C27.9 9.9 25.5 7.5 22.5 7.5Z"
        className={
          isWhite
            ? 'fill-white stroke-slate-800 dark:fill-slate-100 dark:stroke-slate-400'
            : 'fill-slate-900 stroke-slate-950 dark:fill-slate-900 dark:stroke-slate-300'
        }
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M18.6 20.6C21.1 21.3 23.9 21.3 26.4 20.6M13.8 32.5C19.5 33.4 25.5 33.4 31.2 32.5M11.6 35.9H33.4"
        className={
          isWhite
            ? 'stroke-slate-700/55 dark:stroke-slate-500/70'
            : 'stroke-white/45 dark:stroke-slate-300/55'
        }
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ChessBoardIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="2"
        y="2"
        width="20"
        height="20"
        rx="2.5"
        className="fill-white dark:fill-slate-900 stroke-slate-700 dark:stroke-slate-300"
        strokeWidth="1.6"
      />
      {/* Row 0 */}
      <rect x="7.5" y="3" width="4.5" height="4.5" className="fill-slate-800 dark:fill-slate-200" />
      <rect x="16.5" y="3" width="4.5" height="4.5" className="fill-slate-800 dark:fill-slate-200" />
      {/* Row 1 */}
      <rect x="3" y="7.5" width="4.5" height="4.5" className="fill-slate-800 dark:fill-slate-200" />
      <rect x="12" y="7.5" width="4.5" height="4.5" className="fill-slate-800 dark:fill-slate-200" />
      {/* Row 2 */}
      <rect x="7.5" y="12" width="4.5" height="4.5" className="fill-slate-800 dark:fill-slate-200" />
      <rect x="16.5" y="12" width="4.5" height="4.5" className="fill-slate-800 dark:fill-slate-200" />
      {/* Row 3 */}
      <rect x="3" y="16.5" width="4.5" height="4.5" className="fill-slate-800 dark:fill-slate-200" />
      <rect x="12" y="16.5" width="4.5" height="4.5" className="fill-slate-800 dark:fill-slate-200" />
    </svg>
  );
}


