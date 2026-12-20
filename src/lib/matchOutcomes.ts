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

export type CanonicalResultKey =
  | '1-0'
  | '0-1'
  | 'DRAW'
  | 'WO_WHITE'
  | 'WO_BLACK'
  | 'DOUBLE_WO';

export function normalizeResultKey(raw?: string | null): CanonicalResultKey | null {
  const cleaned = (raw || '')
    .trim()
    .toLowerCase()
    .replace(/½/g, '0.5')
    .replace(/1\/2/g, '0.5')
    .replace(/0,5/g, '0.5')
    .replace(/\s+/g, '');

  if (
    !cleaned ||
    cleaned === '-' ||
    cleaned === ':' ||
    cleaned === '-:-' ||
    cleaned === '--' ||
    cleaned === '---' ||
    cleaned === '*' ||
    cleaned === '?' ||
    cleaned === 'bye' ||
    cleaned.includes('notpaired') ||
    cleaned === 'nãoiniciada' ||
    cleaned === 'naoiniciada'
  ) {
    return null;
  }

  const normalizedSep = cleaned.replace(/:/g, '-');

  if (normalizedSep === '1-0') return '1-0';
  if (normalizedSep === '0-1') return '0-1';
  if (normalizedSep === '0.5-0.5') return 'DRAW';
  if (
    normalizedSep === '+--' ||
    normalizedSep === '+-0' ||
    normalizedSep === '1k-0k' ||
    normalizedSep === '1-0k' ||
    normalizedSep === 'wo(1-0)'
  ) {
    return 'WO_WHITE';
  }
  if (
    normalizedSep === '--+' ||
    normalizedSep === '0-+' ||
    normalizedSep === '0k-1k' ||
    normalizedSep === '0-1k' ||
    normalizedSep === 'wo(0-1)'
  ) {
    return 'WO_BLACK';
  }
  if (
    normalizedSep === '0-0' ||
    normalizedSep === '0k-0k' ||
    normalizedSep === 'duplowo'
  ) {
    return 'DOUBLE_WO';
  }

  return null;
}

export function hasChessResultsDivergence(
  match: Pick<
    MatchRecord,
    'whitePlayerName' | 'blackPlayerName' | 'chessResultsResult' | 'submittedResult'
  >,
): boolean {
  if (isNonPlayableMatch(match)) return false;
  if (!match.submittedResult || !match.chessResultsResult) return false;
  const subKey = normalizeResultKey(match.submittedResult);
  const crKey = normalizeResultKey(match.chessResultsResult);
  return Boolean(subKey && crKey && subKey !== crKey);
}

