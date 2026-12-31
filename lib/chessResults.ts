import * as cheerio from 'cheerio';

const ALLOWED_HOST_REGEX = /^([a-z0-9-]+\.)?chess-results\.com$/i;
const CACHE_TTL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 9000;

export interface ImportedPlayer {
  startNumber: number;
  title: string;
  name: string;
  fideId: string;
  federation: string;
  rating: number;
  nationalRating: number;
  category: string;
}

export interface ImportedRoundLink {
  roundNumber: number;
  label: string;
  url: string;
}

export interface ImportedTournamentData {
  tournament: {
    name: string;
    chessResultsUrl: string;
    location: string;
    startDate: string;
    endDate: string;
    chiefArbiterName: string;
    organizer: string;
    timeControl: string;
    roundsCount: number;
    playersCount: number;
  };
  players: ImportedPlayer[];
  rounds: ImportedRoundLink[];
  cached: boolean;
  fetchedAt: string;
}

export interface ImportedPairingRow {
  boardNumber: number;
  whiteStartNumber: number;
  whiteTitle: string;
  whiteName: string;
  whiteRating: number;
  blackStartNumber: number;
  blackTitle: string;
  blackName: string;
  blackRating: number;
  chessResultsResult: string;
}

export interface ImportedPairingsData {
  tournamentName: string;
  roundNumber: number;
  roundInfo: string;
  chessResultsUrl: string;
  rounds: ImportedRoundLink[];
  pairings: ImportedPairingRow[];
  cached: boolean;
  fetchedAt: string;
}

export interface ImportedStandingTiebreak {
  label: string;
  value: string;
}

export interface ImportedStandingRow {
  rank: number;
  startNumber: number;
  title: string;
  name: string;
  federation: string;
  rating: number;
  points: string;
  pointsNum: number;
  category?: string;
  gender?: string;
  clubOrCity?: string;
  tiebreaks: ImportedStandingTiebreak[];
}

export interface ImportedStandingsData {
  tournamentName: string;
  roundNumber: number;
  heading: string;
  chessResultsUrl: string;
  tiebreakLabels: string[];
  standings: ImportedStandingRow[];
  cached: boolean;
  fetchedAt: string;
}

export interface ImportedPlayerCardRound {
  roundNumber: number;
  boardNumber: number;
  opponentStartNumber: number;
  opponentTitle: string;
  opponentName: string;
  opponentRating: number;
  opponentNationalRating: number;
  opponentFederation: string;
  opponentClub: string;
  opponentPoints: string;
  color: 'white' | 'black' | null;
  result: string;
  pgnUrl?: string;
}

export interface ImportedPlayerCardData {
  startNumber: number;
  name: string;
  title: string;
  rank: number;
  points: string;
  ratingInternational: number;
  ratingNational: number;
  performanceRating: number;
  fideRatingDelta: number | null;
  fideRatingDeltaText: string;
  nationalRatingDelta: number | null;
  nationalRatingDeltaText: string;
  federation: string;
  clubOrCity: string;
  fideId: string;
  identNumber: string;
  yearOfBirth: string;
  chessResultsUrl: string;
  rounds: ImportedPlayerCardRound[];
  cached: boolean;
  fetchedAt: string;
}

export interface ApiHandlerResult<T = unknown> {
  status: number;
  body: T;
}

const importCache = new Map<string, { expiresAt: number; data: Omit<ImportedTournamentData, 'cached'> }>();
const pairingsCache = new Map<string, { expiresAt: number; data: Omit<ImportedPairingsData, 'cached'> }>();
const standingsCache = new Map<string, { expiresAt: number; data: Omit<ImportedStandingsData, 'cached'> }>();
const playerCardCache = new Map<
  string,
  { expiresAt: number; data: Omit<ImportedPlayerCardData, 'cached'> }
>();

function normalizeSpaces(value: string): string {
  return value.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeNameKey(value: string): string {
  return normalizeSpaces(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function isBotNoticeHeading(text: string): boolean {
  return /reduce the server load|search engines|older than 5 days/i.test(text);
}

function extractSectionHeading($: cheerio.CheerioAPI): string {
  const h3 = normalizeSpaces($('h3').first().text());
  if (h3 && !isBotNoticeHeading(h3)) return h3;
  const secondH2 = normalizeSpaces($('h2').eq(1).text());
  if (secondH2 && !isBotNoticeHeading(secondH2)) return secondH2;
  return '';
}

async function resolveTournamentStartNumbers(
  canonicalUrl: string,
  fetchUrl: string,
): Promise<Map<string, Array<{ startNumber: number; rating: number }>>> {
  const lookup = new Map<string, Array<{ startNumber: number; rating: number }>>();
  const addPlayers = (players: ImportedPlayer[]) => {
    for (const p of players) {
      if (!p.startNumber || !p.name) continue;
      const key = normalizeNameKey(p.name);
      if (!key) continue;
      const list = lookup.get(key) ?? [];
      list.push({ startNumber: p.startNumber, rating: p.rating || p.nationalRating || 0 });
      lookup.set(key, list);
    }
  };

  const cached = importCache.get(canonicalUrl);
  if (cached && cached.expiresAt > Date.now()) {
    addPlayers(cached.data.players);
    return lookup;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(fetchUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; ChessArbiter/1.0)',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
      },
    });
    if (!response.ok) return lookup;
    const html = await response.text();
    const parsed = parseChessResultsHtml(html, canonicalUrl, new URL(fetchUrl).origin);
    if (importCache.size >= 30) {
      const oldestKey = importCache.keys().next().value;
      if (oldestKey) importCache.delete(oldestKey);
    }
    importCache.set(canonicalUrl, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      data: parsed,
    });
    addPlayers(parsed.players);
  } catch {
    // Non-fatal: return empty lookup so callers still return pairings/standings
  } finally {
    clearTimeout(timeoutId);
  }

  return lookup;
}

function matchStartNumberFromLookup(
  lookup: Map<string, Array<{ startNumber: number; rating: number }>>,
  playerName: string,
  rating: number,
): number {
  const key = normalizeNameKey(playerName);
  if (!key || key === 'bye') return 0;
  const candidates = lookup.get(key);
  if (!candidates || candidates.length === 0) return 0;
  if (candidates.length === 1) return candidates[0].startNumber;
  if (rating > 0) {
    const exactRtg = candidates.find((c) => c.rating === rating);
    if (exactRtg) return exactRtg.startNumber;
  }
  return 0;
}

