export function getInitialShowroomTournamentId(): string {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    const id = (params.get('showroom') || params.get('torneio') || '').trim();
    return id;
  } catch {
    return '';
  }
}

export function clearShowroomUrlParam(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('showroom') && !url.searchParams.has('torneio')) {
      return;
    }
    url.searchParams.delete('showroom');
    url.searchParams.delete('torneio');
    const cleanSearch = url.searchParams.toString();
    const nextUrl = `${url.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${url.hash}`;
    window.history.replaceState({}, '', nextUrl);
  } catch {
    // Ignore history API errors in restricted iframe environments
  }
}

export function buildShowroomPublicUrl(tournamentId: string): string {
  if (typeof window === 'undefined') return `/?showroom=${encodeURIComponent(tournamentId)}`;
  return `${window.location.origin}/?showroom=${encodeURIComponent(tournamentId)}`;
}
