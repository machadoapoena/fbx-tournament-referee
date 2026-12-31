import fs from 'fs';
import path from 'path';

interface FirebaseRuntimeConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

export interface ShowroomTournamentSummary {
  id: string;
  name: string;
  status: string;
  roundsCount: number;
  chessResultsUrl?: string;
}

export interface ShowroomMatchSummary {
  id: string;
  tournamentId: string;
  roundNumber: number;
  boardNumber: number;
  whiteStartNumber?: number;
  whitePlayerName: string;
  whiteTitle?: string;
  whiteRating?: number;
  whiteFederation?: string;
  blackStartNumber?: number;
  blackPlayerName: string;
  blackTitle?: string;
  blackRating?: number;
  blackFederation?: string;
  submittedResult?: string;
  chessResultsResult?: string;
  status: string;
}

export interface ShowroomApiResult<T = unknown> {
  status: number;
  cacheControl: string;
  body: T;
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const TOURNAMENTS_CACHE_TTL_MS = 60_000;
const MATCHES_CACHE_TTL_MS = 15_000;
const LATEST_ROUND_CACHE_TTL_MS = 20_000;
const PLAYER_HISTORY_CACHE_TTL_MS = 20_000;
const MAX_PLAYER_HISTORY_CACHE_ENTRIES = 200;
const FORCE_REFRESH_MIN_INTERVAL_MS = 1_000;
const FETCH_TIMEOUT_MS = 8_000;

let cachedFirebaseConfig: FirebaseRuntimeConfig | null = null;

function getFirebaseRuntimeConfig(): FirebaseRuntimeConfig {
  if (cachedFirebaseConfig) return cachedFirebaseConfig;

  let fileConfig: Partial<FirebaseRuntimeConfig> = {};
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      fileConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as Partial<FirebaseRuntimeConfig>;
    }
  } catch {
    fileConfig = {};
  }

  cachedFirebaseConfig = {
    projectId: process.env.VITE_FIREBASE_PROJECT_ID || fileConfig.projectId || '',
    apiKey: process.env.VITE_FIREBASE_API_KEY || fileConfig.apiKey || '',
    firestoreDatabaseId:
      process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID ||
      fileConfig.firestoreDatabaseId ||
      '(default)',
  };

  return cachedFirebaseConfig;
}

type FirestoreRestValue = {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  timestampValue?: string;
  nullValue?: null;
  arrayValue?: { values?: FirestoreRestValue[] };
  mapValue?: { fields?: Record<string, FirestoreRestValue> };
};

interface FirestoreRestDocument {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
}

function decodeFirestoreValue(val?: FirestoreRestValue): unknown {
  if (!val) return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return (val.arrayValue?.values || []).map((item) => decodeFirestoreValue(item));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue?.fields || {})) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

function decodeDocumentFields(doc: FirestoreRestDocument): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields || {})) {
    out[k] = decodeFirestoreValue(v);
  }
  const nameParts = (doc.name || '').split('/');
  const docId = nameParts[nameParts.length - 1] || '';
  if (!out.id && docId) {
    out.id = docId;
  }
  return out;
}

async function runFirestoreQuery(
  parentPath: string,
  structuredQuery: Record<string, unknown>,
): Promise<FirestoreRestDocument[]> {
  const cfg = getFirebaseRuntimeConfig();
  if (!cfg.projectId || !cfg.apiKey) {
    throw new Error('Configuração do Firebase indisponível no servidor.');
  }

  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(cfg.firestoreDatabaseId)}/documents`;
  const target = parentPath
    ? `${base}/${parentPath}:runQuery?key=${encodeURIComponent(cfg.apiKey)}`
    : `${base}:runQuery?key=${encodeURIComponent(cfg.apiKey)}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredQuery }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`Firestore REST ${response.status}: ${errText.slice(0, 180)}`);
    }

    const rows = (await response.json()) as Array<{ document?: FirestoreRestDocument }>;
    return rows.map((r) => r.document).filter((d): d is FirestoreRestDocument => Boolean(d));
  } finally {
    clearTimeout(timeout);
  }
}

interface CacheEntry<T> {
  fetchedAt: number;
  expiresAt: number;
  data: T;
}