function parseChessResultsDateRange(raw: string): { startDate: string; endDate: string } {
  const cleaned = normalizeSpaces(raw);
  const matches = cleaned.match(/\d{4}[\/.-]\d{2}[\/.-]\d{2}/g);
  if (!matches || matches.length === 0) {
    return { startDate: '', endDate: '' };
  }
  const formatIso = (d: string) => d.replace(/[\/.]/g, '-');
  const startDate = formatIso(matches[0]);
  const endDate = matches.length > 1 ? formatIso(matches[matches.length - 1]) : startDate;
  return { startDate, endDate };
}

function validateAndNormalizeChessResultsUrl(rawUrl: string): { canonicalUrl: string; fetchUrl: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('URL inválida. Informe o link completo do torneio no Chess-Results (ex.: https://s1.chess-results.com/tnr1538416.aspx?lan=1).');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Protocolo inválido. Utilize um endereço HTTP ou HTTPS do Chess-Results.');
  }

  if (!ALLOWED_HOST_REGEX.test(parsed.hostname)) {
    throw new Error('Domínio não permitido. Por segurança, somente links oficiais do domínio chess-results.com são aceitos.');
  }

  if (!/tnr\d+\.aspx/i.test(parsed.pathname)) {
    throw new Error('O link informado não parece apontar para uma página de torneio (tnrXXXX.aspx) do Chess-Results.');
  }

  const canonical = new URL(`https://${parsed.hostname}${parsed.pathname}`);
  const lan = parsed.searchParams.get('lan') || '1';
  canonical.searchParams.set('lan', lan);

  const fetchUrlObj = new URL(canonical.toString());
  fetchUrlObj.searchParams.set('art', '0');
  fetchUrlObj.searchParams.set('turdet', 'YES');
  fetchUrlObj.searchParams.set('zeilen', '99999');

  return {
    canonicalUrl: canonical.toString(),
    fetchUrl: fetchUrlObj.toString(),
  };
}

