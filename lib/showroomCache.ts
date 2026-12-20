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
  whitePlayerName: string;
  whiteTitle?: string;
  whiteRating?: number;
  blackPlayerName: string;
  blackTitle?: string;
  blackRating?: number;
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
          .map((d) => {
            const decoded = decodeDocumentFields(d);
            return {
              id: String(decoded.id || ''),
              tournamentId: String(decoded.tournamentId || tournamentId),
              roundNumber: Number(decoded.roundNumber) || roundNumber,
              boardNumber: Number(decoded.boardNumber) || 0,
              whitePlayerName: String(decoded.whitePlayerName || ''),
              ...(typeof decoded.whiteTitle === 'string' && decoded.whiteTitle
                ? { whiteTitle: decoded.whiteTitle }
                : {}),
              ...(typeof decoded.whiteRating === 'number' && decoded.whiteRating > 0
                ? { whiteRating: decoded.whiteRating }
                : {}),
              blackPlayerName: String(decoded.blackPlayerName || ''),
              ...(typeof decoded.blackTitle === 'string' && decoded.blackTitle
                ? { blackTitle: decoded.blackTitle }
                : {}),
              ...(typeof decoded.blackRating === 'number' && decoded.blackRating > 0
                ? { blackRating: decoded.blackRating }
                : {}),
              ...(typeof decoded.submittedResult === 'string' && decoded.submittedResult
                ? { submittedResult: decoded.submittedResult }
                : {}),
              ...(typeof decoded.chessResultsResult === 'string' && decoded.chessResultsResult
                ? { chessResultsResult: decoded.chessResultsResult }
                : {}),
              status: String(decoded.status || 'PENDENTE'),
            };
          })
          .sort((a, b) => a.boardNumber - b.boardNumber);

        const ts = Date.now();
        matchesCache.set(cacheKey, {
          fetchedAt: ts,
          expiresAt: ts + MATCHES_CACHE_TTL_MS,
          data: list,
        });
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

export async function handleShowroomRequest(params: {
  type?: unknown;
  tournamentId?: unknown;
  roundNumber?: unknown;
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

    if (type === 'matches') {
      const tournamentId =
        typeof params.tournamentId === 'string' ? params.tournamentId.trim() : '';
      const roundNumber = Number(params.roundNumber);

      if (!VALID_ID_REGEX.test(tournamentId)) {
        return {
          status: 400,
          cacheControl: 'no-store',
          body: { error: 'Identificador de torneio inválido.' },
        };
      }

      if (!Number.isInteger(roundNumber) || roundNumber < 1 || roundNumber > 50) {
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
        body: payload,
      };
    }

    return {
      status: 400,
      cacheControl: 'no-store',
      body: { error: 'Parâmetro "type" inválido. Utilize "tournaments" ou "matches".' },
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