let tournamentsCache: CacheEntry<ShowroomTournamentSummary[]> | null = null;
let inFlightTournaments: Promise<ShowroomTournamentSummary[]> | null = null;

const matchesCache = new Map<string, CacheEntry<ShowroomMatchSummary[]>>();
const inFlightMatches = new Map<string, Promise<ShowroomMatchSummary[]>>();
const latestRoundCache = new Map<string, CacheEntry<number>>();
const inFlightLatestRound = new Map<string, Promise<number>>();
const playerHistoryCache = new Map<string, CacheEntry<ShowroomMatchSummary[]>>();
const inFlightPlayerHistory = new Map<string, Promise<ShowroomMatchSummary[]>>();

function decodeMatchSummary(
  doc: FirestoreRestDocument,
  fallbackTournamentId: string,
  fallbackRoundNumber = 1,
): ShowroomMatchSummary {
  const decoded = decodeDocumentFields(doc);
  return {
    id: String(decoded.id || ''),
    tournamentId: String(decoded.tournamentId || fallbackTournamentId),
    roundNumber: Number(decoded.roundNumber) || fallbackRoundNumber,
    boardNumber: Number(decoded.boardNumber) || 0,
    ...(typeof decoded.whiteStartNumber === 'number' && decoded.whiteStartNumber >= 1
      ? { whiteStartNumber: decoded.whiteStartNumber }
      : {}),
    whitePlayerName: String(decoded.whitePlayerName || ''),
    ...(typeof decoded.whiteTitle === 'string' && decoded.whiteTitle
      ? { whiteTitle: decoded.whiteTitle }
      : {}),
    ...(typeof decoded.whiteRating === 'number' && decoded.whiteRating > 0
      ? { whiteRating: decoded.whiteRating }
      : {}),
    ...(typeof decoded.whiteFederation === 'string' && decoded.whiteFederation
      ? { whiteFederation: decoded.whiteFederation }
      : {}),
    ...(typeof decoded.blackStartNumber === 'number' && decoded.blackStartNumber >= 1
      ? { blackStartNumber: decoded.blackStartNumber }
      : {}),
    blackPlayerName: String(decoded.blackPlayerName || ''),
    ...(typeof decoded.blackTitle === 'string' && decoded.blackTitle
      ? { blackTitle: decoded.blackTitle }
      : {}),
    ...(typeof decoded.blackRating === 'number' && decoded.blackRating > 0
      ? { blackRating: decoded.blackRating }
      : {}),
    ...(typeof decoded.blackFederation === 'string' && decoded.blackFederation
      ? { blackFederation: decoded.blackFederation }
      : {}),
    ...(typeof decoded.submittedResult === 'string' && decoded.submittedResult
      ? { submittedResult: decoded.submittedResult }
      : {}),
    ...(typeof decoded.chessResultsResult === 'string' && decoded.chessResultsResult
      ? { chessResultsResult: decoded.chessResultsResult }
      : {}),
    status: String(decoded.status || 'PENDENTE'),
  };
}