function parseInteger(raw: string): number {
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return 0;
  const parsed = parseInt(digits, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function extractRoundLinks($: cheerio.CheerioAPI, origin: string): ImportedRoundLink[] {
  const roundMap = new Map<number, ImportedRoundLink>();
  $('a[href*="art=2"][href*="rd="]').each((_, el) => {
    const href = $(el).attr('href') || '';
    const match = href.match(/rd=(\d+)/i);
    if (match) {
      const roundNumber = parseInt(match[1], 10);
      if (Number.isFinite(roundNumber) && roundNumber > 0 && !roundMap.has(roundNumber)) {
        const resolvedUrl = href.startsWith('http') ? href : new URL(href, origin).toString();
        roundMap.set(roundNumber, {
          roundNumber,
          label: normalizeSpaces($(el).text()) || `Rodada ${roundNumber}`,
          url: resolvedUrl,
        });
      }
    }
  });
  return Array.from(roundMap.values()).sort((a, b) => a.roundNumber - b.roundNumber);
}

function parseChessResultsHtml(html: string, canonicalUrl: string, hostOrigin: string): Omit<ImportedTournamentData, 'cached'> {
  const $ = cheerio.load(html);

  const rawTitle = normalizeSpaces($('h2').first().text());
  if (!rawTitle || /not found|ungültig|error/i.test(rawTitle)) {
    throw new Error('Não foi possível localizar os dados do torneio nesta página do Chess-Results. Verifique o link ou utilize a importação via Excel.');
  }

  const metadataMap = new Map<string, string>();
  $('table tr').each((_, tr) => {
    const cells = $(tr).children('td, th');
    if (cells.length === 2) {
      const key = normalizeSpaces($(cells[0]).text()).toLowerCase();
      const val = normalizeSpaces($(cells[1]).text());
      if (key && val && !metadataMap.has(key)) {
        metadataMap.set(key, val);
      }
    }
  });

  const findMeta = (candidates: string[]): string => {
    for (const [key, val] of metadataMap.entries()) {
      if (candidates.some((c) => key.startsWith(c) || key.includes(c))) {
        return val;
      }
    }
    return '';
  };

  const location = findMeta(['location', 'local', 'ort', 'venue']);
  const organizer = findMeta(['organizer', 'organizador', 'veranstalter']);
  const rawChiefArbiter = findMeta(['chief arbiter', 'árbitro principal', 'hauptschiedsrichter']);
  const chiefArbiterName = rawChiefArbiter.replace(/^\[\d+\]\s*/, '').trim();
  const timeControl = findMeta(['time control', 'ritmo', 'bedenkzeit']);
  const rawDate = findMeta(['date', 'data', 'datum']);
  const { startDate, endDate } = parseChessResultsDateRange(rawDate);
  const rawRounds = findMeta(['number of rounds', 'número de rodadas', 'rundenanzahl']);
  let roundsCount = parseInteger(rawRounds);

  const rounds = extractRoundLinks($, hostOrigin);
  if (roundsCount === 0 && rounds.length > 0) {
    roundsCount = rounds[rounds.length - 1].roundNumber;
  }

  const players: ImportedPlayer[] = [];
  const mainTable = $('table.CRs1').first();
  if (mainTable.length > 0) {
    const rows = mainTable.find('tr');
    const headers = $(rows[0])
      .children('th, td')
      .map((_, cell) => normalizeSpaces($(cell).text()).toLowerCase())
      .get();

    const idxNo = headers.findIndex((h) => h === 'no.' || h === 'nr' || h === 'snr');
    const idxName = headers.findIndex((h) => h === 'name' || h === 'nome' || h === 'spieler');
    const idxFide = headers.findIndex((h) => h.includes('fideid') || h.includes('fide-id') || h === 'id');
    const idxFed = headers.findIndex((h) => h === 'fed' || h === 'land');
    const idxRtgI = headers.findIndex((h) => h === 'rtgi' || h === 'rtg' || h === 'elo' || h === 'fide rtg');
    const idxRtgN = headers.findIndex((h) => h === 'rtgn' || h === 'nat. rtg' || h === 'rtg nat');
    const idxTyp = headers.findIndex((h) => h === 'typ' || h === 'cat' || h === 'kategorie');

    const idxTitle = idxName > 0 && headers[idxName - 1] === '' ? idxName - 1 : -1;

    rows.slice(1).each((rowIndex, tr) => {
      const cols = $(tr)
        .children('td, th')
        .map((_, cell) => normalizeSpaces($(cell).text()))
        .get();

      if (cols.length < 3) return;
      const name = idxName >= 0 ? cols[idxName] || '' : cols[2] || '';
      if (!name) return;

      const startNumber = idxNo >= 0 ? parseInteger(cols[idxNo] || '') || rowIndex + 1 : rowIndex + 1;
      const title = idxTitle >= 0 ? cols[idxTitle] || '' : '';
      const rawFideId = idxFide >= 0 ? (cols[idxFide] || '').replace(/[^\d]/g, '') : '';
      const federation = idxFed >= 0 ? (cols[idxFed] || '').slice(0, 10) : '';
      const rating = idxRtgI >= 0 ? Math.min(4000, parseInteger(cols[idxRtgI] || '')) : 0;
      const nationalRating = idxRtgN >= 0 ? Math.min(4000, parseInteger(cols[idxRtgN] || '')) : 0;
      const category = idxTyp >= 0 ? (cols[idxTyp] || '').slice(0, 32) : '';

      players.push({
        startNumber,
        title: title.slice(0, 16),
        name: name.slice(0, 160),
        fideId: rawFideId.slice(0, 24),
        federation,
        rating,
        nationalRating,
        category,
      });
    });
  }

  return {
    tournament: {
      name: rawTitle.slice(0, 200),
      chessResultsUrl: canonicalUrl.slice(0, 500),
      location: location.slice(0, 160),
      startDate,
      endDate,
      chiefArbiterName: chiefArbiterName.slice(0, 120),
      organizer: organizer.slice(0, 160),
      timeControl: timeControl.slice(0, 120),
      roundsCount: Math.min(50, roundsCount),
      playersCount: players.length,
    },
    players,
    rounds,
    fetchedAt: new Date().toISOString(),
  };
}

export function parseJsonBody(rawBody: unknown): Record<string, unknown> {
  if (!rawBody) return {};
  if (typeof rawBody === 'string') {
    try {
      const parsed = JSON.parse(rawBody);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  if (Buffer.isBuffer(rawBody)) {
    try {
      const parsed = JSON.parse(rawBody.toString('utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  if (typeof rawBody === 'object' && !Array.isArray(rawBody)) {
    return rawBody as Record<string, unknown>;
  }
  return {};
}

export function getHealthPayload() {
  return { status: 'ok', service: 'chess-arbiter' };
}

export async function handleChessResultsImport(body: Record<string, unknown>): Promise<ApiHandlerResult> {
  const rawUrl = typeof body.url === 'string' ? body.url : '';
  const bypassCache = Boolean(body.forceRefresh);

  let normalized: { canonicalUrl: string; fetchUrl: string };
  try {
    normalized = validateAndNormalizeChessResultsUrl(rawUrl);
  } catch (err) {
    return {
      status: 400,
      body: {
        error: err instanceof Error ? err.message : 'URL do Chess-Results inválida.',
        fallbackHint: 'Você pode importar os dados manualmente ou enviando a planilha Excel (.xlsx) exportada do Chess-Results / Swiss-Manager.',
      },
    };
  }

  const cachedEntry = importCache.get(normalized.fetchUrl);
  if (!bypassCache && cachedEntry && cachedEntry.expiresAt > Date.now()) {
    return { status: 200, body: { ...cachedEntry.data, cached: true } };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(normalized.fetchUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; ChessArbiter/1.0)',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
      },
    });

    if (!response.ok) {
      return {
        status: 502,
        body: {
          error: `O servidor do Chess-Results respondeu com status HTTP ${response.status}.`,
          fallbackHint: 'Caso o torneio esteja temporariamente indisponível ou bloqueado, utilize a importação por arquivo Excel (.xlsx).',
        },
      };
    }

    const html = await response.text();
    const parsedOrigin = new URL(normalized.fetchUrl).origin;
    const extracted = parseChessResultsHtml(html, normalized.canonicalUrl, parsedOrigin);

    if (importCache.size >= 50) {
      const oldestKey = importCache.keys().next().value;
      if (oldestKey) importCache.delete(oldestKey);
    }
    importCache.set(normalized.fetchUrl, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      data: extracted,
    });

    return { status: 200, body: { ...extracted, cached: false } };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    return {
      status: isTimeout ? 504 : 502,
      body: {
        error: isTimeout
          ? 'Tempo limite excedido ao consultar o Chess-Results (9s).'
          : err instanceof Error
            ? err.message
            : 'Falha de comunicação com o servidor do Chess-Results.',
        fallbackHint: 'Utilize a importação por arquivo Excel (.xlsx) como alternativa imediata.',
      },
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function handleChessResultsPairings(body: Record<string, unknown>): Promise<ApiHandlerResult> {
  const rawUrl = typeof body.url === 'string' ? body.url : '';
  const requestedRound =
    typeof body.roundNumber === 'number' && Number.isFinite(body.roundNumber)
      ? Math.max(1, Math.min(50, Math.round(body.roundNumber)))
      : undefined;
  const bypassCache = Boolean(body.forceRefresh);

  let normalized: { canonicalUrl: string; fetchUrl: string };
  try {
    normalized = validateAndNormalizeChessResultsUrl(rawUrl);
  } catch (err) {
    return {
      status: 400,
      body: {
        error: err instanceof Error ? err.message : 'URL do Chess-Results inválida.',
        fallbackHint: 'Você pode importar o emparceiramento via planilha Excel (.xlsx) como alternativa.',
      },
    };
  }

  const roundTarget = requestedRound ?? 1;
  const pairingsUrlObj = new URL(normalized.canonicalUrl);
  pairingsUrlObj.searchParams.set('art', '2');
  pairingsUrlObj.searchParams.set('rd', String(roundTarget));
  pairingsUrlObj.searchParams.set('turdet', 'YES');
  pairingsUrlObj.searchParams.set('zeilen', '99999');
  const pairingsFetchUrl = pairingsUrlObj.toString();

  const cachedEntry = pairingsCache.get(pairingsFetchUrl);
  if (!bypassCache && cachedEntry && cachedEntry.expiresAt > Date.now()) {
    return { status: 200, body: { ...cachedEntry.data, cached: true } };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(pairingsFetchUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; ChessArbiter/1.0)',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
      },
    });

    if (!response.ok) {
      return {
        status: 502,
        body: {
          error: `O servidor do Chess-Results respondeu com status HTTP ${response.status}.`,
          fallbackHint: 'Tente novamente em instantes ou importe o emparceiramento via Excel (.xlsx).',
        },
      };
    }

    const html = await response.text();
    const $ = cheerio.load(html);
    const parsedOrigin = new URL(pairingsFetchUrl).origin;

    const tournamentTitle = normalizeSpaces($('h2').first().text());
    if (!tournamentTitle || /not found|ungültig|error/i.test(tournamentTitle)) {
      return {
        status: 422,
        body: {
          error: 'Não foi possível localizar o emparceiramento para este torneio/rodada no Chess-Results.',
          fallbackHint: 'Verifique se a rodada já foi publicada ou utilize a importação via Excel (.xlsx).',
        },
      };
    }

    const rounds = extractRoundLinks($, parsedOrigin);
    const roundInfo = extractSectionHeading($);
    const mainTable = $('table.CRs1').first();

    const pairings: ImportedPairingRow[] = [];

    if (mainTable.length > 0) {
      const rows = mainTable.find('tr');
      const headers = $(rows[0])
        .children('th, td')
        .map((_, cell) => normalizeSpaces($(cell).text()).toLowerCase())
        .get();

      const isSnoHeader = (h: string) =>
        h === 'no.' || h === 'sno' || h === 'nr' || h === 'snr' || h === 'stnr';

      const idxBoard = headers.findIndex((h) => h === 'bo.' || h === 'br.' || h === 'mesa' || h === 'board');
      const idxWhite = headers.findIndex((h) => h === 'white' || h === 'brancas' || h === 'weiß');
      const idxBlack = headers.findIndex((h) => h === 'black' || h === 'negras' || h === 'pretas' || h === 'schwarz');
      const idxResult = headers.findIndex((h) => h === 'result' || h === 'resultado' || h === 'ergebnis' || h === 'res.');

      const idxWhiteTitle = idxWhite > 0 && headers[idxWhite - 1] === '' ? idxWhite - 1 : -1;
      const idxBlackTitle = idxBlack > 0 && headers[idxBlack - 1] === '' ? idxBlack - 1 : -1;
      const idxWhiteRtg = idxWhite >= 0 && headers[idxWhite + 1]?.includes('rtg') ? idxWhite + 1 : -1;
      const idxBlackRtg = idxBlack >= 0 && headers[idxBlack + 1]?.includes('rtg') ? idxBlack + 1 : -1;

      const idxWhiteSno = headers.findIndex((h, i) => isSnoHeader(h) && idxWhite >= 0 && i < idxWhite);
      const idxBlackSno = headers.findIndex(
        (h, i) => isSnoHeader(h) && idxResult >= 0 && i > idxResult && i !== idxWhiteSno,
      );

      const cleanPlayerName = (rawName: string) =>
        normalizeSpaces(rawName.replace(/\s*\*\)\s*$/, '').replace(/\s*\([^)]*bye[^)]*\)/i, ''));

      const extractSnr = (tr: Parameters<typeof $>[0], colIdx: number): number => {
        if (colIdx < 0) return 0;
        const href = $(tr).children('td, th').eq(colIdx).find('a[href*="snr="]').attr('href') || '';
        const match = href.match(/snr=(\d+)/i);
        return match ? parseInt(match[1], 10) || 0 : 0;
      };

      rows.slice(1).each((rowIndex, tr) => {
        const cols = $(tr)
          .children('td, th')
          .map((_, cell) => normalizeSpaces($(cell).text()))
          .get();
        if (cols.length < 4) return;

        const boardNumber =
          idxBoard >= 0 ? parseInteger(cols[idxBoard] || '') || rowIndex + 1 : rowIndex + 1;
        const rawWhite = idxWhite >= 0 ? cols[idxWhite] || '' : '';
        const rawBlack = idxBlack >= 0 ? cols[idxBlack] || '' : '';

        if (!rawWhite && !rawBlack) return;

        const whiteName = cleanPlayerName(rawWhite || 'BYE').slice(0, 160);
        const blackName = cleanPlayerName(rawBlack || 'BYE').slice(0, 160);

        const whiteStartNumber =
          extractSnr(tr, idxWhite) || (idxWhiteSno >= 0 ? parseInteger(cols[idxWhiteSno] || '') : 0);
        const blackStartNumber =
          extractSnr(tr, idxBlack) || (idxBlackSno >= 0 ? parseInteger(cols[idxBlackSno] || '') : 0);

        const whiteTitle = idxWhiteTitle >= 0 ? (cols[idxWhiteTitle] || '').slice(0, 16) : '';
        const blackTitle = idxBlackTitle >= 0 ? (cols[idxBlackTitle] || '').slice(0, 16) : '';

        const whiteRating = idxWhiteRtg >= 0 ? Math.min(4000, parseInteger(cols[idxWhiteRtg] || '')) : 0;
        const blackRating = idxBlackRtg >= 0 ? Math.min(4000, parseInteger(cols[idxBlackRtg] || '')) : 0;

        const rawResult = idxResult >= 0 ? cols[idxResult] || '' : '';
        const chessResultsResult = rawResult.replace(/0\.5/g, '½').slice(0, 32);

        pairings.push({
          boardNumber,
          whiteStartNumber,
          whiteTitle,
          whiteName,
          whiteRating,
          blackStartNumber,
          blackTitle,
          blackName,
          blackRating,
          chessResultsResult,
        });
      });
    }

    const needsSnoEnrichment = pairings.some(
      (p) =>
        (p.whiteStartNumber === 0 && normalizeNameKey(p.whiteName) !== 'bye') ||
        (p.blackStartNumber === 0 && normalizeNameKey(p.blackName) !== 'bye'),
    );
    if (needsSnoEnrichment) {
      const startNumberLookup = await resolveTournamentStartNumbers(
        normalized.canonicalUrl,
        normalized.fetchUrl,
      );
      if (startNumberLookup.size > 0) {
        for (const p of pairings) {
          if (p.whiteStartNumber === 0) {
            p.whiteStartNumber = matchStartNumberFromLookup(startNumberLookup, p.whiteName, p.whiteRating);
          }
          if (p.blackStartNumber === 0) {
            p.blackStartNumber = matchStartNumberFromLookup(startNumberLookup, p.blackName, p.blackRating);
          }
        }
      }
    }

    const payload: Omit<ImportedPairingsData, 'cached'> = {
      tournamentName: tournamentTitle,
      roundNumber: roundTarget,
      roundInfo,
      chessResultsUrl: pairingsFetchUrl,
      rounds,
      pairings,
      fetchedAt: new Date().toISOString(),
    };

    if (pairingsCache.size >= 50) {
      const oldestKey = pairingsCache.keys().next().value;
      if (oldestKey) pairingsCache.delete(oldestKey);
    }
    pairingsCache.set(pairingsFetchUrl, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      data: payload,
    });

    return { status: 200, body: { ...payload, cached: false } };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    return {
      status: isTimeout ? 504 : 502,
      body: {
        error: isTimeout
          ? 'Tempo limite excedido ao consultar emparceiramentos no Chess-Results (9s).'
          : err instanceof Error
            ? err.message
            : 'Falha de comunicação com o Chess-Results.',
        fallbackHint: 'Utilize a importação por arquivo Excel (.xlsx) como alternativa.',
      },
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

function parsePointsNumber(raw: string): number {
  const normalized = raw.replace(/½/g, '.5').replace(/,/g, '.').replace(/[^\d.]/g, '');
  const val = parseFloat(normalized);
  return Number.isFinite(val) ? val : 0;
}

function extractStandingsFromPage($: cheerio.CheerioAPI): {
  tournamentTitle: string;
  heading: string;
  tiebreakLabels: string[];
  standings: ImportedStandingRow[];
} {
  const tournamentTitle = normalizeSpaces($('h2').first().text());
  const heading = extractSectionHeading($);
  const mainTable = $('table.CRs1').first();

  if (mainTable.length === 0) {
    return { tournamentTitle, heading, tiebreakLabels: [], standings: [] };
  }

  const rows = mainTable.find('tr');
  if (rows.length < 2) {
    return { tournamentTitle, heading, tiebreakLabels: [], standings: [] };
  }

  const rawHeaders = $(rows[0])
    .children('th, td')
    .map((_, cell) => normalizeSpaces($(cell).text()))
    .get();
  const headersLower = rawHeaders.map((h) => h.toLowerCase());

  const idxRank = headersLower.findIndex(
    (h) => h === 'rk.' || h === 'rk' || h === 'pos.' || h === 'pos' || h === 'rg.' || h === 'col.' || h === 'place' || h === 'platz',
  );
  const idxSno = headersLower.findIndex(
    (h) => h === 'sno' || h === 'no.' || h === 'nr' || h === 'snr' || h === 'stnr',
  );
  const idxName = headersLower.findIndex(
    (h) => h === 'name' || h === 'nome' || h === 'spieler' || h === 'jugador',
  );
  const idxFed = headersLower.findIndex((h) => h === 'fed' || h === 'land');
  const idxRtg = headersLower.findIndex(
    (h) => h === 'rtg' || h === 'rtgi' || h === 'eloi' || h === 'elo' || h === 'fide rtg',
  );
  const idxPts = headersLower.findIndex(
    (h) => h === 'pts.' || h === 'pts' || h === 'pt.' || h === 'pkt' || h === 'pontos' || h === 'p.',
  );
  const idxTyp = headersLower.findIndex(
    (h) =>
      h === 'typ' ||
      h === 'cat' ||
      h === 'cat.' ||
      h === 'categoria' ||
      h === 'kategorie' ||
      h === 'gr',
  );
  const idxSex = headersLower.findIndex(
    (h) => h === 'sex' || h === 'sexo' || h === 'geschlecht' || h === 'f/m',
  );
  const idxClub = headersLower.findIndex(
    (h) =>
      h === 'club/city' ||
      h === 'clube/cidade' ||
      h === 'verein/ort' ||
      h === 'club' ||
      h === 'clube' ||
      h === 'city' ||
      h === 'cidade',
  );

  if (idxName < 0 || idxPts < 0) {
    return { tournamentTitle, heading, tiebreakLabels: [], standings: [] };
  }

  const idxTitle = idxName > 0 && headersLower[idxName - 1] === '' ? idxName - 1 : -1;

  // Columns after Pts. are tiebreaks (cap at 5 so TV/table layout remains scannable)
  const tiebreakIndices: Array<{ index: number; label: string }> = [];
  for (let i = idxPts + 1; i < rawHeaders.length && tiebreakIndices.length < 5; i += 1) {
    const label = rawHeaders[i];
    if (!label) continue;
    tiebreakIndices.push({ index: i, label });
  }

  const standings: ImportedStandingRow[] = [];

  const extractSnrFromCell = (tr: Parameters<typeof $>[0], colIdx: number): number => {
    if (colIdx < 0) return 0;
    const href = $(tr).children('td, th').eq(colIdx).find('a[href*="snr="]').attr('href') || '';
    const match = href.match(/snr=(\d+)/i);
    return match ? parseInt(match[1], 10) || 0 : 0;
  };

  rows.slice(1).each((rowIndex, tr) => {
    const cols = $(tr)
      .children('td, th')
      .map((_, cell) => normalizeSpaces($(cell).text()))
      .get();
    if (cols.length <= idxPts) return;

    const name = (cols[idxName] || '').slice(0, 160);
    if (!name) return;

    const rank = idxRank >= 0 ? parseInteger(cols[idxRank] || '') || rowIndex + 1 : rowIndex + 1;
    const startNumber =
      (idxSno >= 0 ? parseInteger(cols[idxSno] || '') : 0) ||
      extractSnrFromCell(tr, idxName);
    const title = idxTitle >= 0 ? (cols[idxTitle] || '').slice(0, 16) : '';
    const federation = idxFed >= 0 ? (cols[idxFed] || '').slice(0, 10) : '';
    const rating = idxRtg >= 0 ? Math.min(4000, parseInteger(cols[idxRtg] || '')) : 0;
    const rawPts = cols[idxPts] || '0';
    const points = rawPts.replace(/0\.5/g, '½').replace(/,5/g, ',5').slice(0, 16);
    const pointsNum = parsePointsNumber(rawPts);
    const category = idxTyp >= 0 ? (cols[idxTyp] || '').slice(0, 24) : '';
    const rawSex = idxSex >= 0 ? (cols[idxSex] || '').trim() : '';
    const gender = /^(w|f|fem|female|feminino)$/i.test(rawSex) ? 'F' : '';
    const clubOrCity = idxClub >= 0 ? (cols[idxClub] || '').slice(0, 60) : '';

    const tiebreaks: ImportedStandingTiebreak[] = tiebreakIndices.map(({ index, label }) => ({
      label,
      value: (cols[index] || '—').slice(0, 24),
    }));

    standings.push({
      rank,
      startNumber,
      title,
      name,
      federation,
      rating,
      points,
      pointsNum,
      ...(category ? { category } : {}),
      ...(gender ? { gender } : {}),
      ...(clubOrCity ? { clubOrCity } : {}),
      tiebreaks,
    });
  });

  return {
    tournamentTitle,
    heading,
    tiebreakLabels: tiebreakIndices.map((t) => t.label),
    standings,
  };
}

export async function handleChessResultsStandings(body: Record<string, unknown>): Promise<ApiHandlerResult> {
  const rawUrl = typeof body.url === 'string' ? body.url : '';
  const requestedRound =
    typeof body.roundNumber === 'number' && Number.isFinite(body.roundNumber)
      ? Math.max(1, Math.min(50, Math.round(body.roundNumber)))
      : undefined;
  const bypassCache = Boolean(body.forceRefresh);

  let normalized: { canonicalUrl: string; fetchUrl: string };
  try {
    normalized = validateAndNormalizeChessResultsUrl(rawUrl);
  } catch (err) {
    return {
      status: 400,
      body: {
        error: err instanceof Error ? err.message : 'URL do Chess-Results inválida.',
      },
    };
  }

  const roundTarget = requestedRound ?? 1;
  const cacheKey = `${normalized.canonicalUrl}#rd=${roundTarget}`;

  const cachedEntry = standingsCache.get(cacheKey);
  if (!bypassCache && cachedEntry && cachedEntry.expiresAt > Date.now()) {
    return { status: 200, body: { ...cachedEntry.data, cached: true } };
  }

  const fetchStandingsPage = async (art: '4' | '1', rd?: number) => {
    const urlObj = new URL(normalized.canonicalUrl);
    urlObj.searchParams.set('art', art);
    if (rd !== undefined) {
      urlObj.searchParams.set('rd', String(rd));
    }
    urlObj.searchParams.set('turdet', 'YES');
    urlObj.searchParams.set('zeilen', '99999');
    const targetUrl = urlObj.toString();

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(targetUrl, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; ChessArbiter/1.0)',
          'Accept': 'text/html,application/xhtml+xml',
          'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
        },
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const html = await response.text();
      const $ = cheerio.load(html);
      return {
        targetUrl,
        ...extractStandingsFromPage($),
      };
    } finally {
      clearTimeout(timeoutId);
    }
  };

  try {
    // Prefer art=1 (official Ranking after round N -> includes SNo, Rating, Fed, Pts, Tiebreaks)
    let result = await fetchStandingsPage('1', roundTarget);

    // Fallback to current/final overview art=1 (also includes SNo and Rating) when round N isn't published or archived rd=N is gated
    if (result.standings.length === 0) {
      result = await fetchStandingsPage('1');
    }

    // Last-resort fallback to crosstable art=4 if art=1 is unavailable
    if (result.standings.length === 0) {
      result = await fetchStandingsPage('4', roundTarget);
    }

    if (result.standings.some((row) => row.startNumber === 0)) {
      const startNumberLookup = await resolveTournamentStartNumbers(
        normalized.canonicalUrl,
        normalized.fetchUrl,
      );
      if (startNumberLookup.size > 0) {
        for (const row of result.standings) {
          if (row.startNumber === 0) {
            row.startNumber = matchStartNumberFromLookup(startNumberLookup, row.name, row.rating);
          }
        }
      }
    }

    if (!result.tournamentTitle || /not found|ungültig|error/i.test(result.tournamentTitle)) {
      return {
        status: 422,
        body: {
          error: 'Não foi possível localizar a classificação deste torneio no Chess-Results.',
        },
      };
    }

    const payload: Omit<ImportedStandingsData, 'cached'> = {
      tournamentName: result.tournamentTitle,
      roundNumber: roundTarget,
      heading: result.heading || `Classificação · Rodada ${roundTarget}`,
      chessResultsUrl: result.targetUrl,
      tiebreakLabels: result.tiebreakLabels,
      standings: result.standings,
      fetchedAt: new Date().toISOString(),
    };

    if (standingsCache.size >= 50) {
      const oldestKey = standingsCache.keys().next().value;
      if (oldestKey) standingsCache.delete(oldestKey);
    }
    standingsCache.set(cacheKey, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      data: payload,
    });

    return { status: 200, body: { ...payload, cached: false } };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    return {
      status: isTimeout ? 504 : 502,
      body: {
        error: isTimeout
          ? 'Tempo limite excedido ao consultar classificação no Chess-Results (9s).'
          : err instanceof Error
            ? `Falha ao consultar Chess-Results: ${err.message}`
            : 'Falha de comunicação com o Chess-Results.',
      },
    };
  }
}

