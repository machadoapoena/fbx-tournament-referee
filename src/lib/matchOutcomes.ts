import type { MatchRecord } from '../types/chessArbiter';

export function isNonPlayableMatch(match: Pick<
  MatchRecord,
  'whitePlayerName' | 'blackPlayerName' | 'chessResultsResult' | 'submittedResult'
>): boolean {
  const white = (match.whitePlayerName || '').trim().toLowerCase();
  const black = (match.blackPlayerName || '').trim().toLowerCase();
  const cr = (match.chessResultsResult || '').trim().toLowerCase();
  const sub = (match.submittedResult || '').trim().toLowerCase();

  return (
    white === 'bye' ||
    black === 'bye' ||
    white.includes('not paired') ||
    black.includes('not paired') ||
    cr === 'bye' ||
    cr.includes('not paired') ||
    sub === 'bye'
  );
}

export type PlayerOutcome = 'VITORIA' | 'DERROTA' | 'EMPATE';

export function getPlayerOutcomes(result?: string | null): {
  white: PlayerOutcome | null;
  black: PlayerOutcome | null;
} {
  const raw = (result || '').trim().toLowerCase();
  if (
    !raw ||
    raw === 'bye' ||
    raw === 'não iniciada' ||
    raw === 'nao iniciada' ||
    raw.includes('not paired')
  ) {
    return { white: null, black: null };
  }

  if (
    raw.includes('duplo wo') ||
    raw === '0 - 0' ||
    raw === '0-0' ||
    raw === '- - -' ||
    raw === '---'
  ) {
    return { white: 'DERROTA', black: 'DERROTA' };
  }

  if (
    raw.includes('½') ||
    raw.includes('1/2') ||
    raw.includes('0.5') ||
    raw.includes('0,5')
  ) {
    return { white: 'EMPATE', black: 'EMPATE' };
  }

  if (
    raw.includes('1 - 0') ||
    raw.includes('1-0') ||
    raw.includes('1:0') ||
    raw.startsWith('+')
  ) {
    return { white: 'VITORIA', black: 'DERROTA' };
  }

  if (
    raw.includes('0 - 1') ||
    raw.includes('0-1') ||
    raw.includes('0:1') ||
    raw.endsWith('+')
  ) {
    return { white: 'DERROTA', black: 'VITORIA' };
  }

  return { white: null, black: null };
}
