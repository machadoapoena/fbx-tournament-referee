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

export interface ApiHandlerResult<T = unknown> {
  status: number;
  body: T;
}

const importCache = new Map<string, { expiresAt: number; data: Omit<ImportedTournamentData, 'cached'> }>();
const pairingsCache = new Map<string, { expiresAt: number; data: Omit<ImportedPairingsData, 'cached'> }>();
const standingsCache = new Map<string, { expiresAt: number; data: Omit<ImportedStandingsData, 'cached'> }>();

function normalizeSpaces(value: string): string {
  return value.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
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
    const roundInfo = normalizeSpaces($('h3').first().text());
    const mainTable = $('table.CRs1').first();

    const pairings: ImportedPairingRow[] = [];

    if (mainTable.length > 0) {
      const rows = mainTable.find('tr');
      const headers = $(rows[0])
        .children('th, td')
        .map((_, cell) => normalizeSpaces($(cell).text()).toLowerCase())
        .get();

      const idxBoard = headers.findIndex((h) => h === 'bo.' || h === 'br.' || h === 'mesa' || h === 'board');
      const idxWhite = headers.findIndex((h) => h === 'white' || h === 'brancas' || h === 'weiß');
      const idxBlack = headers.findIndex((h) => h === 'black' || h === 'negras' || h === 'pretas' || h === 'schwarz');
      const idxResult = headers.findIndex((h) => h === 'result' || h === 'resultado' || h === 'ergebnis' || h === 'res.');

      const idxWhiteTitle = idxWhite > 0 && headers[idxWhite - 1] === '' ? idxWhite - 1 : -1;
      const idxBlackTitle = idxBlack > 0 && headers[idxBlack - 1] === '' ? idxBlack - 1 : -1;
      const idxWhiteRtg = idxWhite >= 0 && headers[idxWhite + 1]?.includes('rtg') ? idxWhite + 1 : -1;
      const idxBlackRtg = idxBlack >= 0 && headers[idxBlack + 1]?.includes('rtg') ? idxBlack + 1 : -1;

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

        const whiteStartNumber = extractSnr(tr, idxWhite);
        const blackStartNumber = extractSnr(tr, idxBlack);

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
  const heading = normalizeSpaces($('h3').first().text());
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
    (h) => h === 'rtg' || h === 'rtgi' || h === 'elo' || h === 'fide rtg',
  );
  const idxPts = headersLower.findIndex(
    (h) => h === 'pts.' || h === 'pts' || h === 'pt.' || h === 'pkt' || h === 'pontos' || h === 'p.',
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

  rows.slice(1).each((rowIndex, tr) => {
    const cols = $(tr)
      .children('td, th')
      .map((_, cell) => normalizeSpaces($(cell).text()))
      .get();
    if (cols.length <= idxPts) return;

    const name = (cols[idxName] || '').slice(0, 160);
    if (!name) return;

    const rank = idxRank >= 0 ? parseInteger(cols[idxRank] || '') || rowIndex + 1 : rowIndex + 1;
    const startNumber = idxSno >= 0 ? parseInteger(cols[idxSno] || '') : 0;
    const title = idxTitle >= 0 ? (cols[idxTitle] || '').slice(0, 16) : '';
    const federation = idxFed >= 0 ? (cols[idxFed] || '').slice(0, 10) : '';
    const rating = idxRtg >= 0 ? Math.min(4000, parseInteger(cols[idxRtg] || '')) : 0;
    const rawPts = cols[idxPts] || '0';
    const points = rawPts.replace(/0\.5/g, '½').replace(/,5/g, ',5').slice(0, 16);
    const pointsNum = parsePointsNumber(rawPts);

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
    let result = await fetchStandingsPage('4', roundTarget);

    // If roundTarget standings aren't published yet (e.g., round in progress), fallback to current overview art=1
    if (result.standings.length === 0) {
      result = await fetchStandingsPage('1');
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