function parseSignedDecimal(raw: string): number | null {
  const cleaned = normalizeSpaces(raw).replace(/,/g, '.').replace(/[^\d.+-]/g, '');
  if (!cleaned || cleaned === '+' || cleaned === '-') return null;
  const val = parseFloat(cleaned);
  return Number.isFinite(val) ? val : null;
}

function formatSignedDelta(value: number | null, fallbackRaw: string): string {
  if (value === null) return normalizeSpaces(fallbackRaw);
  const absFormatted = Number.isInteger(value)
    ? String(Math.abs(value))
    : Math.abs(value).toFixed(1).replace('.', ',');
  if (value > 0) return `+${absFormatted}`;
  if (value < 0) return `-${absFormatted}`;
  return '0';
}

function extractPlayerCardFromPage(
  $: cheerio.CheerioAPI,
  origin: string,
  fallbackStartNumber: number,
  targetUrl: string,
): Omit<ImportedPlayerCardData, 'cached' | 'fetchedAt'> | null {
  const tables = $('table.CRs1');
  if (tables.length === 0) return null;

  // Table 0: 2-column player metadata card
  const metaMap = new Map<string, string>();
  const infoTable = tables.eq(0);
  infoTable.find('> tbody > tr, > tr').each((_, tr) => {
    const cells = $(tr).children('td, th');
    if (cells.length >= 2) {
      const key = normalizeSpaces($(cells[0]).text()).toLowerCase();
      const val = normalizeSpaces($(cells[1]).text());
      if (key && !metaMap.has(key)) {
        metaMap.set(key, val);
      }
    }
  });

  const readMeta = (keys: string[]): string => {
    for (const k of keys) {
      const direct = metaMap.get(k);
      if (direct !== undefined) return direct;
    }
    for (const [key, val] of metaMap.entries()) {
      if (keys.some((k) => key.includes(k))) return val;
    }
    return '';
  };

  const name = readMeta(['name', 'nome', 'spieler', 'jugador']).slice(0, 160);
  if (!name) return null;

  const title = readMeta(['title', 'título', 'titulo', 'titel']).slice(0, 16);
  const startNumber =
    parseInteger(readMeta(['starting rank', 'ranking inicial', 'startrang', 'no.'])) ||
    fallbackStartNumber;
  const ratingInternational = Math.min(
    4000,
    parseInteger(
      readMeta(['rating international', 'elo internacional', 'fide rating', 'rtgi']),
    ),
  );
  const ratingNational = Math.min(
    4000,
    parseInteger(readMeta(['rating national', 'elo nacional', 'rtgn'])),
  );
  const performanceRating = Math.min(
    4000,
    parseInteger(readMeta(['performance rating', 'performance', 'leistung'])),
  );

  const rawFideDelta = readMeta(['fide rtg +/-', 'fide-rtg +/-', 'elo fide +/-', 'rtg +/-']);
  const fideRatingDelta = parseSignedDecimal(rawFideDelta);
  const fideRatingDeltaText =
    fideRatingDelta !== null ? formatSignedDelta(fideRatingDelta, rawFideDelta) : '';

  const rawNatDelta = readMeta(['nat. rtg +/-', 'national rtg +/-', 'elo nacional +/-']);
  const nationalRatingDelta = parseSignedDecimal(rawNatDelta);
  const nationalRatingDeltaText =
    nationalRatingDelta !== null ? formatSignedDelta(nationalRatingDelta, rawNatDelta) : '';

  const rawPoints = readMeta(['points', 'pontos', 'punkte', 'pts']);
  const points = rawPoints.replace(/0\.5/g, '½').slice(0, 16);
  const rank = parseInteger(readMeta(['rank', 'lugar', 'rang', 'colocação', 'pos']));
  const federation = readMeta(['federation', 'federação', 'federacao', 'fed', 'land']).slice(0, 10);
  const clubOrCity = readMeta(['club/city', 'clube/cidade', 'verein/ort', 'club']).slice(0, 80);
  const fideId = readMeta(['fide-id', 'número fide', 'numero fide', 'fide id'])
    .replace(/[^\d]/g, '')
    .slice(0, 20);
  const identNumber = readMeta(['ident-number', 'número nacional', 'numero nacional', 'ident'])
    .replace(/[^\dA-Za-z-]/g, '')
    .slice(0, 24);
  const yearOfBirth = readMeta(['year of birth', 'ano de nascimento', 'geburtsjahr'])
    .replace(/[^\d]/g, '')
    .slice(0, 4);

  // Table 1: round-by-round schedule & results
  const rounds: ImportedPlayerCardRound[] = [];
  if (tables.length >= 2) {
    const scheduleTable = tables.eq(1);
    const scheduleRows = scheduleTable.find('> tbody > tr, > tr');
    if (scheduleRows.length >= 2) {
      const headers = $(scheduleRows[0])
        .children('th, td')
        .map((_, cell) => normalizeSpaces($(cell).text()).toLowerCase())
        .get();

      const idxRd = headers.findIndex((h) => h === 'rd.' || h === 'rd' || h === 'rod.');
      const idxBo = headers.findIndex(
        (h) => h === 'bo.' || h === 'bo' || h === 'tab.' || h === 'br.' || h === 'mesa',
      );
      const idxSno = headers.findIndex(
        (h) => h === 'sno' || h === 'nº.inic.' || h === 'no.' || h === 'nr' || h === 'snr',
      );
      const idxName = headers.findIndex(
        (h) => h === 'name' || h === 'nome' || h === 'spieler' || h === 'jugador',
      );
      const idxRtgI = headers.findIndex(
        (h) => h === 'rtgi' || h === 'eloi' || h === 'rtg' || h === 'elo',
      );
      const idxRtgN = headers.findIndex((h) => h === 'rtgn' || h === 'elon');
      const idxFed = headers.findIndex((h) => h === 'fed' || h === 'land');
      const idxClub = headers.findIndex(
        (h) => h === 'club/city' || h === 'clube/cidade' || h === 'verein/ort',
      );
      const idxPts = headers.findIndex(
        (h) => h === 'pts.' || h === 'pts' || h === 'pkt' || h === 'pontos',
      );
      const idxRes = headers.findIndex(
        (h) => h === 'res.' || h === 'res' || h === 'erg.' || h === 'result',
      );
      const idxTitle = idxName > 0 && headers[idxName - 1] === '' ? idxName - 1 : -1;

      scheduleRows.slice(1).each((rowIndex, tr) => {
        const directCells = $(tr).children('td, th');
        if (directCells.length < 4) return;
        const cols = directCells.map((_, cell) => normalizeSpaces($(cell).text())).get();

        const roundNumber =
          idxRd >= 0 ? parseInteger(cols[idxRd] || '') || rowIndex + 1 : rowIndex + 1;
        const boardNumber = idxBo >= 0 ? parseInteger(cols[idxBo] || '') : 0;
        const opponentStartNumber = idxSno >= 0 ? parseInteger(cols[idxSno] || '') : 0;
        const opponentTitle = idxTitle >= 0 ? (cols[idxTitle] || '').slice(0, 16) : '';
        const opponentName = idxName >= 0 ? (cols[idxName] || '').slice(0, 160) : '';
        const opponentRating =
          idxRtgI >= 0 ? Math.min(4000, parseInteger(cols[idxRtgI] || '')) : 0;
        const opponentNationalRating =
          idxRtgN >= 0 ? Math.min(4000, parseInteger(cols[idxRtgN] || '')) : 0;
        const opponentFederation = idxFed >= 0 ? (cols[idxFed] || '').slice(0, 10) : '';
        const opponentClub = idxClub >= 0 ? (cols[idxClub] || '').slice(0, 60) : '';
        const opponentPoints =
          idxPts >= 0 ? (cols[idxPts] || '').replace(/0\.5/g, '½').slice(0, 16) : '';

        const resCell = idxRes >= 0 ? directCells.eq(idxRes) : null;
        const colorClass = resCell
          ? resCell.find('div[class*="Farbe"]').attr('class') || ''
          : $(tr).find('div[class*="Farbe"]').attr('class') || '';
        let color: 'white' | 'black' | null = null;
        if (/farbew/i.test(colorClass)) color = 'white';
        else if (/farbes/i.test(colorClass)) color = 'black';

        const rawRes = idxRes >= 0 ? cols[idxRes] || '' : '';
        const result = rawRes.replace(/0\.5/g, '½').replace(/1\/2/g, '½').slice(0, 16);

        const pgnHref =
          $(tr).find('a[href*="art=36"], a[href*="PartieSuche"]').first().attr('href') || '';
        let pgnUrl: string | undefined;
        if (pgnHref) {
          try {
            pgnUrl = pgnHref.startsWith('http') ? pgnHref : new URL(pgnHref, origin).toString();
          } catch {
            pgnUrl = undefined;
          }
        }

        if (!opponentName && !result) return;

        rounds.push({
          roundNumber,
          boardNumber,
          opponentStartNumber,
          opponentTitle,
          opponentName,
          opponentRating,
          opponentNationalRating,
          opponentFederation,
          opponentClub,
          opponentPoints,
          color,
          result,
          ...(pgnUrl ? { pgnUrl } : {}),
        });
      });
    }
  }

  return {
    startNumber,
    name,
    title,
    rank,
    points,
    ratingInternational,
    ratingNational,
    performanceRating,
    fideRatingDelta,
    fideRatingDeltaText,
    nationalRatingDelta,
    nationalRatingDeltaText,
    federation,
    clubOrCity,
    fideId,
    identNumber,
    yearOfBirth,
    chessResultsUrl: targetUrl,
    rounds,
  };
}