async function getShowroomTournaments(forceRefresh: boolean): Promise<{
  tournaments: ShowroomTournamentSummary[];
  cached: boolean;
  fetchedAt: string;
}> {
  const now = Date.now();
  const canUseCache =
    tournamentsCache &&
    (now < tournamentsCache.expiresAt &&
      (!forceRefresh || now - tournamentsCache.fetchedAt < FORCE_REFRESH_MIN_INTERVAL_MS));

  if (canUseCache && tournamentsCache) {
    return {
      tournaments: tournamentsCache.data,
      cached: true,
      fetchedAt: new Date(tournamentsCache.fetchedAt).toISOString(),
    };
  }

  if (!inFlightTournaments) {
    inFlightTournaments = runFirestoreQuery('', {
      from: [{ collectionId: 'tournaments' }],
      orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }],
      limit: 100,
    })
      .then((docs) => {
        const list: ShowroomTournamentSummary[] = docs.map((d) => {
          const decoded = decodeDocumentFields(d);
          return {
            id: String(decoded.id || ''),
            name: String(decoded.name || 'Torneio'),
            status: String(decoded.status || 'EM_ANDAMENTO'),
            roundsCount: Math.max(1, Number(decoded.roundsCount) || 6),
            ...(typeof decoded.chessResultsUrl === 'string' && decoded.chessResultsUrl
              ? { chessResultsUrl: decoded.chessResultsUrl }
              : {}),
          };
        });
        const ts = Date.now();
        const validIds = new Set(list.map((t) => t.id));
        for (const key of matchesCache.keys()) {
          const tid = key.split('::')[0];
          if (!validIds.has(tid)) {
            matchesCache.delete(key);
          }
        }
        for (const tid of latestRoundCache.keys()) {
          if (!validIds.has(tid)) {
            latestRoundCache.delete(tid);
          }
        }
        for (const key of playerHistoryCache.keys()) {
          const tid = key.split('::')[0];
          if (!validIds.has(tid)) {
            playerHistoryCache.delete(key);
          }
        }
        tournamentsCache = {
          fetchedAt: ts,
          expiresAt: ts + TOURNAMENTS_CACHE_TTL_MS,
          data: list,
        };
        return list;
      })
      .finally(() => {
        inFlightTournaments = null;
      });
  }

  const list = await inFlightTournaments;
  return {
    tournaments: list,
    cached: false,
    fetchedAt: new Date(tournamentsCache?.fetchedAt || Date.now()).toISOString(),
  };
}

async function getShowroomLatestRound(
  tournamentId: string,
  forceRefresh: boolean,
): Promise<{
  roundNumber: number;
  cached: boolean;
  fetchedAt: string;
}> {
  const now = Date.now();
  const existing = latestRoundCache.get(tournamentId);
  const canUseCache =
    existing &&
    now < existing.expiresAt &&
    (!forceRefresh || now - existing.fetchedAt < FORCE_REFRESH_MIN_INTERVAL_MS);

  if (canUseCache && existing) {
    return {
      roundNumber: existing.data,
      cached: true,
      fetchedAt: new Date(existing.fetchedAt).toISOString(),
    };
  }

  let promise = inFlightLatestRound.get(tournamentId);
  if (!promise) {
    promise = runFirestoreQuery(`tournaments/${encodeURIComponent(tournamentId)}`, {
      from: [{ collectionId: 'matches' }],
      select: { fields: [{ fieldPath: 'roundNumber' }] },
      orderBy: [{ field: { fieldPath: 'roundNumber' }, direction: 'DESCENDING' }],
      limit: 1,
    })
      .then((docs) => {
        const firstDoc = docs[0];
        const decoded = firstDoc ? decodeDocumentFields(firstDoc) : null;
        const parsed = Number(decoded?.roundNumber);
        const latest =
          Number.isInteger(parsed) && parsed >= 1 && parsed <= 50 ? parsed : 1;

        const ts = Date.now();
        latestRoundCache.set(tournamentId, {
          fetchedAt: ts,
          expiresAt: ts + LATEST_ROUND_CACHE_TTL_MS,
          data: latest,
        });
        return latest;
      })
      .finally(() => {
        inFlightLatestRound.delete(tournamentId);
      });

    inFlightLatestRound.set(tournamentId, promise);
  }

  const roundNumber = await promise;
  const entry = latestRoundCache.get(tournamentId);
  return {
    roundNumber,
    cached: false,
    fetchedAt: new Date(entry?.fetchedAt || Date.now()).toISOString(),
  };
}

