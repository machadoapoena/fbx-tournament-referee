import type { PlayerOutcome } from '../lib/matchOutcomes';

export function PlayerOutcomeTag({
  outcome,
  compact = false,
}: {
  outcome: PlayerOutcome;
  compact?: boolean;
}) {
  const styles: Record<PlayerOutcome, string> = {
    VITORIA: 'bg-green-600 border-green-600 text-white',
    DERROTA: 'bg-red-600 border-red-600 text-white',
    EMPATE: 'bg-orange-600 border-orange-600 text-white',
  };

  const labels: Record<PlayerOutcome, string> = {
    VITORIA: 'Vitória',
    DERROTA: 'Derrota',
    EMPATE: 'Empate',
  };

  const shortLabels: Record<PlayerOutcome, string> = {
    VITORIA: 'V',
    DERROTA: 'D',
    EMPATE: 'E',
  };

  return (
    <span
      title={labels[outcome]}
      aria-label={labels[outcome]}
      className={
        compact
          ? `inline-flex items-center justify-center w-5 h-5 text-[11px] font-bold leading-none rounded border shrink-0 ${styles[outcome]}`
          : `inline-flex items-center px-2 py-0.5 text-[11px] font-semibold leading-tight rounded border ${styles[outcome]}`
      }
    >
      {compact ? shortLabels[outcome] : labels[outcome]}
    </span>
  );
}