export async function handleChessResultsPlayerCard(
  body: Record<string, unknown>,
): Promise<ApiHandlerResult> {
  const rawUrl = typeof body.url === 'string' ? body.url : '';
  const requestedStartNumber =
    typeof body.startNumber === 'number' && Number.isFinite(body.startNumber)
      ? Math.round(body.startNumber)
      : typeof body.startNumber === 'string'
        ? parseInteger(body.startNumber)
        : 0;
  const playerName = typeof body.playerName === 'string' ? body.playerName.trim() : '';
  const playerRating =
    typeof body.rating === 'number' && Number.isFinite(body.rating) ? Math.round(body.rating) : 0;
  const bypassCache = Boolean(body.forceRefresh);

  let normalized: { canonicalUrl: string; fetchUrl: string };
  try {
    normalized = validateAndNormalizeChessResultsUrl(rawUrl);
  } catch (err) {
    return {
      status: 400,
      body: {
        error: err instanceof Error ? err.message : 'URL do Chess-Results inválida.',
      },
    };
  }

  let startNumber = requestedStartNumber > 0 && requestedStartNumber <= 5000 ? requestedStartNumber : 0;

  if (startNumber === 0 && playerName) {
    const lookup = await resolveTournamentStartNumbers(normalized.canonicalUrl, normalized.fetchUrl);
    startNumber = matchStartNumberFromLookup(lookup, playerName, playerRating);
  }

  if (startNumber <= 0) {
    return {
      status: 400,
      body: {
        error: 'Informe o número inicial (SNo) ou nome válido do jogador para consultar a ficha no Chess-Results.',
      },
    };
  }

  const cacheKey = `${normalized.canonicalUrl}#snr=${startNumber}`;
  const cachedEntry = playerCardCache.get(cacheKey);
  if (!bypassCache && cachedEntry && cachedEntry.expiresAt > Date.now()) {
    return { status: 200, body: { ...cachedEntry.data, cached: true } };
  }

  const urlObj = new URL(normalized.canonicalUrl);
  urlObj.searchParams.set('lan', '1');
  urlObj.searchParams.set('art', '9');
  urlObj.searchParams.set('snr', String(startNumber));
  urlObj.searchParams.set('turdet', 'YES');
  const targetUrl = urlObj.toString();

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(targetUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; ChessArbiter/1.0)',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9,pt-BR;q=0.8',
      },
    });
    if (!response.ok) {
      return {
        status: 502,
        body: { error: `Chess-Results respondeu com HTTP ${response.status}.` },
      };
    }

    const html = await response.text();
    const $ = cheerio.load(html);
    const extracted = extractPlayerCardFromPage($, urlObj.origin, startNumber, targetUrl);

    if (!extracted) {
      return {
        status: 404,
        body: { error: 'Ficha do jogador não encontrada no Chess-Results.' },
      };
    }

    const payload: Omit<ImportedPlayerCardData, 'cached'> = {
      ...extracted,
      fetchedAt: new Date().toISOString(),
    };

    if (playerCardCache.size >= 150) {
      const oldestKey = playerCardCache.keys().next().value;
      if (oldestKey) playerCardCache.delete(oldestKey);
    }
    playerCardCache.set(cacheKey, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      data: payload,
    });

    return { status: 200, body: { ...payload, cached: false } };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    return {
      status: isTimeout ? 504 : 502,
      body: {
        error: isTimeout
          ? 'Tempo limite excedido ao consultar ficha do jogador no Chess-Results (9s).'
          : err instanceof Error
            ? `Falha ao consultar Chess-Results: ${err.message}`
            : 'Falha de comunicação com o Chess-Results.',
      },
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