async function getShowroomMatches(
  tournamentId: string,
  roundNumber: number,
  forceRefresh: boolean,
): Promise<{
  matches: ShowroomMatchSummary[];
  cached: boolean;
  fetchedAt: string;
}> {
  const cacheKey = `${tournamentId}::${roundNumber}`;
  const now = Date.now();
  const existing = matchesCache.get(cacheKey);
  const canUseCache =
    existing &&
    now < existing.expiresAt &&
    (!forceRefresh || now - existing.fetchedAt < FORCE_REFRESH_MIN_INTERVAL_MS);

  if (canUseCache && existing) {
    return {
      matches: existing.data,
      cached: true,
      fetchedAt: new Date(existing.fetchedAt).toISOString(),
    };
  }

  let promise = inFlightMatches.get(cacheKey);
  if (!promise) {
    promise = runFirestoreQuery(`tournaments/${encodeURIComponent(tournamentId)}`, {
      from: [{ collectionId: 'matches' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'roundNumber' },
          op: 'EQUAL',
          value: { integerValue: String(roundNumber) },
        },
      },
      limit: 300,
    })
      .then((docs) => {
        const list: ShowroomMatchSummary[] = docs
          .map((d) => decodeMatchSummary(d, tournamentId, roundNumber))
          .sort((a, b) => a.boardNumber - b.boardNumber);

        const ts = Date.now();
        matchesCache.set(cacheKey, {
          fetchedAt: ts,
          expiresAt: ts + MATCHES_CACHE_TTL_MS,
          data: list,
        });

        // Opportunistically advance cached latest round when a higher synced round has matches
        if (list.length > 0) {
          const cachedLatest = latestRoundCache.get(tournamentId);
          if (cachedLatest && roundNumber > cachedLatest.data) {
            latestRoundCache.set(tournamentId, {
              fetchedAt: ts,
              expiresAt: ts + LATEST_ROUND_CACHE_TTL_MS,
              data: roundNumber,
            });
          }
        }

        return list;
      })
      .finally(() => {
        inFlightMatches.delete(cacheKey);
      });

    inFlightMatches.set(cacheKey, promise);
  }

  const matches = await promise;
  const entry = matchesCache.get(cacheKey);
  return {
    matches,
    cached: false,
    fetchedAt: new Date(entry?.fetchedAt || Date.now()).toISOString(),
  };
}

