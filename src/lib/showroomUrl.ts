export type ShowroomViewTab = 'BOARDS' | 'STANDINGS';

export interface ShowroomUrlConfig {
  tournamentId: string;
  roundNumber?: number;
  tab?: ShowroomViewTab;
}

export interface BuildShowroomUrlOptions {
  roundNumber?: number;
  tab?: ShowroomViewTab;
}

function parseRoundParam(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) return undefined;
  return parsed;
}

function parseTabParam(raw: string | null): ShowroomViewTab | undefined {
  if (!raw) return undefined;
  const normalized = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (
    normalized === 'classificacao' ||
    normalized === 'standings' ||
    normalized === 'ranking'
  ) {
    return 'STANDINGS';
  }
  if (normalized === 'mesas' || normalized === 'boards' || normalized === 'partidas') {
    return 'BOARDS';
  }
  return undefined;
}

export function getInitialShowroomConfig(): ShowroomUrlConfig {
  if (typeof window === 'undefined') return { tournamentId: '' };
  try {
    const params = new URLSearchParams(window.location.search);
    const tournamentId = (params.get('showroom') || params.get('torneio') || '').trim();
    const roundNumber = parseRoundParam(params.get('rodada') || params.get('round'));
    const tab = parseTabParam(params.get('aba') || params.get('tab'));
    return { tournamentId, roundNumber, tab };
  } catch {
    return { tournamentId: '' };
  }
}

export function getInitialShowroomTournamentId(): string {
  return getInitialShowroomConfig().tournamentId;
}

export function clearShowroomUrlParam(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    const keys = ['showroom', 'torneio', 'rodada', 'round', 'aba', 'tab'];
    if (!keys.some((k) => url.searchParams.has(k))) {
      return;
    }
    for (const k of keys) {
      url.searchParams.delete(k);
    }
    const cleanSearch = url.searchParams.toString();
    const nextUrl = `${url.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${url.hash}`;
    window.history.replaceState({}, '', nextUrl);
  } catch {
    // Ignore history API errors in restricted iframe environments
  }
}

export function buildShowroomPublicUrl(
  tournamentId: string,
  options?: BuildShowroomUrlOptions,
): string {
  const params = new URLSearchParams();
  params.set('showroom', tournamentId);
  if (
    typeof options?.roundNumber === 'number' &&
    Number.isInteger(options.roundNumber) &&
    options.roundNumber >= 1 &&
    options.roundNumber <= 50
  ) {
    params.set('rodada', String(options.roundNumber));
  }
  if (options?.tab === 'STANDINGS') {
    params.set('aba', 'classificacao');
  }
  const queryString = params.toString();
  if (typeof window === 'undefined') return `/?${queryString}`;
  return `${window.location.origin}/?${queryString}`;
}