async function getShowroomPlayerHistory(
  tournamentId: string,
  options: { startNumber?: number; playerName?: string },
  forceRefresh: boolean,
): Promise<{
  startNumber?: number;
  playerName: string;
  matches: ShowroomMatchSummary[];
  cached: boolean;
  fetchedAt: string;
}> {
  const startNumber =
    typeof options.startNumber === 'number' &&
    Number.isInteger(options.startNumber) &&
    options.startNumber >= 1 &&
    options.startNumber <= 5000
      ? options.startNumber
      : undefined;
  const trimmedName = (options.playerName || '').trim();
  const cacheKey = startNumber
    ? `${tournamentId}::snr:${startNumber}::${trimmedName.toLowerCase()}`
    : `${tournamentId}::name:${trimmedName.toLowerCase()}`;
  const now = Date.now();
  const existing = playerHistoryCache.get(cacheKey);
  const canUseCache =
    existing &&
    now < existing.expiresAt &&
    (!forceRefresh || now - existing.fetchedAt < FORCE_REFRESH_MIN_INTERVAL_MS);

  if (canUseCache && existing) {
    return {
      ...(startNumber ? { startNumber } : {}),
      playerName: trimmedName,
      matches: existing.data,
      cached: true,
      fetchedAt: new Date(existing.fetchedAt).toISOString(),
    };
  }

  let promise = inFlightPlayerHistory.get(cacheKey);
  if (!promise) {
    const parentPath = `tournaments/${encodeURIComponent(tournamentId)}`;
    const queryByStartNumber = (snr: number) =>
      Promise.all([
        runFirestoreQuery(parentPath, {
          from: [{ collectionId: 'matches' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'whiteStartNumber' },
              op: 'EQUAL',
              value: { integerValue: String(snr) },
            },
          },
          limit: 60,
        }),
        runFirestoreQuery(parentPath, {
          from: [{ collectionId: 'matches' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'blackStartNumber' },
              op: 'EQUAL',
              value: { integerValue: String(snr) },
            },
          },
          limit: 60,
        }),
      ]);

    const queryByExactName = (candidate: string) =>
      Promise.all([
        runFirestoreQuery(parentPath, {
          from: [{ collectionId: 'matches' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'whitePlayerName' },
              op: 'EQUAL',
              value: { stringValue: candidate },
            },
          },
          limit: 60,
        }),
        runFirestoreQuery(parentPath, {
          from: [{ collectionId: 'matches' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'blackPlayerName' },
              op: 'EQUAL',
              value: { stringValue: candidate },
            },
          },
          limit: 60,
        }),
      ]);

    const buildFallbackCandidates = (name: string): string[] => {
      if (name.includes(',')) {
        return [name.replace(/,\s*/g, ' ').replace(/\s+/g, ' ').trim()];
      }
      const parts = name.split(/\s+/).filter(Boolean);
      if (parts.length < 2) return [];
      const variants: string[] = [`${parts[0]}, ${parts.slice(1).join(' ')}`];
      if (parts.length >= 3) {
        variants.push(`${parts.slice(0, 2).join(' ')}, ${parts.slice(2).join(' ')}`);
      }
      return variants;
    };

    promise = (async () => {
      const byId = new Map<string, ShowroomMatchSummary>();
      const addDocs = (docs: FirestoreRestDocument[]) => {
        for (const doc of docs) {
          const item = decodeMatchSummary(doc, tournamentId, 1);
          if (item.id) {
            byId.set(item.id, item);
          }
        }
      };

      // Primary: exact unique SNo (startNumber) lookup
      if (startNumber) {
        const [whiteSnrDocs, blackSnrDocs] = await queryByStartNumber(startNumber);
        addDocs([...whiteSnrDocs, ...blackSnrDocs]);
      }

      // Backward-compatible fallback for older synced rounds / Excel imports lacking startNumber
      if (trimmedName) {
        let [whiteDocs, blackDocs] = await queryByExactName(trimmedName);
        if (whiteDocs.length === 0 && blackDocs.length === 0) {
          const fallbacks = buildFallbackCandidates(trimmedName);
          if (fallbacks.length > 0) {
            const fallbackResults = await Promise.all(
              fallbacks.map((variant) => queryByExactName(variant)),
            );
            for (const [wDocs, bDocs] of fallbackResults) {
              if (wDocs.length > 0 || bDocs.length > 0) {
                whiteDocs = [...whiteDocs, ...wDocs];
                blackDocs = [...blackDocs, ...bDocs];
              }
            }
          }
        }
        // Only merge name-matched docs that don't belong to a different startNumber (protects homonyms!)
        for (const doc of [...whiteDocs, ...blackDocs]) {
          const item = decodeMatchSummary(doc, tournamentId, 1);
          if (!item.id || byId.has(item.id)) continue;
          if (startNumber) {
            const isWhiteSnrConflict =
              item.whiteStartNumber !== undefined &&
              item.whiteStartNumber !== startNumber &&
              item.blackStartNumber !== startNumber;
            const isBlackSnrConflict =
              item.blackStartNumber !== undefined &&
              item.blackStartNumber !== startNumber &&
              item.whiteStartNumber !== startNumber;
            if (isWhiteSnrConflict && isBlackSnrConflict) continue;
          }
          byId.set(item.id, item);
        }
      }

      const list = Array.from(byId.values()).sort(
        (a, b) => a.roundNumber - b.roundNumber || a.boardNumber - b.boardNumber,
      );

      const ts = Date.now();
      if (playerHistoryCache.size >= MAX_PLAYER_HISTORY_CACHE_ENTRIES) {
        const oldestKey = playerHistoryCache.keys().next().value;
        if (oldestKey) {
          playerHistoryCache.delete(oldestKey);
        }
      }
      playerHistoryCache.set(cacheKey, {
        fetchedAt: ts,
        expiresAt: ts + PLAYER_HISTORY_CACHE_TTL_MS,
        data: list,
      });
      return list;
    })().finally(() => {
      inFlightPlayerHistory.delete(cacheKey);
    });

    inFlightPlayerHistory.set(cacheKey, promise);
  }

  const matches = await promise;
  const entry = playerHistoryCache.get(cacheKey);
  return {
    ...(startNumber ? { startNumber } : {}),
    playerName: trimmedName,
    matches,
    cached: false,
    fetchedAt: new Date(entry?.fetchedAt || Date.now()).toISOString(),
  };
}

export async function handleShowroomRequest(params: {
  type?: unknown;
  tournamentId?: unknown;
  roundNumber?: unknown;
  playerName?: unknown;
  startNumber?: unknown;
  forceRefresh?: unknown;
}): Promise<ShowroomApiResult> {
  const type = typeof params.type === 'string' ? params.type.trim() : '';
  const forceRefresh =
    params.forceRefresh === true ||
    params.forceRefresh === '1' ||
    params.forceRefresh === 'true';

  try {
    if (type === 'tournaments') {
      const payload = await getShowroomTournaments(forceRefresh);
      return {
        status: 200,
        cacheControl: forceRefresh
          ? 'no-store'
          : 'public, s-maxage=60, stale-while-revalidate=120',
        body: payload,
      };
    }

    if (type === 'latest-round') {
      const tournamentId =
        typeof params.tournamentId === 'string' ? params.tournamentId.trim() : '';

      if (!VALID_ID_REGEX.test(tournamentId)) {
        return {
          status: 400,
          cacheControl: 'no-store',
          body: { error: 'Identificador de torneio inválido.' },
        };
      }

      const payload = await getShowroomLatestRound(tournamentId, forceRefresh);
      return {
        status: 200,
        cacheControl: forceRefresh
          ? 'no-store'
          : 'public, s-maxage=20, stale-while-revalidate=40',
        body: payload,
      };
    }

    if (type === 'matches') {
      const tournamentId =
        typeof params.tournamentId === 'string' ? params.tournamentId.trim() : '';
      const rawRound =
        typeof params.roundNumber === 'string'
          ? params.roundNumber.trim().toLowerCase()
          : params.roundNumber;

      if (!VALID_ID_REGEX.test(tournamentId)) {
        return {
          status: 400,
          cacheControl: 'no-store',
          body: { error: 'Identificador de torneio inválido.' },
        };
      }

      const isLatestRequest = rawRound === 'latest' || rawRound === 'auto';
      let roundNumber = Number(rawRound);

      if (isLatestRequest) {
        const latest = await getShowroomLatestRound(tournamentId, forceRefresh);
        roundNumber = latest.roundNumber;
      } else if (!Number.isInteger(roundNumber) || roundNumber < 1 || roundNumber > 50) {
        return {
          status: 400,
          cacheControl: 'no-store',
          body: { error: 'Número de rodada inválido.' },
        };
      }

      const payload = await getShowroomMatches(tournamentId, roundNumber, forceRefresh);
      return {
        status: 200,
        cacheControl: forceRefresh
          ? 'no-store'
          : 'public, s-maxage=15, stale-while-revalidate=30',
        body: {
          roundNumber,
          autoDetected: isLatestRequest,
          ...payload,
        },
      };
    }

    if (type === 'player-history') {
      const tournamentId =
        typeof params.tournamentId === 'string' ? params.tournamentId.trim() : '';
      const playerName =
        typeof params.playerName === 'string' ? params.playerName.trim() : '';
      const rawStartNumber = Number(params.startNumber);
      const startNumber =
        Number.isInteger(rawStartNumber) && rawStartNumber >= 1 && rawStartNumber <= 5000
          ? rawStartNumber
          : undefined;

      if (!VALID_ID_REGEX.test(tournamentId)) {
        return {
          status: 400,
          cacheControl: 'no-store',
          body: { error: 'Identificador de torneio inválido.' },
        };
      }

      if (!startNumber && (!playerName || playerName.length > 160)) {
        return {
          status: 400,
          cacheControl: 'no-store',
          body: { error: 'Informe um número inicial (SNo) ou nome de jogador válido.' },
        };
      }

      const payload = await getShowroomPlayerHistory(
        tournamentId,
        { startNumber, playerName },
        forceRefresh,
      );
      return {
        status: 200,
        cacheControl: forceRefresh
          ? 'no-store'
          : 'public, s-maxage=20, stale-while-revalidate=40',
        body: payload,
      };
    }

    return {
      status: 400,
      cacheControl: 'no-store',
      body: {
        error:
          'Parâmetro "type" inválido. Utilize "tournaments", "matches", "latest-round" ou "player-history".',
      },
    };
  } catch (err) {
    return {
      status: 502,
      cacheControl: 'no-store',
      body: {
        error:
          err instanceof Error
            ? err.message
            : 'Erro ao consultar dados públicos do Showroom.',
      },
    };
  }
}
