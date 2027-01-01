import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Clock,
  Globe,
  LayoutGrid,
  Link2,
  List,
  Maximize2,
  Megaphone,
  Minimize2,
  MinusCircle,
  MonitorPlay,
  Pause,
  Play,
  QrCode,
  RefreshCw,
  Search,
  Star,
  Sun,
  Trophy,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useWakeLock } from '../hooks/useWakeLock';
import { db } from '../lib/firebase';
import { matchesFederationSearch } from '../lib/federation';
import { formatReadableError } from '../lib/firestoreErrors';
import { getPlayerOutcomes, isNonPlayableMatch } from '../lib/matchOutcomes';
import { buildShowroomPublicUrl } from '../lib/showroomUrl';
import {
  MATCH_STATUS_LABELS,
  type ImportedStandingsResponse,
  type MatchRecord,
  type TournamentRecord,
  type TvBannerRecord,
} from '../types/chessArbiter';
import { ChessPawnIcon } from './ChessEmblem';
import { FederationBadge } from './FederationBadge';
import { PlayerOutcomeTag } from './PlayerOutcomeTag';
import {
  ShowroomPlayerSheet,
  type SelectedShowroomPlayer,
} from './ShowroomPlayerSheet';

interface ShowroomModalProps {
  open: boolean;
  onClose: () => void;
  tournamentId?: string;
  tournamentName?: string;
  chessResultsUrl?: string;
  roundNumber?: number;
  matches?: MatchRecord[];
  allowSelection?: boolean;
  initialTournamentId?: string;
  initialRoundNumber?: number;
  initialTab?: 'BOARDS' | 'STANDINGS';
}

interface TvResultAlert {
  key: string;
  boardNumber: number;
  whitePlayerName: string;
  blackPlayerName: string;
  whiteTitle?: string;
  blackTitle?: string;
  result: string;
  isCorrection?: boolean;
}

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function normalizePlayerKey(value?: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/gi, ' ')
    .toLowerCase()
    .trim();
}

type FullscreenCapableElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
  msRequestFullscreen?: () => Promise<void> | void;
};

type FullscreenCapableDocument = Document & {
  webkitFullscreenElement?: Element | null;
  msFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
  msExitFullscreen?: () => Promise<void> | void;
  webkitFullscreenEnabled?: boolean;
  msFullscreenEnabled?: boolean;
};

function getActiveFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as FullscreenCapableDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? doc.msFullscreenElement ?? null;
}

function isBrowserFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as FullscreenCapableDocument;
  const root = document.documentElement as FullscreenCapableElement | null;
  const hasApi = Boolean(
    root &&
      (typeof root.requestFullscreen === 'function' ||
        typeof root.webkitRequestFullscreen === 'function' ||
        typeof root.msRequestFullscreen === 'function'),
  );
  if (!hasApi) return false;
  if (typeof doc.fullscreenEnabled === 'boolean') return doc.fullscreenEnabled;
  if (typeof doc.webkitFullscreenEnabled === 'boolean') return doc.webkitFullscreenEnabled;
  if (typeof doc.msFullscreenEnabled === 'boolean') return doc.msFullscreenEnabled;
  return true;
}

export function ShowroomModal({
  open,
  onClose,
  tournamentId: externalTournamentId,
  tournamentName: externalTournamentName,
  chessResultsUrl: externalChessResultsUrl,
  roundNumber: externalRoundNumber = 1,
  matches: externalMatches,
  allowSelection = false,
  initialTournamentId,
  initialRoundNumber,
  initialTab,
}: ShowroomModalProps) {
  const [viewTab, setViewTab] = useState<'BOARDS' | 'STANDINGS'>(() => initialTab || 'BOARDS');
  const [carouselIndex, setCarouselIndex] = useState(0);
  const [carouselResetTick, setCarouselResetTick] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [isTvMode, setIsTvMode] = useState(false);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [tvAutoRotateTabs, setTvAutoRotateTabs] = useState(false);
  const [tvBoardsAutoScrollPaused, setTvBoardsAutoScrollPaused] = useState(false);
  const [tvControlsHidden, setTvControlsHidden] = useState(false);
  const [tvWakeLockEnabled, setTvWakeLockEnabled] = useState(true);
  const [tvAlertsEnabled, setTvAlertsEnabled] = useState(true);
  const [tvAlertQueue, setTvAlertQueue] = useState<TvResultAlert[]>([]);
  const [tvBanner, setTvBanner] = useState<TvBannerRecord | null>(null);
  const [tvBannerShouldMarquee, setTvBannerShouldMarquee] = useState(false);
  const [showTvQr, setShowTvQr] = useState(true);
  const [tvQrDataUrl, setTvQrDataUrl] = useState('');
  const [boardSearch, setBoardSearch] = useState('');
  const [boardStatusFilter, setBoardStatusFilter] = useState<'ALL' | 'IN_PROGRESS' | 'APPROVED'>('ALL');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [favoriteNames, setFavoriteNames] = useState<string[]>([]);
  const [boardLayout, setBoardLayout] = useState<'GRID' | 'LIST'>('GRID');
  const [selectedPlayer, setSelectedPlayer] = useState<SelectedShowroomPlayer | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const boardListScrollRef = useRef<HTMLDivElement | null>(null);
  const tvBannerViewportRef = useRef<HTMLDivElement | null>(null);
  const tvBannerMeasureRef = useRef<HTMLSpanElement | null>(null);
  const nativeFullscreenRef = useRef(false);
  const seenApprovedContextRef = useRef<{
    key: string;
    initialized: boolean;
    approvedMap: Map<string, string>;
  }>({
    key: '',
    initialized: false,
    approvedMap: new Map(),
  });
  const fullscreenSupported = useMemo(() => isBrowserFullscreenSupported(), []);

  const { supported: wakeLockSupported, active: wakeLockActive } = useWakeLock(
    open && isTvMode && tvWakeLockEnabled,
  );

  // Official Standings state (Chess-Results)
  const [standingsSearch, setStandingsSearch] = useState('');
  const [standingsCategoryFilter, setStandingsCategoryFilter] = useState<string>('ALL');
  const [standingsClubFilter, setStandingsClubFilter] = useState<string>('ALL');
  const [standingsPaused, setStandingsPaused] = useState(false);
  const [officialStandings, setOfficialStandings] = useState<ImportedStandingsResponse | null>(null);
  const [loadingOfficialStandings, setLoadingOfficialStandings] = useState(false);
  const [officialStandingsError, setOfficialStandingsError] = useState<string | null>(null);

  // Self-managed state when allowSelection is true (e.g., public Showroom from Login screen)
  const [tournaments, setTournaments] = useState<TournamentRecord[]>([]);
  const [selectedTournamentId, setSelectedTournamentId] = useState(
    () => initialTournamentId || '',
  );
  const [selectedRound, setSelectedRound] = useState(() => initialRoundNumber || 1);
  const [roundResolutionMode, setRoundResolutionMode] = useState<'AUTO' | 'MANUAL'>(() =>
    initialRoundNumber ? 'MANUAL' : 'AUTO',
  );
  const [hasResolvedRound, setHasResolvedRound] = useState<boolean>(
    () => !allowSelection || Boolean(initialRoundNumber),
  );
  const [internalMatches, setInternalMatches] = useState<MatchRecord[]>([]);
  const [loadingTournaments, setLoadingTournaments] = useState(false);
  const [loadingMatches, setLoadingMatches] = useState(false);
  const [refreshingMatches, setRefreshingMatches] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [lastMatchesSyncAt, setLastMatchesSyncAt] = useState<string | null>(null);
  const tournamentsFetchedAtRef = useRef<number>(0);
  const fetchSeqRef = useRef<number>(0);
  const [tournamentsRevision, setTournamentsRevision] = useState(0);

  useEffect(() => {
    const onTournamentsChanged = () => {
      tournamentsFetchedAtRef.current = 0;
      setTournaments([]);
      setSelectedTournamentId('');
      setInternalMatches([]);
      setRoundResolutionMode('AUTO');
      setHasResolvedRound(false);
      setTournamentsRevision((n) => n + 1);
    };
    window.addEventListener('chess-arbiter:tournaments-changed', onTournamentsChanged);
    return () => window.removeEventListener('chess-arbiter:tournaments-changed', onTournamentsChanged);
  }, []);

  useEffect(() => {
    if (!open) return;
    if (initialTab) {
      setViewTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open || !allowSelection) return;
    if (initialTournamentId) {
      setSelectedTournamentId(initialTournamentId);
    }
    if (initialRoundNumber) {
      setSelectedRound(initialRoundNumber);
      setRoundResolutionMode('MANUAL');
      setHasResolvedRound(true);
    } else {
      setRoundResolutionMode('AUTO');
      setHasResolvedRound(false);
    }
  }, [open, allowSelection, initialTournamentId, initialRoundNumber]);

  // Fetch tournaments via server-cached endpoint (with Firestore fallback)
  useEffect(() => {
    if (!open || !allowSelection) return;
    // Reuse already loaded tournament list if fetched within the last 60s
    if (tournaments.length > 0 && Date.now() - tournamentsFetchedAtRef.current < 60_000) {
      return;
    }

    let cancelled = false;
    setLoadingTournaments(true);
    setLoadError(null);

    const applyTournaments = (list: TournamentRecord[]) => {
      setTournaments(list);
      tournamentsFetchedAtRef.current = Date.now();
      if (list.length > 0) {
        setSelectedTournamentId((prev) => {
          if (initialTournamentId && list.some((t) => t.id === initialTournamentId)) {
            return initialTournamentId;
          }
          if (prev && list.some((t) => t.id === prev)) return prev;
          const active = list.find((t) => t.status === 'EM_ANDAMENTO') || list[0];
          return active.id;
        });
      } else {
        setSelectedTournamentId('');
        setInternalMatches([]);
      }
    };

    (async () => {
      try {
        const endpoint =
          tournamentsRevision > 0
            ? '/api/showroom?type=tournaments&forceRefresh=1'
            : '/api/showroom?type=tournaments';
        const res = await fetch(endpoint);
        if (res.ok) {
          const data = (await res.json()) as { tournaments?: TournamentRecord[] };
          if (Array.isArray(data.tournaments)) {
            if (!cancelled) applyTournaments(data.tournaments);
            return;
          }
        }
        throw new Error('Fallback to Firestore');
      } catch {
        try {
          const snap = await getDocs(
            query(collection(db, 'tournaments'), orderBy('createdAt', 'desc'), limit(100)),
          );
          if (cancelled) return;
          const list = snap.docs.map((d) => ({
            ...(d.data() as Omit<TournamentRecord, 'id'>),
            id: d.id,
          }));
          applyTournaments(list);
        } catch (err) {
          if (!cancelled) {
            setLoadError(formatReadableError(err, 'Erro ao carregar torneios para o Showroom.'));
          }
        }
      } finally {
        if (!cancelled) setLoadingTournaments(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, allowSelection, tournaments.length, tournamentsRevision, initialTournamentId]);

  const selectedTournament = useMemo(
    () => tournaments.find((t) => t.id === selectedTournamentId) || null,
    [tournaments, selectedTournamentId],
  );

  const roundOptions = useMemo(() => {
    if (allowSelection && !selectedTournament) return [];
    const count = Math.max(selectedTournament?.roundsCount || 6, 1);
    return Array.from({ length: count }, (_, i) => i + 1);
  }, [allowSelection, selectedTournament]);

  // Clamp manually selected round when switching to a tournament with fewer rounds
  useEffect(() => {
    if (!allowSelection || !selectedTournament || roundResolutionMode !== 'MANUAL') return;
    const maxRounds = Math.max(selectedTournament.roundsCount || 1, 1);
    if (selectedRound > maxRounds) {
      setSelectedRound(maxRounds);
    }
  }, [allowSelection, selectedTournament, selectedRound, roundResolutionMode]);

  const requestedRoundParam =
    roundResolutionMode === 'AUTO' ? 'latest' : String(selectedRound);

  const fetchPublicMatches = useCallback(
    async (forceRefresh = false, showSpinner = false) => {
      if (!allowSelection || !selectedTournamentId) return;
      const seq = ++fetchSeqRef.current;
      if (showSpinner) {
        setLoadingMatches(true);
      } else if (forceRefresh) {
        setRefreshingMatches(true);
      }
      setLoadError(null);

      try {
        const params = new URLSearchParams({
          type: 'matches',
          tournamentId: selectedTournamentId,
          roundNumber: requestedRoundParam,
        });
        if (forceRefresh) params.set('forceRefresh', '1');

        const res = await fetch(`/api/showroom?${params.toString()}`);
        if (res.ok) {
          const data = (await res.json()) as {
            roundNumber?: number;
            matches?: MatchRecord[];
            fetchedAt?: string;
          };
          if (Array.isArray(data.matches)) {
            if (seq !== fetchSeqRef.current) return;
            if (
              typeof data.roundNumber === 'number' &&
              Number.isInteger(data.roundNumber) &&
              data.roundNumber >= 1
            ) {
              setSelectedRound(data.roundNumber);
            }
            setHasResolvedRound(true);
            setInternalMatches(data.matches);
            setLastMatchesSyncAt(data.fetchedAt || new Date().toISOString());
            setLoadingMatches(false);
            setRefreshingMatches(false);
            return;
          }
        }
        throw new Error('Fallback to Firestore');
      } catch {
        try {
          let targetRound = Number(requestedRoundParam);
          if (requestedRoundParam === 'latest' || !Number.isInteger(targetRound) || targetRound < 1) {
            const latestSnap = await getDocs(
              query(
                collection(db, 'tournaments', selectedTournamentId, 'matches'),
                orderBy('roundNumber', 'desc'),
                limit(1),
              ),
            );
            const parsedLatest = Number(latestSnap.docs[0]?.data()?.roundNumber);
            targetRound =
              Number.isInteger(parsedLatest) && parsedLatest >= 1 && parsedLatest <= 50
                ? parsedLatest
                : 1;
          }

          const mQuery = query(
            collection(db, 'tournaments', selectedTournamentId, 'matches'),
            where('roundNumber', '==', targetRound),
            limit(300),
          );
          const snap = await getDocs(mQuery);
          if (seq !== fetchSeqRef.current) return;
          const list = snap.docs
            .map((d) => ({
              ...(d.data() as Omit<MatchRecord, 'id'>),
              id: d.id,
            }))
            .sort((a, b) => a.boardNumber - b.boardNumber);
          setSelectedRound(targetRound);
          setHasResolvedRound(true);
          setInternalMatches(list);
          setLastMatchesSyncAt(new Date().toISOString());
        } catch (err) {
          if (seq === fetchSeqRef.current) {
            setHasResolvedRound(true);
            setLoadError(formatReadableError(err, 'Erro ao carregar resultados do Showroom.'));
          }
        } finally {
          if (seq === fetchSeqRef.current) {
            setLoadingMatches(false);
            setRefreshingMatches(false);
          }
        }
      }
    },
    [allowSelection, selectedTournamentId, requestedRoundParam],
  );

  // Server-cached fetch + visibility-aware 20s polling (avoids per-spectator onSnapshot read amplification)
  useEffect(() => {
    if (!open || !allowSelection || !selectedTournamentId) {
      if (allowSelection) {
        setInternalMatches([]);
        setLoadingMatches(false);
        setLastMatchesSyncAt(null);
      }
      return;
    }

    let cancelled = false;
    void fetchPublicMatches(false, true);

    const shouldPollBoards = viewTab === 'BOARDS' || (isTvMode && tvAutoRotateTabs);
    if (!shouldPollBoards) {
      return () => {
        cancelled = true;
      };
    }

    const timer = window.setInterval(() => {
      if (!cancelled && document.visibilityState === 'visible') {
        void fetchPublicMatches(false, false);
      }
    }, 20000);

    const onVisibilityChange = () => {
      if (!cancelled && document.visibilityState === 'visible') {
        void fetchPublicMatches(false, false);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [open, allowSelection, selectedTournamentId, requestedRoundParam, viewTab, isTvMode, tvAutoRotateTabs, fetchPublicMatches]);

  const activeTournamentId = allowSelection
    ? selectedTournamentId
    : externalTournamentId || '';
  const activeChessResultsUrl = allowSelection
    ? selectedTournament?.chessResultsUrl
    : externalChessResultsUrl;
  const activeMatches = allowSelection ? internalMatches : externalMatches || [];
  const activeTournamentName = allowSelection
    ? selectedTournament?.name || 'Torneio'
    : externalTournamentName || 'Torneio';
  const activeRoundNumber = allowSelection ? selectedRound : externalRoundNumber;

  // Real-time live announcement banner subscription (active ONLY in TV Mode — zero reads for phone spectators)
  useEffect(() => {
    if (!open || !isTvMode || !activeTournamentId) {
      setTvBanner(null);
      return;
    }

    const bannerRef = doc(db, 'tournaments', activeTournamentId, 'tv_banner', 'current');
    const unsubscribe = onSnapshot(
      bannerRef,
      (snap) => {
        if (!snap.exists()) {
          setTvBanner(null);
          return;
        }
        const data = snap.data() as TvBannerRecord;
        setTvBanner(data.active && data.message?.trim() ? data : null);
      },
      () => {
        setTvBanner(null);
      },
    );

    return unsubscribe;
  }, [open, isTvMode, activeTournamentId]);

  // Measure whether the live TV announcement overflows available width to toggle smooth marquee ticker
  useEffect(() => {
    if (!open || !isTvMode || !tvBanner?.message) {
      setTvBannerShouldMarquee(false);
      return;
    }

    const checkOverflow = () => {
      const viewport = tvBannerViewportRef.current;
      const measure = tvBannerMeasureRef.current;
      if (!viewport || !measure) return;
      setTvBannerShouldMarquee(measure.offsetWidth > viewport.clientWidth - 8);
    };

    const rafId = window.requestAnimationFrame(checkOverflow);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && tvBannerViewportRef.current) {
      observer = new ResizeObserver(checkOverflow);
      observer.observe(tvBannerViewportRef.current);
    }
    window.addEventListener('resize', checkOverflow);

    return () => {
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener('resize', checkOverflow);
    };
  }, [open, isTvMode, tvBanner?.message]);

  // Load/save spectator favorite players locally per tournament (0 Firestore reads/writes)
  useEffect(() => {
    if (!activeTournamentId) {
      setFavoriteNames([]);
      setFavoritesOnly(false);
      return;
    }
    try {
      const raw = localStorage.getItem(`chess-arbiter:showroom-favorites:${activeTournamentId}`);
      if (!raw) {
        setFavoriteNames([]);
        return;
      }
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        setFavoriteNames(
          parsed
            .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
            .slice(0, 50),
        );
      } else {
        setFavoriteNames([]);
      }
    } catch {
      setFavoriteNames([]);
    }
  }, [activeTournamentId]);

  useEffect(() => {
    if (favoriteNames.length === 0 && favoritesOnly) {
      setFavoritesOnly(false);
    }
  }, [favoriteNames.length, favoritesOnly]);

  const favoriteKeySet = useMemo(
    () => new Set(favoriteNames.map((n) => normalizePlayerKey(n)).filter(Boolean)),
    [favoriteNames],
  );

  const isPlayerFavorite = useCallback(
    (name?: string) => {
      if (!name) return false;
      const key = normalizePlayerKey(name);
      return Boolean(key && favoriteKeySet.has(key));
    },
    [favoriteKeySet],
  );

  const isMatchFavorited = useCallback(
    (match: MatchRecord) =>
      !isNonPlayableMatch(match) &&
      (isPlayerFavorite(match.whitePlayerName) || isPlayerFavorite(match.blackPlayerName)),
    [isPlayerFavorite],
  );

  const toggleFavoritePlayer = useCallback(
    (rawName?: string) => {
      if (!activeTournamentId || !rawName) return;
      const trimmed = rawName.trim();
      const key = normalizePlayerKey(trimmed);
      if (!key || key === 'bye' || key === 'nao emparceirado') {
        return;
      }
      setFavoriteNames((prev) => {
        const exists = prev.some((item) => normalizePlayerKey(item) === key);
        const next = exists
          ? prev.filter((item) => normalizePlayerKey(item) !== key)
          : [...prev, trimmed].slice(0, 50);
        try {
          if (next.length === 0) {
            localStorage.removeItem(`chess-arbiter:showroom-favorites:${activeTournamentId}`);
          } else {
            localStorage.setItem(
              `chess-arbiter:showroom-favorites:${activeTournamentId}`,
              JSON.stringify(next),
            );
          }
        } catch {
          // Ignore localStorage quota/privacy errors
        }
        return next;
      });
    },
    [activeTournamentId],
  );

  const clearAllFavorites = useCallback(() => {
    setFavoriteNames([]);
    setFavoritesOnly(false);
    if (!activeTournamentId) return;
    try {
      localStorage.removeItem(`chess-arbiter:showroom-favorites:${activeTournamentId}`);
    } catch {
      // Ignore localStorage errors
    }
  }, [activeTournamentId]);

  const fetchOfficialStandings = useCallback(
    async (forceRefresh = false) => {
      if (!activeChessResultsUrl) {
        setOfficialStandings(null);
        setOfficialStandingsError(null);
        return;
      }

      setLoadingOfficialStandings(true);
      setOfficialStandingsError(null);
      try {
        const response = await fetch('/api/chess-results/standings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: activeChessResultsUrl,
            roundNumber: activeRoundNumber,
            forceRefresh,
          }),
        });
        const data = (await response.json()) as Partial<ImportedStandingsResponse> & {
          error?: string;
        };

        if (!response.ok || !data.standings) {
          setOfficialStandings(null);
          setOfficialStandingsError(
            data.error || 'Classificação oficial ainda não disponível no Chess-Results.',
          );
          return;
        }

        setOfficialStandings(data as ImportedStandingsResponse);
        if (data.standings.length === 0) {
          setOfficialStandingsError('Classificação oficial ainda não publicada no Chess-Results.');
        }
      } catch {
        setOfficialStandings(null);
        setOfficialStandingsError('Não foi possível consultar o Chess-Results no momento.');
      } finally {
        setLoadingOfficialStandings(false);
      }
    },
    [activeChessResultsUrl, activeRoundNumber],
  );

  // Reset cached standings when switching tournament or round
  useEffect(() => {
    setOfficialStandings(null);
    setOfficialStandingsError(null);
  }, [activeTournamentId, activeRoundNumber]);

  // Reset category/club filters when switching tournament
  useEffect(() => {
    setStandingsCategoryFilter('ALL');
    setStandingsClubFilter('ALL');
  }, [activeTournamentId]);

  // Load official standings when switching to Standings or changing tournament/round
  useEffect(() => {
    const needsStandings = viewTab === 'STANDINGS' || (isTvMode && tvAutoRotateTabs);
    if (!open || !needsStandings) return;

    if (activeChessResultsUrl) {
      void fetchOfficialStandings(false);
    } else {
      setOfficialStandings(null);
      setOfficialStandingsError(null);
    }
  }, [
    open,
    viewTab,
    isTvMode,
    tvAutoRotateTabs,
    activeChessResultsUrl,
    activeRoundNumber,
    fetchOfficialStandings,
  ]);

  const metrics = useMemo(() => {
    const countable = activeMatches.filter((m) => !isNonPlayableMatch(m));
    const total = countable.length;
    const approved = countable.filter((m) => m.status === 'APROVADO').length;
    const completionPct = total > 0 ? Math.round((approved / total) * 100) : 0;
    return { total, approved, completionPct };
  }, [activeMatches]);

  const showroomSlides = useMemo(() => {
    const playable = activeMatches.filter((m) => !isNonPlayableMatch(m));
    return playable.length > 0 ? playable : activeMatches;
  }, [activeMatches]);

  const requestNativeFullscreen = useCallback(async () => {
    if (typeof document === 'undefined') return false;
    const targets = [containerRef.current, document.documentElement].filter(
      (node): node is FullscreenCapableElement => Boolean(node),
    );
    for (const target of targets) {
      const requestFn =
        target.requestFullscreen ||
        target.webkitRequestFullscreen ||
        target.msRequestFullscreen;
      if (typeof requestFn !== 'function') continue;
      try {
        await requestFn.call(target);
        const active = Boolean(getActiveFullscreenElement());
        nativeFullscreenRef.current = active;
        setIsNativeFullscreen(active);
        if (active) return true;
      } catch {
        // Fallback to next candidate or full-viewport CSS TV mode (e.g., inside restricted iframes)
      }
    }
    nativeFullscreenRef.current = false;
    setIsNativeFullscreen(false);
    return false;
  }, []);

  const enterTvMode = useCallback(async () => {
    setIsTvMode(true);
    await requestNativeFullscreen();
  }, [requestNativeFullscreen]);

  const exitTvMode = useCallback(async () => {
    setIsTvMode(false);
    nativeFullscreenRef.current = false;
    setIsNativeFullscreen(false);
    if (typeof document !== 'undefined' && getActiveFullscreenElement()) {
      const doc = document as FullscreenCapableDocument;
      const exitFn = doc.exitFullscreen || doc.webkitExitFullscreen || doc.msExitFullscreen;
      if (typeof exitFn === 'function') {
        try {
          await exitFn.call(doc);
        } catch {
          // Ignore if already exited
        }
      }
    }
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => {
      const el = containerRef.current;
      const fsEl = getActiveFullscreenElement();
      const isNativeActive = Boolean(
        fsEl && (fsEl === el || fsEl === document.documentElement),
      );
      setIsNativeFullscreen(isNativeActive);
      if (nativeFullscreenRef.current && !isNativeActive) {
        nativeFullscreenRef.current = false;
        setIsTvMode(false);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
    document.addEventListener('MSFullscreenChange', onFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
      document.removeEventListener('MSFullscreenChange', onFullscreenChange);
    };
  }, []);

  useEffect(() => {
    if (!open || !isTvMode) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void exitTvMode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, isTvMode, exitTvMode]);

  useEffect(() => {
    if (!open && isTvMode) {
      setTvAutoRotateTabs(false);
      void exitTvMode();
    }
  }, [open, isTvMode, exitTvMode]);

  useEffect(() => {
    if (!isTvMode && tvAutoRotateTabs) {
      setTvAutoRotateTabs(false);
    }
  }, [isTvMode, tvAutoRotateTabs]);

  const slideIndexById = useMemo(() => {
    const map = new Map<string, number>();
    showroomSlides.forEach((slide, idx) => {
      map.set(slide.id, idx);
    });
    return map;
  }, [showroomSlides]);

  const boardCounts = useMemo(() => {
    let inProgress = 0;
    let approved = 0;
    let favorites = 0;
    for (const m of activeMatches) {
      if (isNonPlayableMatch(m)) continue;
      if (isMatchFavorited(m)) {
        favorites += 1;
      }
      if (m.status === 'APROVADO') {
        approved += 1;
      } else {
        inProgress += 1;
      }
    }
    return {
      all: activeMatches.length,
      inProgress,
      approved,
      favorites,
    };
  }, [activeMatches, isMatchFavorited]);

  const filteredBoardMatches = useMemo(() => {
    const rawTerm = normalizeSearchText(boardSearch);
    const boardQuery = rawTerm.startsWith('mesa ') ? rawTerm.slice(5).trim() : rawTerm;
    const isNumericQuery = /^\d+$/.test(boardQuery);
    const numericBoardQuery = isNumericQuery ? String(Number(boardQuery)) : '';

    const list = activeMatches.filter((m) => {
      const nonPlayable = isNonPlayableMatch(m);
      if (!isTvMode && favoritesOnly && !isMatchFavorited(m)) {
        return false;
      }
      if (boardStatusFilter === 'IN_PROGRESS' && (nonPlayable || m.status === 'APROVADO')) {
        return false;
      }
      if (boardStatusFilter === 'APPROVED' && (nonPlayable || m.status !== 'APROVADO')) {
        return false;
      }

      if (!rawTerm) return true;

      if (isNumericQuery) {
        const boardStr = String(m.boardNumber);
        const paddedBoard = boardStr.padStart(2, '0');
        if (boardStr === numericBoardQuery || paddedBoard.includes(boardQuery)) {
          return true;
        }
      }

      const white = normalizeSearchText(m.whitePlayerName || '');
      const black = normalizeSearchText(m.blackPlayerName || '');
      return (
        white.includes(rawTerm) ||
        black.includes(rawTerm) ||
        matchesFederationSearch(m.whiteFederation, rawTerm) ||
        matchesFederationSearch(m.blackFederation, rawTerm)
      );
    });

    if (!isTvMode && favoriteKeySet.size > 0) {
      return [...list].sort((a, b) => {
        const aFav = isMatchFavorited(a) ? 0 : 1;
        const bFav = isMatchFavorited(b) ? 0 : 1;
        if (aFav !== bFav) return aFav - bFav;
        return a.boardNumber - b.boardNumber;
      });
    }

    return list;
  }, [
    activeMatches,
    boardStatusFilter,
    boardSearch,
    isTvMode,
    favoritesOnly,
    favoriteKeySet.size,
    isMatchFavorited,
  ]);

  useEffect(() => {
    setCarouselIndex(0);
    setBoardSearch('');
    setBoardStatusFilter('ALL');
  }, [open, selectedTournamentId, activeRoundNumber]);

  const CAROUSEL_PAGE_SIZE = 2;
  const totalCarouselPages =
    showroomSlides.length > 0 ? Math.ceil(showroomSlides.length / CAROUSEL_PAGE_SIZE) : 0;

  useEffect(() => {
    if (!open || isPaused || viewTab !== 'BOARDS' || totalCarouselPages <= 1) return;
    const timer = window.setTimeout(() => {
      setCarouselIndex((prev) => (prev + 1) % totalCarouselPages);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [open, isPaused, viewTab, totalCarouselPages, carouselIndex, carouselResetTick]);

  const standingsFavoritesCount = useMemo(() => {
    if (isTvMode || favoriteKeySet.size === 0) return 0;
    return (officialStandings?.standings || []).filter((r) => isPlayerFavorite(r.name)).length;
  }, [officialStandings, isTvMode, favoriteKeySet.size, isPlayerFavorite]);

  const standingsFedByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of officialStandings?.standings || []) {
      if (r.name && r.federation) {
        map.set(normalizePlayerKey(r.name), r.federation);
      }
    }
    return map;
  }, [officialStandings]);

  const standingsFedByStartNumber = useMemo(() => {
    const map = new Map<number, string>();
    for (const r of officialStandings?.standings || []) {
      if (r.startNumber > 0 && r.federation) {
        map.set(r.startNumber, r.federation);
      }
    }
    return map;
  }, [officialStandings]);

  const standingsRowByName = useMemo(() => {
    const map = new Map<string, ImportedStandingsResponse['standings'][number]>();
    for (const r of officialStandings?.standings || []) {
      if (r.name) {
        map.set(normalizePlayerKey(r.name), r);
      }
    }
    return map;
  }, [officialStandings]);

  const standingsRowByStartNumber = useMemo(() => {
    const map = new Map<number, ImportedStandingsResponse['standings'][number]>();
    for (const r of officialStandings?.standings || []) {
      if (r.startNumber > 0) {
        map.set(r.startNumber, r);
      }
    }
    return map;
  }, [officialStandings]);

  useEffect(() => {
    if (!open || isTvMode) {
      setSelectedPlayer(null);
    }
  }, [open, isTvMode, activeTournamentId]);

  const openPlayerSheet = useCallback(
    (candidate: SelectedShowroomPlayer) => {
      if (isTvMode) return;
      const trimmed = candidate.name.trim();
      const key = normalizePlayerKey(trimmed);
      if (
        !key ||
        key === 'bye' ||
        key === 'nao emparceirado' ||
        key === 'sem adversario'
      ) {
        return;
      }

      // Resolve startNumber (SNo) and exact match name (SNo first, name fallback)
      let resolvedStartNumber =
        candidate.startNumber && candidate.startNumber > 0 ? candidate.startNumber : undefined;
      let exactName = trimmed;

      if (!resolvedStartNumber) {
        const standing = standingsRowByName.get(key);
        if (standing && standing.startNumber > 0) {
          resolvedStartNumber = standing.startNumber;
        }
      }

      for (const m of activeMatches) {
        const whiteMatches =
          (resolvedStartNumber && m.whiteStartNumber === resolvedStartNumber) ||
          (!resolvedStartNumber && normalizePlayerKey(m.whitePlayerName) === key) ||
          (resolvedStartNumber && !m.whiteStartNumber && normalizePlayerKey(m.whitePlayerName) === key);
        if (whiteMatches) {
          exactName = m.whitePlayerName;
          if (!resolvedStartNumber && m.whiteStartNumber) {
            resolvedStartNumber = m.whiteStartNumber;
          }
          break;
        }
        const blackMatches =
          (resolvedStartNumber && m.blackStartNumber === resolvedStartNumber) ||
          (!resolvedStartNumber && normalizePlayerKey(m.blackPlayerName) === key) ||
          (resolvedStartNumber && !m.blackStartNumber && normalizePlayerKey(m.blackPlayerName) === key);
        if (blackMatches) {
          exactName = m.blackPlayerName;
          if (!resolvedStartNumber && m.blackStartNumber) {
            resolvedStartNumber = m.blackStartNumber;
          }
          break;
        }
      }

      setSelectedPlayer({
        ...candidate,
        startNumber: resolvedStartNumber,
        name: exactName,
      });

      // Lazily warm up server-cached official standings so rank/points appear even if opened from Mesas
      if (activeChessResultsUrl && !officialStandings && !loadingOfficialStandings) {
        void fetchOfficialStandings(false);
      }
    },
    [
      isTvMode,
      activeMatches,
      standingsRowByName,
      activeChessResultsUrl,
      officialStandings,
      loadingOfficialStandings,
      fetchOfficialStandings,
    ],
  );

  const selectedPlayerStandingRow = useMemo(() => {
    if (!selectedPlayer) return null;
    if (selectedPlayer.startNumber && selectedPlayer.startNumber > 0) {
      const bySnr = standingsRowByStartNumber.get(selectedPlayer.startNumber);
      if (bySnr) return bySnr;
    }
    return standingsRowByName.get(normalizePlayerKey(selectedPlayer.name)) || null;
  }, [selectedPlayer, standingsRowByStartNumber, standingsRowByName]);

  const selectedPlayerCurrentMatch = useMemo(() => {
    if (!selectedPlayer) return null;
    const snr =
      (selectedPlayer.startNumber && selectedPlayer.startNumber > 0
        ? selectedPlayer.startNumber
        : undefined) ||
      (selectedPlayerStandingRow?.startNumber && selectedPlayerStandingRow.startNumber > 0
        ? selectedPlayerStandingRow.startNumber
        : undefined);
    if (snr) {
      const bySnr = activeMatches.find(
        (m) => m.whiteStartNumber === snr || m.blackStartNumber === snr,
      );
      if (bySnr) return bySnr;
    }
    const key = normalizePlayerKey(selectedPlayer.name);
    return (
      activeMatches.find(
        (m) =>
          normalizePlayerKey(m.whitePlayerName) === key ||
          normalizePlayerKey(m.blackPlayerName) === key,
      ) || null
    );
  }, [selectedPlayer, selectedPlayerStandingRow, activeMatches]);

  const handleJumpToPlayerBoard = useCallback(
    (match: MatchRecord) => {
      setViewTab('BOARDS');
      setSelectedPlayer(null);
      const slideIdx = slideIndexById.get(match.id);
      if (slideIdx !== undefined) {
        setCarouselIndex(Math.floor(slideIdx / CAROUSEL_PAGE_SIZE));
        setCarouselResetTick((t) => t + 1);
      }
    },
    [slideIndexById],
  );

  const standingsFilterOptions = useMemo(() => {
    const rows = officialStandings?.standings || [];
    let femaleCount = 0;
    const categoryCounts = new Map<string, number>();
    const clubCounts = new Map<string, number>();

    for (const r of rows) {
      if (r.gender === 'F') femaleCount += 1;
      const cat = (r.category || '').trim();
      if (cat) {
        categoryCounts.set(cat, (categoryCounts.get(cat) || 0) + 1);
      }
      const club = (r.clubOrCity || '').trim();
      if (club) {
        clubCounts.set(club, (clubCounts.get(club) || 0) + 1);
      }
    }

    const parseCategoryOrder = (label: string): [number, number, string] => {
      const upper = label.toUpperCase();
      const underMatch = upper.match(/^(?:U|SUB)[- ]?(\d+)$/);
      if (underMatch) return [0, parseInt(underMatch[1], 10), upper];
      const seniorMatch = upper.match(/^(?:S|VET|SEN)[- ]?(\d+)$/);
      if (seniorMatch) return [1, parseInt(seniorMatch[1], 10), upper];
      return [2, 0, upper];
    };

    const categories = Array.from(categoryCounts.entries())
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => {
        const [ag, an, al] = parseCategoryOrder(a.value);
        const [bg, bn, bl] = parseCategoryOrder(b.value);
        if (ag !== bg) return ag - bg;
        if (an !== bn) return an - bn;
        return al.localeCompare(bl, 'pt-BR');
      });

    const clubs = Array.from(clubCounts.entries())
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, 'pt-BR'));

    return {
      totalCount: rows.length,
      femaleCount,
      categories,
      clubs,
      hasAnyFilter: femaleCount > 0 || categories.length > 0 || clubs.length > 1,
    };
  }, [officialStandings]);

  // Reset active category/club filter if no longer present in refreshed standings
  useEffect(() => {
    if (!officialStandings) return;
    if (
      standingsCategoryFilter === 'FEMALE' &&
      standingsFilterOptions.femaleCount === 0
    ) {
      setStandingsCategoryFilter('ALL');
    } else if (
      standingsCategoryFilter !== 'ALL' &&
      standingsCategoryFilter !== 'FEMALE' &&
      !standingsFilterOptions.categories.some((c) => c.value === standingsCategoryFilter)
    ) {
      setStandingsCategoryFilter('ALL');
    }
    if (
      standingsClubFilter !== 'ALL' &&
      !standingsFilterOptions.clubs.some((c) => c.value === standingsClubFilter)
    ) {
      setStandingsClubFilter('ALL');
    }
  }, [officialStandings, standingsCategoryFilter, standingsClubFilter, standingsFilterOptions]);

  const isStandingsCategoryOrClubFiltered =
    !isTvMode && (standingsCategoryFilter !== 'ALL' || standingsClubFilter !== 'ALL');

  const filteredOfficialRows = useMemo(() => {
    const rows = officialStandings?.standings || [];
    if (isTvMode) {
      return rows.map((row) => ({ row, displayRank: row.rank }));
    }

    // 1. Apply Category & Club/UF filters first and assign true category rank
    const groupFiltered = rows
      .filter((r) => {
        if (standingsCategoryFilter === 'FEMALE') {
          if (r.gender !== 'F') return false;
        } else if (standingsCategoryFilter !== 'ALL') {
          if ((r.category || '').trim() !== standingsCategoryFilter) return false;
        }
        if (standingsClubFilter !== 'ALL') {
          if ((r.clubOrCity || '').trim() !== standingsClubFilter) return false;
        }
        return true;
      })
      .map((row, idx) => ({
        row,
        displayRank: isStandingsCategoryOrClubFiltered ? idx + 1 : row.rank,
      }));

    // 2. Apply Favorites & Text search while preserving each player's true category rank
    const term = normalizeSearchText(standingsSearch);
    const filtered = groupFiltered.filter(({ row: r }) => {
      if (favoritesOnly && !isPlayerFavorite(r.name)) return false;
      if (!term) return true;
      return (
        normalizeSearchText(r.name).includes(term) ||
        matchesFederationSearch(r.federation, term) ||
        normalizeSearchText(r.category || '').includes(term) ||
        normalizeSearchText(r.clubOrCity || '').includes(term)
      );
    });

    if (favoriteKeySet.size > 0) {
      return [...filtered].sort((a, b) => {
        const aFav = isPlayerFavorite(a.row.name) ? 0 : 1;
        const bFav = isPlayerFavorite(b.row.name) ? 0 : 1;
        if (aFav !== bFav) return aFav - bFav;
        return a.displayRank - b.displayRank;
      });
    }
    return filtered;
  }, [
    officialStandings,
    standingsSearch,
    standingsCategoryFilter,
    standingsClubFilter,
    isStandingsCategoryOrClubFiltered,
    isTvMode,
    favoritesOnly,
    favoriteKeySet.size,
    isPlayerFavorite,
  ]);

  const activeStandingsTotal = filteredOfficialRows.length;

  // Reset scroll to top whenever TV Mode switches tabs or tournament/round
  useEffect(() => {
    if (!open || !isTvMode) return;
    if (scrollBodyRef.current) {
      scrollBodyRef.current.scrollTop = 0;
    }
  }, [open, isTvMode, viewTab, activeTournamentId, activeRoundNumber]);

  // Reset independent boards list/grid scroll in TV Mode when filters/layout/round change
  useEffect(() => {
    if (!open || !isTvMode || viewTab !== 'BOARDS') return;
    if (boardListScrollRef.current) {
      boardListScrollRef.current.scrollTop = 0;
    }
  }, [open, isTvMode, viewTab, activeTournamentId, activeRoundNumber, boardLayout, boardStatusFilter]);

  // TV Mode optional auto-switch: stay 60s on Mesas, then switch to full Classificação
  useEffect(() => {
    if (!open || !isTvMode || !tvAutoRotateTabs || viewTab !== 'BOARDS') return;
    const timer = window.setTimeout(() => {
      setViewTab('STANDINGS');
    }, 60000);
    return () => window.clearTimeout(timer);
  }, [open, isTvMode, tvAutoRotateTabs, viewTab]);

  // TV Mode clean kiosk mode: auto-hide controls & cursor after 6s without mouse/keyboard activity
  useEffect(() => {
    if (!open || !isTvMode) {
      setTvControlsHidden(false);
      return;
    }

    const TV_IDLE_HIDE_MS = 6000;
    let idleTimer: number | null = null;
    let isHiddenLocal = false;
    let lastResetAt = 0;

    const scheduleHide = () => {
      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
      }
      lastResetAt = Date.now();
      idleTimer = window.setTimeout(() => {
        const activeTag = document.activeElement?.tagName;
        if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') {
          return;
        }
        isHiddenLocal = true;
        setTvControlsHidden(true);
      }, TV_IDLE_HIDE_MS);
    };

    const handleUserActivity = () => {
      if (isHiddenLocal) {
        isHiddenLocal = false;
        setTvControlsHidden(false);
        scheduleHide();
        return;
      }
      if (Date.now() - lastResetAt > 250) {
        scheduleHide();
      }
    };

    const handleFocusOut = () => {
      scheduleHide();
    };

    setTvControlsHidden(false);
    scheduleHide();

    window.addEventListener('mousemove', handleUserActivity, { passive: true });
    window.addEventListener('mousedown', handleUserActivity, { passive: true });
    window.addEventListener('pointerdown', handleUserActivity, { passive: true });
    window.addEventListener('touchstart', handleUserActivity, { passive: true });
    window.addEventListener('keydown', handleUserActivity);
    window.addEventListener('focusout', handleFocusOut);

    return () => {
      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
      }
      window.removeEventListener('mousemove', handleUserActivity);
      window.removeEventListener('mousedown', handleUserActivity);
      window.removeEventListener('pointerdown', handleUserActivity);
      window.removeEventListener('touchstart', handleUserActivity);
      window.removeEventListener('keydown', handleUserActivity);
      window.removeEventListener('focusout', handleFocusOut);
    };
  }, [open, isTvMode]);

  const hasActiveBoardMatches = activeMatches.length > 0;

  // TV Mode smooth auto-scroll through the boards Grid/List from top to bottom
  useEffect(() => {
    if (!open || !isTvMode || viewTab !== 'BOARDS') return;
    if (allowSelection && (loadingTournaments || loadingMatches)) return;
    if (loadError || !hasActiveBoardMatches) return;
    if (tvBoardsAutoScrollPaused) return;

    const el = boardListScrollRef.current;
    if (!el) return;

    const TOP_PAUSE_MS = 3000;
    const BOTTOM_PAUSE_MS = 3000;
    const MANUAL_HOLD_MS = 2200;
    const SCROLL_SPEED_PX_PER_SEC = 34;

    let rafId = 0;
    let lastTime = performance.now();
    let virtualTop = el.scrollTop;
    let phase: 'TOP_PAUSE' | 'SCROLLING' | 'BOTTOM_PAUSE' =
      el.scrollTop <= 4 ? 'TOP_PAUSE' : 'SCROLLING';
    let phaseElapsedMs = 0;
    let manualHoldMs = 0;

    const onManualScrollIntent = () => {
      manualHoldMs = MANUAL_HOLD_MS;
    };

    el.addEventListener('wheel', onManualScrollIntent, { passive: true });
    el.addEventListener('touchstart', onManualScrollIntent, { passive: true });
    el.addEventListener('touchmove', onManualScrollIntent, { passive: true });
    el.addEventListener('pointerdown', onManualScrollIntent, { passive: true });

    const step = (now: number) => {
      // Cap frame delta (~2 frames) so background React renders/polls never cause jumps
      const dtMs = Math.min(34, Math.max(0, now - lastTime));
      lastTime = now;

      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      if (maxScroll <= 4) {
        virtualTop = 0;
        phase = 'TOP_PAUSE';
        phaseElapsedMs = 0;
        rafId = window.requestAnimationFrame(step);
        return;
      }

      // Keep virtualTop safely inside dynamic maxScroll (e.g. when filter bar hides/shows)
      if (virtualTop > maxScroll) {
        virtualTop = maxScroll;
      }

      // While user is actively scrolling manually, follow their exact scrollTop without fighting
      if (manualHoldMs > 0) {
        manualHoldMs = Math.max(0, manualHoldMs - dtMs);
        virtualTop = el.scrollTop;
        if (el.scrollTop <= 4) {
          phase = 'TOP_PAUSE';
          phaseElapsedMs = 0;
        } else if (el.scrollTop >= maxScroll - 2) {
          phase = 'BOTTOM_PAUSE';
          phaseElapsedMs = 0;
        } else {
          phase = 'SCROLLING';
        }
        rafId = window.requestAnimationFrame(step);
        return;
      }

      // Detect programmatic reset to top (e.g. "Topo" button or filter/round change)
      if (phase !== 'TOP_PAUSE' && el.scrollTop <= 2 && virtualTop > 16) {
        virtualTop = 0;
        phase = 'TOP_PAUSE';
        phaseElapsedMs = 0;
        rafId = window.requestAnimationFrame(step);
        return;
      }

      if (phase === 'TOP_PAUSE') {
        phaseElapsedMs += dtMs;
        if (phaseElapsedMs >= TOP_PAUSE_MS) {
          phase = 'SCROLLING';
          virtualTop = el.scrollTop;
          phaseElapsedMs = 0;
        }
      } else if (phase === 'SCROLLING') {
        virtualTop = Math.min(maxScroll, virtualTop + (SCROLL_SPEED_PX_PER_SEC * dtMs) / 1000);
        el.scrollTop = virtualTop;

        if (virtualTop >= maxScroll - 1 || el.scrollTop >= maxScroll - 1) {
          phase = 'BOTTOM_PAUSE';
          phaseElapsedMs = 0;
        }
      } else if (phase === 'BOTTOM_PAUSE') {
        phaseElapsedMs += dtMs;
        if (phaseElapsedMs >= BOTTOM_PAUSE_MS) {
          el.scrollTop = 0;
          virtualTop = 0;
          phase = 'TOP_PAUSE';
          phaseElapsedMs = 0;
        }
      }

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
      el.removeEventListener('wheel', onManualScrollIntent);
      el.removeEventListener('touchstart', onManualScrollIntent);
      el.removeEventListener('touchmove', onManualScrollIntent);
      el.removeEventListener('pointerdown', onManualScrollIntent);
    };
  }, [
    open,
    isTvMode,
    viewTab,
    allowSelection,
    loadingTournaments,
    loadingMatches,
    loadError,
    hasActiveBoardMatches,
    boardLayout,
    boardStatusFilter,
    activeTournamentId,
    activeRoundNumber,
    tvBoardsAutoScrollPaused,
  ]);

  // TV Mode smooth auto-scroll through ALL standings rows from top to bottom
  useEffect(() => {
    if (!open || !isTvMode || viewTab !== 'STANDINGS') return;

    if (loadingOfficialStandings) return;

    if (activeStandingsTotal === 0) {
      if (!tvAutoRotateTabs) return;
      const fallbackTimer = window.setTimeout(() => {
        setViewTab('BOARDS');
      }, 8000);
      return () => window.clearTimeout(fallbackTimer);
    }

    if (standingsPaused) return;

    const el = scrollBodyRef.current;
    if (!el) return;

    const TOP_PAUSE_MS = 2500;
    const BOTTOM_PAUSE_MS = 2500;
    const NO_SCROLL_DWELL_MS = 12000;
    const SCROLL_SPEED_PX_PER_SEC = 44;

    let rafId = 0;
    let lastTime = performance.now();
    let virtualTop = el.scrollTop;
    let lastAppliedScrollTop = el.scrollTop;
    let phase: 'TOP_PAUSE' | 'SCROLLING' | 'BOTTOM_PAUSE' =
      el.scrollTop <= 4 ? 'TOP_PAUSE' : 'SCROLLING';
    let phaseElapsedMs = 0;

    const step = (now: number) => {
      const dtMs = Math.min(100, Math.max(0, now - lastTime));
      lastTime = now;

      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);

      if (maxScroll <= 4) {
        if (tvAutoRotateTabs) {
          phaseElapsedMs += dtMs;
          if (phaseElapsedMs >= NO_SCROLL_DWELL_MS) {
            setViewTab('BOARDS');
            return;
          }
        }
        rafId = window.requestAnimationFrame(step);
        return;
      }

      if (phase === 'TOP_PAUSE') {
        if (el.scrollTop > 4) {
          phase = 'SCROLLING';
          virtualTop = el.scrollTop;
          lastAppliedScrollTop = el.scrollTop;
          phaseElapsedMs = 0;
        } else {
          phaseElapsedMs += dtMs;
          if (phaseElapsedMs >= TOP_PAUSE_MS) {
            phase = 'SCROLLING';
            virtualTop = el.scrollTop;
            lastAppliedScrollTop = el.scrollTop;
            phaseElapsedMs = 0;
          }
        }
      } else if (phase === 'SCROLLING') {
        // Respect manual wheel/touch scrolling smoothly
        if (Math.abs(el.scrollTop - lastAppliedScrollTop) > 4) {
          virtualTop = el.scrollTop;
        }
        virtualTop = Math.min(maxScroll, virtualTop + (SCROLL_SPEED_PX_PER_SEC * dtMs) / 1000);
        el.scrollTop = virtualTop;
        lastAppliedScrollTop = el.scrollTop;

        if (virtualTop >= maxScroll - 1 || el.scrollTop >= maxScroll - 1) {
          phase = 'BOTTOM_PAUSE';
          phaseElapsedMs = 0;
        }
      } else if (phase === 'BOTTOM_PAUSE') {
        if (el.scrollTop < maxScroll - 12) {
          phase = 'SCROLLING';
          virtualTop = el.scrollTop;
          lastAppliedScrollTop = el.scrollTop;
          phaseElapsedMs = 0;
        } else {
          phaseElapsedMs += dtMs;
          if (phaseElapsedMs >= BOTTOM_PAUSE_MS) {
            if (tvAutoRotateTabs) {
              setViewTab('BOARDS');
              return;
            }
            el.scrollTop = 0;
            virtualTop = 0;
            lastAppliedScrollTop = 0;
            phase = 'TOP_PAUSE';
            phaseElapsedMs = 0;
          }
        }
      }

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    open,
    isTvMode,
    viewTab,
    standingsPaused,
    loadingOfficialStandings,
    activeStandingsTotal,
    tvAutoRotateTabs,
  ]);

  // Lazy-generate QR Code locally only when TV Mode and QR overlay are active
  useEffect(() => {
    if (!open || !isTvMode || !showTvQr) {
      setTvQrDataUrl('');
      return;
    }

    let cancelled = false;
    const publicUrl = activeTournamentId
      ? buildShowroomPublicUrl(activeTournamentId)
      : typeof window !== 'undefined'
        ? window.location.href
        : '';

    if (!publicUrl) {
      setTvQrDataUrl('');
      return;
    }

    import('qrcode')
      .then(({ default: QRCode }) =>
        QRCode.toDataURL(publicUrl, {
          width: 240,
          margin: 1,
          errorCorrectionLevel: 'M',
          color: {
            dark: '#0F1E36',
            light: '#FFFFFF',
          },
        }),
      )
      .then((dataUrl) => {
        if (!cancelled) {
          setTvQrDataUrl(dataUrl);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTvQrDataUrl('');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, isTvMode, showTvQr, activeTournamentId]);

  // Detect newly approved boards in real time while TV Mode is active
  useEffect(() => {
    if (!open || !isTvMode) {
      seenApprovedContextRef.current = {
        key: '',
        initialized: false,
        approvedMap: new Map(),
      };
      setTvAlertQueue([]);
      return;
    }

    const contextKey = `${activeTournamentId || 'external'}:${activeRoundNumber}`;
    if (seenApprovedContextRef.current.key !== contextKey) {
      seenApprovedContextRef.current = {
        key: contextKey,
        initialized: false,
        approvedMap: new Map(),
      };
      setTvAlertQueue([]);
    }

    if (allowSelection && (loadingTournaments || loadingMatches || !hasResolvedRound)) {
      return;
    }

    const currentApproved = new Map<string, string>();
    for (const m of activeMatches) {
      if (!isNonPlayableMatch(m) && m.status === 'APROVADO' && m.submittedResult) {
        currentApproved.set(m.id, m.submittedResult);
      }
    }

    if (!seenApprovedContextRef.current.initialized) {
      seenApprovedContextRef.current = {
        key: contextKey,
        initialized: true,
        approvedMap: currentApproved,
      };
      return;
    }

    const prevMap = seenApprovedContextRef.current.approvedMap;
    const newlyApproved: TvResultAlert[] = [];

    for (const m of activeMatches) {
      if (isNonPlayableMatch(m) || m.status !== 'APROVADO' || !m.submittedResult) {
        continue;
      }
      const prevResult = prevMap.get(m.id);
      if (prevResult !== m.submittedResult) {
        newlyApproved.push({
          key: `${m.id}:${m.submittedResult}:${Date.now()}`,
          boardNumber: m.boardNumber,
          whitePlayerName: m.whitePlayerName,
          blackPlayerName: m.blackPlayerName,
          whiteTitle: m.whiteTitle,
          blackTitle: m.blackTitle,
          result: m.submittedResult,
          isCorrection: Boolean(prevResult),
        });
      }
    }

    seenApprovedContextRef.current.approvedMap = currentApproved;

    if (tvAlertsEnabled && newlyApproved.length > 0) {
      newlyApproved.sort((a, b) => a.boardNumber - b.boardNumber);
      setTvAlertQueue((prev) => {
        const existingSignatures = new Set(prev.map((item) => `${item.boardNumber}:${item.result}`));
        const uniqueNext = newlyApproved.filter(
          (item) => !existingSignatures.has(`${item.boardNumber}:${item.result}`),
        );
        if (uniqueNext.length === 0) return prev;
        return [...prev, ...uniqueNext].slice(0, 30);
      });
    }
  }, [
    open,
    isTvMode,
    activeTournamentId,
    activeRoundNumber,
    allowSelection,
    loadingTournaments,
    loadingMatches,
    hasResolvedRound,
    activeMatches,
    tvAlertsEnabled,
  ]);

  useEffect(() => {
    if (!tvAlertsEnabled) {
      setTvAlertQueue([]);
    }
  }, [tvAlertsEnabled]);

  const activeTvAlert = isTvMode && tvAlertsEnabled ? tvAlertQueue[0] ?? null : null;

  useEffect(() => {
    if (!open || !isTvMode || !tvAlertsEnabled || !activeTvAlert) return;
    const timer = window.setTimeout(() => {
      setTvAlertQueue((prev) => prev.slice(1));
    }, 7500);
    return () => window.clearTimeout(timer);
  }, [open, isTvMode, tvAlertsEnabled, activeTvAlert]);

  if (!open) return null;

  const totalSlides = showroomSlides.length;
  const safePageIndex = totalCarouselPages > 0 ? carouselIndex % totalCarouselPages : 0;
  const pageStartIndex = safePageIndex * CAROUSEL_PAGE_SIZE;
  const currentSlides =
    totalSlides > 0
      ? showroomSlides.slice(pageStartIndex, pageStartIndex + CAROUSEL_PAGE_SIZE)
      : [];
  const featuredSlideIdSet = new Set(currentSlides.map((s) => s.id));
  const slideRangeStart = pageStartIndex + 1;
  const slideRangeEnd = pageStartIndex + currentSlides.length;

  const isLoading = allowSelection && (loadingTournaments || loadingMatches);
  const isTvBoardsPinnedLayout =
    isTvMode && viewTab === 'BOARDS' && !loadError && !isLoading && activeMatches.length > 0;
  const isTvUiHidden = isTvMode && tvControlsHidden;
  const hasAnySlideFederation =
    standingsFedByStartNumber.size > 0 ||
    standingsFedByName.size > 0 ||
    showroomSlides.some((s) => Boolean(s.whiteFederation || s.blackFederation));

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center ${
        isTvMode
          ? 'bg-slate-950 p-0'
          : 'bg-slate-950/75 backdrop-blur-xs p-2 sm:p-6'
      }`}
    >
      <div
        ref={containerRef}
        className={
          isTvMode
            ? `relative w-screen h-[100dvh] bg-slate-950 text-white flex flex-col overflow-hidden ${
                isTvUiHidden ? 'cursor-none' : ''
              }`
            : 'relative max-w-7xl w-full max-h-[96vh] sm:max-h-[94vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden'
        }
      >
        {/* Modal / TV Header */}
        <div
          className={
            isTvMode
              ? 'px-4 py-2.5 sm:px-6 sm:py-3 border-b border-slate-800/90 flex flex-col gap-2 bg-slate-950 shrink-0'
              : 'px-3.5 py-3 sm:px-5 sm:py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col gap-2.5 sm:gap-3 bg-slate-50/80 dark:bg-slate-950/70 shrink-0'
          }
        >
          <div className="flex items-start sm:items-center justify-between gap-2.5 sm:gap-4 w-full">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
                {isTvMode ? (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-mono font-bold uppercase tracking-wider bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    Ao vivo
                  </span>
                ) : (
                  <MonitorPlay className="w-4 h-4 sm:w-5 sm:h-5 text-[#0F1E36] dark:text-slate-100 shrink-0" />
                )}
                <h2
                  className={`font-display font-bold truncate ${
                    isTvMode
                      ? 'text-lg sm:text-2xl text-white'
                      : 'text-base sm:text-lg text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {activeTournamentName}
                </h2>
                <span
                  className={`hidden sm:inline-flex shrink-0 px-2.5 py-0.5 rounded-md text-xs font-mono font-semibold whitespace-nowrap ${
                    isTvMode
                      ? 'bg-slate-800 text-white border border-slate-700'
                      : 'bg-[#0F1E36] text-white dark:bg-slate-100 dark:text-slate-900'
                  }`}
                >
                  {allowSelection && !hasResolvedRound && loadingMatches
                    ? 'Rodada ...'
                    : `Rodada ${activeRoundNumber}`}
                </span>
              </div>
              <p
                className={`text-[11px] sm:text-xs mt-0.5 truncate tabular-nums ${
                  isTvMode ? 'text-slate-400' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <span className="sm:hidden">
                  {isTvMode ? 'TV' : 'Ao vivo'} ·{' '}
                  {allowSelection && !hasResolvedRound && loadingMatches
                    ? 'R...'
                    : `R${activeRoundNumber}`}{' '}
                  · {metrics.approved}/{metrics.total} aprovadas ({metrics.completionPct}%)
                </span>
                <span className="hidden sm:inline">
                  {isTvMode ? 'Modo TV' : 'Showroom ao vivo'} · {metrics.approved}/{metrics.total}{' '}
                  mesas aprovadas ({metrics.completionPct}%)
                </span>
              </p>
            </div>

            <div
              className={`flex items-center gap-1.5 sm:gap-2 shrink-0 transition-opacity duration-300 ${
                isTvUiHidden ? 'opacity-0 pointer-events-none' : 'opacity-100'
              }`}
            >
              {/* Desktop View Mode Switcher */}
              <div
                role="tablist"
                aria-label="Modo de exibição do Showroom"
                className={`hidden md:inline-flex items-center p-1 rounded-lg border ${
                  isTvMode
                    ? 'bg-slate-900 border-slate-700'
                    : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewTab === 'BOARDS'}
                  onClick={() => setViewTab('BOARDS')}
                  className={`min-h-[32px] inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    viewTab === 'BOARDS'
                      ? isTvMode
                        ? 'bg-white text-slate-950'
                        : 'bg-[#0F1E36] text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs'
                      : isTvMode
                        ? 'text-slate-300 hover:text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <MonitorPlay className="w-3.5 h-3.5" />
                  <span>Mesas</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewTab === 'STANDINGS'}
                  onClick={() => setViewTab('STANDINGS')}
                  className={`min-h-[32px] inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    viewTab === 'STANDINGS'
                      ? isTvMode
                        ? 'bg-white text-slate-950'
                        : 'bg-[#0F1E36] text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs'
                      : isTvMode
                        ? 'text-slate-300 hover:text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Trophy className="w-3.5 h-3.5" />
                  <span>Classificação</span>
                </button>
              </div>

              {isTvMode && (
                <button
                  type="button"
                  onClick={() => setTvAutoRotateTabs((prev) => !prev)}
                  title="Alternar automaticamente entre Mesas (60s) e Classificação completa (rolagem automática até o fim)"
                  className={`min-h-[40px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors whitespace-nowrap ${
                    tvAutoRotateTabs
                      ? 'bg-emerald-600/25 border-emerald-500/60 text-emerald-200'
                      : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700'
                  }`}
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${tvAutoRotateTabs ? 'animate-spin' : ''}`}
                    style={tvAutoRotateTabs ? { animationDuration: '6s' } : undefined}
                  />
                  <span className="hidden md:inline">
                    {tvAutoRotateTabs ? 'Alternando TV' : 'Alternar telas'}
                  </span>
                </button>
              )}

              {isTvMode && wakeLockSupported && (
                <button
                  type="button"
                  onClick={() => setTvWakeLockEnabled((prev) => !prev)}
                  aria-pressed={tvWakeLockEnabled}
                  aria-label={
                    tvWakeLockEnabled
                      ? 'Desativar tela sempre ativa no Modo TV'
                      : 'Manter tela sempre ativa no Modo TV'
                  }
                  title={
                    wakeLockActive
                      ? 'Tela sempre ativa ligada (impede bloqueio automático)'
                      : 'Manter tela sempre ativa no Modo TV'
                  }
                  className={`min-h-[40px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors whitespace-nowrap ${
                    tvWakeLockEnabled
                      ? wakeLockActive
                        ? 'bg-emerald-600/20 border-emerald-500/50 text-emerald-200'
                        : 'bg-slate-800 border-slate-600 text-slate-200'
                      : 'bg-slate-900 hover:bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden md:inline">Tela ativa</span>
                </button>
              )}

              {isTvMode && (
                <button
                  type="button"
                  onClick={() => setTvAlertsEnabled((prev) => !prev)}
                  aria-pressed={tvAlertsEnabled}
                  aria-label={
                    tvAlertsEnabled
                      ? 'Desativar alertas de resultados na TV'
                      : 'Ativar alertas de resultados na TV'
                  }
                  title={
                    tvAlertsEnabled
                      ? 'Alertas ao vivo de resultados aprovados ligados'
                      : 'Alertas ao vivo de resultados aprovados desligados'
                  }
                  className={`inline-flex min-h-[40px] sm:min-h-[38px] items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors whitespace-nowrap ${
                    tvAlertsEnabled
                      ? 'bg-emerald-600/20 border-emerald-500/50 text-emerald-200'
                      : 'bg-slate-900 hover:bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {tvAlertsEnabled ? (
                    <Bell className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <BellOff className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="hidden md:inline">Alertas</span>
                </button>
              )}

              {isTvMode && (
                <button
                  type="button"
                  onClick={() => setShowTvQr((prev) => !prev)}
                  aria-pressed={showTvQr}
                  aria-label={showTvQr ? 'Ocultar QR Code no Modo TV' : 'Exibir QR Code no Modo TV'}
                  title={showTvQr ? 'Ocultar QR Code suspenso no canto' : 'Exibir QR Code suspenso no canto'}
                  className={`inline-flex min-h-[40px] sm:min-h-[38px] items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors whitespace-nowrap ${
                    showTvQr
                      ? 'bg-slate-800 border-slate-600 text-white'
                      : 'bg-slate-900 hover:bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">QR</span>
                </button>
              )}

              {isTvMode && !isNativeFullscreen && fullscreenSupported && (
                <button
                  type="button"
                  onClick={() => void requestNativeFullscreen()}
                  aria-label="Ativar tela cheia do navegador"
                  title="Expandir para tela cheia do navegador"
                  className="inline-flex min-h-[40px] sm:min-h-[38px] items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-200 border border-emerald-500/50 cursor-pointer whitespace-nowrap transition-colors"
                >
                  <Maximize2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Tela cheia</span>
                </button>
              )}

              {!isTvMode && activeTournamentId && (
                <button
                  type="button"
                  onClick={() => {
                    const shareUrl =
                      viewTab === 'STANDINGS'
                        ? buildShowroomPublicUrl(activeTournamentId, { tab: 'STANDINGS' })
                        : buildShowroomPublicUrl(activeTournamentId, {
                            roundNumber: activeRoundNumber,
                          });
                    const markCopied = () => {
                      setLinkCopied(true);
                      window.setTimeout(() => setLinkCopied(false), 2200);
                    };
                    if (navigator.clipboard?.writeText) {
                      navigator.clipboard.writeText(shareUrl).then(markCopied).catch(() => {
                        const input = document.createElement('input');
                        input.value = shareUrl;
                        document.body.appendChild(input);
                        input.select();
                        document.execCommand('copy');
                        document.body.removeChild(input);
                        markCopied();
                      });
                    } else {
                      const input = document.createElement('input');
                      input.value = shareUrl;
                      document.body.appendChild(input);
                      input.select();
                      document.execCommand('copy');
                      document.body.removeChild(input);
                      markCopied();
                    }
                  }}
                  aria-label={
                    viewTab === 'STANDINGS'
                      ? 'Copiar link direto da classificação'
                      : `Copiar link direto da Rodada ${activeRoundNumber}`
                  }
                  title={
                    viewTab === 'STANDINGS'
                      ? 'Copiar link direto para a Classificação'
                      : `Copiar link direto para a Rodada ${activeRoundNumber}`
                  }
                  className={`min-h-[40px] min-w-[40px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer whitespace-nowrap transition-colors ${
                    linkCopied
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  {linkCopied ? (
                    <>
                      <Check className="w-4 h-4 shrink-0" />
                      <span className="hidden lg:inline">Link copiado</span>
                    </>
                  ) : (
                    <>
                      <Link2 className="w-4 h-4 shrink-0" />
                      <span className="hidden lg:inline">Copiar link</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => void (isTvMode ? exitTvMode() : enterTvMode())}
                aria-label={isTvMode ? 'Sair do Modo TV' : 'Abrir em Modo TV'}
                title={isTvMode ? 'Sair do Modo TV (Esc)' : 'Abrir em Tela Cheia (Modo TV)'}
                className={
                  isTvMode
                    ? 'min-h-[40px] min-w-[40px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 cursor-pointer whitespace-nowrap'
                    : 'min-h-[40px] min-w-[40px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 cursor-pointer whitespace-nowrap'
                }
              >
                {isTvMode ? (
                  <>
                    <Minimize2 className="w-4 h-4 shrink-0" />
                    <span className="hidden sm:inline">Sair do Modo TV</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-4 h-4 shrink-0" />
                    <span className="hidden sm:inline">Modo TV</span>
                  </>
                )}
              </button>

              {!isTvMode && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Fechar Showroom"
                  className="min-h-[40px] min-w-[40px] sm:min-h-[38px] sm:min-w-[38px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              )}
            </div>
          </div>

          {/* Mobile / Tablet Full-Width View Switcher */}
          <div
            role="tablist"
            aria-label="Modo de exibição do Showroom"
            className={`md:hidden ${isTvUiHidden ? 'hidden' : 'grid'} grid-cols-2 gap-1 p-1 rounded-lg border w-full ${
              isTvMode
                ? 'bg-slate-900 border-slate-700'
                : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-700'
            }`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewTab === 'BOARDS'}
              onClick={() => setViewTab('BOARDS')}
              className={`min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                viewTab === 'BOARDS'
                  ? isTvMode
                    ? 'bg-white text-slate-950'
                    : 'bg-[#0F1E36] text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs'
                  : isTvMode
                    ? 'text-slate-300 hover:text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <MonitorPlay className="w-3.5 h-3.5 shrink-0" />
              <span>Mesas</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewTab === 'STANDINGS'}
              onClick={() => setViewTab('STANDINGS')}
              className={`min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                viewTab === 'STANDINGS'
                  ? isTvMode
                    ? 'bg-white text-slate-950'
                    : 'bg-[#0F1E36] text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs'
                  : isTvMode
                    ? 'text-slate-300 hover:text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Trophy className="w-3.5 h-3.5 shrink-0" />
              <span>Classificação</span>
            </button>
          </div>

          {allowSelection && !isTvMode && (
            <div className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-12 gap-2 sm:gap-3">
              <div className="sm:col-span-8 min-w-0">
                <label htmlFor="showroom-tournament" className="sr-only">
                  Selecionar torneio
                </label>
                <select
                  id="showroom-tournament"
                  value={selectedTournamentId}
                  onChange={(e) => {
                    setSelectedTournamentId(e.target.value);
                    setRoundResolutionMode('AUTO');
                    setHasResolvedRound(false);
                  }}
                  disabled={loadingTournaments || tournaments.length === 0}
                  className="w-full min-h-[40px] px-2.5 sm:px-3 py-2 text-xs sm:text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200 truncate"
                >
                  {tournaments.length === 0 && (
                    <option value="">
                      {loadingTournaments ? 'Carregando torneios...' : 'Nenhum torneio cadastrado'}
                    </option>
                  )}
                  {tournaments.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="w-28 sm:w-full sm:col-span-4">
                <label htmlFor="showroom-round" className="sr-only">
                  Selecionar rodada
                </label>
                <select
                  id="showroom-round"
                  value={selectedTournamentId ? selectedRound : ''}
                  onChange={(e) => {
                    setRoundResolutionMode('MANUAL');
                    setSelectedRound(Number(e.target.value));
                    setHasResolvedRound(true);
                  }}
                  disabled={!selectedTournamentId}
                  className="w-full min-h-[40px] px-2.5 sm:px-3 py-2 text-xs sm:text-sm font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200 disabled:opacity-60"
                >
                  {roundOptions.length === 0 && <option value="">—</option>}
                  {roundOptions.map((r) => (
                    <option key={r} value={r}>
                      Rodada {r}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </div>

        {/* Live Referee Announcement Top Banner (TV Mode only) */}
        <AnimatePresence initial={false}>
          {isTvMode && tvBanner && tvBanner.active && tvBanner.message.trim() && (
            <motion.div
              key={`${tvBanner.tone}-${tvBanner.message}`}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.28, ease: 'easeOut' }}
              role="status"
              aria-live="polite"
              className={`shrink-0 overflow-hidden border-b ${
                tvBanner.tone === 'WARNING'
                  ? 'bg-amber-950/95 border-amber-500/50 text-amber-50'
                  : 'bg-sky-950/95 border-sky-500/40 text-sky-50'
              }`}
            >
              <div className="px-4 py-2 sm:px-6 lg:px-8 flex items-center gap-3">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-mono font-bold uppercase tracking-wider shrink-0 ${
                    tvBanner.tone === 'WARNING'
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-sky-500/20 text-sky-200 border border-sky-400/40'
                  }`}
                >
                  {tvBanner.tone === 'WARNING' ? (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Megaphone className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>Aviso da Arbitragem</span>
                </span>

                <div
                  ref={tvBannerViewportRef}
                  className="relative flex-1 min-w-0 overflow-hidden flex items-center"
                >
                  {/* Hidden exact-typography probe for overflow detection */}
                  <span
                    ref={tvBannerMeasureRef}
                    aria-hidden="true"
                    className="invisible pointer-events-none absolute whitespace-nowrap text-sm sm:text-base font-semibold tracking-tight"
                  >
                    {tvBanner.message}
                  </span>

                  {tvBannerShouldMarquee ? (
                    <div
                      className="tv-ticker-track text-sm sm:text-base font-semibold tracking-tight whitespace-nowrap"
                      style={
                        {
                          '--tv-ticker-duration': `${Math.max(
                            18,
                            Math.round(tvBanner.message.length * 0.22),
                          )}s`,
                        } as React.CSSProperties
                      }
                    >
                      <span className="pr-12">{tvBanner.message}</span>
                      <span
                        aria-hidden="true"
                        className={`pr-12 ${
                          tvBanner.tone === 'WARNING' ? 'text-amber-400/70' : 'text-sky-400/70'
                        }`}
                      >
                        •
                      </span>
                      <span aria-hidden="true" className="pr-12">
                        {tvBanner.message}
                      </span>
                      <span
                        aria-hidden="true"
                        className={`pr-12 ${
                          tvBanner.tone === 'WARNING' ? 'text-amber-400/70' : 'text-sky-400/70'
                        }`}
                      >
                        •
                      </span>
                    </div>
                  ) : (
                    <p className="w-full text-sm sm:text-base font-semibold tracking-tight whitespace-nowrap truncate">
                      {tvBanner.message}
                    </p>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Scrollable Showroom Body */}
        <div
          ref={scrollBodyRef}
          className={
            isTvBoardsPinnedLayout
              ? 'flex-1 min-h-0 overflow-hidden flex flex-col gap-4 w-full px-4 pt-4 pb-0 sm:px-6 sm:pt-5 lg:px-8 lg:pt-6'
              : `flex-1 overflow-y-auto no-scrollbar space-y-6 ${
                  isTvMode
                    ? `w-full px-4 py-4 sm:px-6 sm:py-5 lg:px-8 lg:py-6 ${
                        showTvQr && tvQrDataUrl ? 'pb-36 sm:pb-44' : ''
                      }`
                    : 'p-4 sm:p-6'
                }`
          }
        >
          {viewTab === 'STANDINGS' ? (
            <div className="space-y-4">
              {/* Official Standings Controls */}
              <div
                className={`space-y-3 p-4 rounded-xl border ${
                  isTvMode
                    ? 'bg-slate-900/70 border-slate-800 text-slate-100'
                    : 'bg-slate-50/80 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border ${
                        isTvMode
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                          : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900'
                      }`}
                    >
                      <Globe className="w-3.5 h-3.5" />
                      Oficial · Chess-Results
                    </span>

                    {activeChessResultsUrl && !isTvMode && (
                      <button
                        type="button"
                        disabled={loadingOfficialStandings}
                        onClick={() => void fetchOfficialStandings(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${loadingOfficialStandings ? 'animate-spin' : ''}`}
                        />
                        Atualizar
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {!isTvMode ? (
                      <>
                        {favoriteNames.length > 0 && (
                          <button
                            type="button"
                            aria-pressed={favoritesOnly}
                            onClick={() => setFavoritesOnly((prev) => !prev)}
                            title="Mostrar apenas jogadores favoritados"
                            className={`min-h-[36px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                              favoritesOnly
                                ? 'bg-amber-500 text-slate-950 border-amber-500 font-semibold'
                                : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            <Star
                              className={`w-3.5 h-3.5 shrink-0 ${
                                favoritesOnly
                                  ? 'fill-slate-950 text-slate-950'
                                  : 'fill-amber-400 text-amber-500'
                              }`}
                            />
                            <span>Favoritos ({standingsFavoritesCount || favoriteNames.length})</span>
                          </button>
                        )}
                        {activeChessResultsUrl && standingsFilterOptions.clubs.length > 1 && (
                          <select
                            aria-label="Filtrar por clube ou estado"
                            value={standingsClubFilter}
                            onChange={(e) => setStandingsClubFilter(e.target.value)}
                            className="min-h-[36px] px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100 cursor-pointer"
                          >
                            <option value="ALL">Clube/UF: Todos</option>
                            {standingsFilterOptions.clubs.map((club) => (
                              <option key={club.value} value={club.value}>
                                {club.value} ({club.count})
                              </option>
                            ))}
                          </select>
                        )}
                        {activeChessResultsUrl && (
                          <div className="relative w-full sm:w-56">
                            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              value={standingsSearch}
                              onChange={(e) => setStandingsSearch(e.target.value)}
                              placeholder="Filtrar jogador ou clube..."
                              className="w-full min-h-[36px] pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                            />
                          </div>
                        )}
                      </>
                    ) : (
                      activeStandingsTotal > 0 && (
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono text-slate-300 tabular-nums">
                            {activeStandingsTotal}{' '}
                            {activeStandingsTotal === 1 ? 'jogador' : 'jogadores'}
                          </span>
                          <span className="text-slate-700">·</span>
                          <span className="text-[11px] font-mono text-slate-400">
                            {standingsPaused ? 'Rolagem pausada' : 'Rolagem automática'}
                          </span>
                          <div
                            className={`inline-flex items-center gap-2 transition-all duration-300 overflow-hidden ${
                              isTvUiHidden ? 'max-w-0 opacity-0 pointer-events-none -ml-2' : 'max-w-44 opacity-100'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setStandingsPaused((p) => !p)}
                              aria-label={standingsPaused ? 'Retomar rolagem automática' : 'Pausar rolagem automática'}
                              title={standingsPaused ? 'Retomar rolagem automática' : 'Pausar rolagem automática'}
                              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer shrink-0"
                            >
                              {standingsPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                scrollBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-semibold text-slate-300 cursor-pointer shrink-0"
                            >
                              Topo
                            </button>
                          </div>
                        </div>
                      )
                    )}
                  </div>
                </div>

                {/* Category Filter Bar (auto-populated from Chess-Results Typ & sex columns) */}
                {!isTvMode &&
                  (standingsFilterOptions.femaleCount > 0 ||
                    standingsFilterOptions.categories.length > 0) && (
                    <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                      <button
                        type="button"
                        aria-pressed={standingsCategoryFilter === 'ALL'}
                        onClick={() => setStandingsCategoryFilter('ALL')}
                        className={`min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          standingsCategoryFilter === 'ALL'
                            ? 'bg-[#0F1E36] text-white border-[#0F1E36] dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100 font-semibold'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span>Geral</span>
                        <span className="font-mono text-[10px] opacity-75 tabular-nums">
                          {standingsFilterOptions.totalCount}
                        </span>
                      </button>

                      {standingsFilterOptions.femaleCount > 0 && (
                        <button
                          type="button"
                          aria-pressed={standingsCategoryFilter === 'FEMALE'}
                          onClick={() => setStandingsCategoryFilter('FEMALE')}
                          className={`min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            standingsCategoryFilter === 'FEMALE'
                              ? 'bg-[#0F1E36] text-white border-[#0F1E36] dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100 font-semibold'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span>Feminino</span>
                          <span className="font-mono text-[10px] opacity-75 tabular-nums">
                            {standingsFilterOptions.femaleCount}
                          </span>
                        </button>
                      )}

                      {standingsFilterOptions.categories.map((cat) => {
                        const active = standingsCategoryFilter === cat.value;
                        return (
                          <button
                            key={cat.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setStandingsCategoryFilter(cat.value)}
                            className={`min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              active
                                ? 'bg-[#0F1E36] text-white border-[#0F1E36] dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100 font-semibold'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            <span>{cat.value}</span>
                            <span className="font-mono text-[10px] opacity-75 tabular-nums">
                              {cat.count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
              </div>

              {!activeChessResultsUrl ? (
                <div
                  className={`py-14 px-6 text-center space-y-2 border border-dashed rounded-2xl ${
                    isTvMode ? 'border-slate-800' : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <Globe className="w-8 h-8 text-slate-400 mx-auto" />
                  <p
                    className={`font-display text-base font-semibold ${
                      isTvMode ? 'text-white' : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    Torneio sem link do Chess-Results cadastrado
                  </p>
                  <p className="text-xs text-slate-400 max-w-md mx-auto">
                    Cadastre a URL do torneio no Chess-Results para exibir aqui a classificação oficial com todos os critérios de desempate.
                  </p>
                </div>
              ) : loadingOfficialStandings ? (
                <div className="space-y-2.5">
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <div
                      key={n}
                      className={`h-11 rounded-lg animate-pulse ${
                        isTvMode ? 'bg-slate-800' : 'bg-slate-100 dark:bg-slate-800'
                      }`}
                    />
                  ))}
                </div>
              ) : officialStandingsError || !officialStandings || officialStandings.standings.length === 0 ? (
                <div
                  className={`py-14 px-6 text-center space-y-3 border border-dashed rounded-2xl ${
                    isTvMode ? 'border-slate-800' : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <Trophy className="w-8 h-8 text-slate-400 mx-auto" />
                  <p
                    className={`font-display text-base font-semibold ${
                      isTvMode ? 'text-white' : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {officialStandingsError || 'Classificação oficial ainda não publicada no Chess-Results'}
                  </p>
                  <p className="text-xs text-slate-400 max-w-md mx-auto">
                    Assim que a atualização for enviada pelo Swiss-Manager para o Chess-Results, clique em Atualizar para exibir a classificação oficial.
                  </p>
                  {!isTvMode && (
                    <button
                      type="button"
                      onClick={() => void fetchOfficialStandings(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#0F1E36] text-white hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Tentar novamente
                    </button>
                  )}
                </div>
              ) : activeStandingsTotal === 0 ? (
                <div className="py-12 px-6 text-center space-y-3 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
                  <Search className="w-7 h-7 text-slate-400 mx-auto" />
                  <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Nenhum jogador encontrado com os filtros atuais
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                    Tente combinar outra categoria, clube/UF ou limpar a busca para voltar à classificação geral.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setStandingsCategoryFilter('ALL');
                      setStandingsClubFilter('ALL');
                      setStandingsSearch('');
                      setFavoritesOnly(false);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#0F1E36] text-white hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 cursor-pointer"
                  >
                    Limpar filtros
                  </button>
                </div>
              ) : (
                <div
                  className={`rounded-2xl border overflow-hidden ${
                    isTvMode
                      ? 'bg-slate-900/70 border-slate-800'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  {isStandingsCategoryOrClubFiltered && (
                    <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/70 text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        Ranking filtrado:{' '}
                        <strong className="text-slate-900 dark:text-slate-100">
                          {[
                            standingsCategoryFilter === 'FEMALE'
                              ? 'Feminino'
                              : standingsCategoryFilter !== 'ALL'
                                ? standingsCategoryFilter
                                : null,
                            standingsClubFilter !== 'ALL' ? `Clube/UF ${standingsClubFilter}` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </strong>{' '}
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          ({activeStandingsTotal}{' '}
                          {activeStandingsTotal === 1 ? 'jogador' : 'jogadores'})
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setStandingsCategoryFilter('ALL');
                          setStandingsClubFilter('ALL');
                        }}
                        className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 underline underline-offset-2 cursor-pointer shrink-0"
                      >
                        Ver geral
                      </button>
                    </div>
                  )}
                  <div className="overflow-x-auto no-scrollbar">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr
                          className={`border-b text-xs font-semibold uppercase tracking-wider ${
                            isTvMode
                              ? 'bg-slate-950/90 border-slate-800 text-slate-400'
                              : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-500'
                          }`}
                        >
                          <th className="py-3 px-4 w-20 text-center">Pos</th>
                          <th className="py-3 px-4">Jogador</th>
                          <th className="py-3 px-4 w-28 text-center">Pts</th>
                        </tr>
                      </thead>
                      <tbody
                        className={`divide-y ${
                          isTvMode
                            ? 'divide-slate-800/80'
                            : 'divide-slate-200 dark:divide-slate-800'
                        }`}
                      >
                        {filteredOfficialRows.map(({ row, displayRank }) => {
                          const podiumBadge =
                            displayRank === 1
                              ? 'bg-amber-400/20 text-amber-500 border-amber-400/50'
                              : displayRank === 2
                                ? 'bg-slate-300/25 text-slate-500 dark:text-slate-300 border-slate-400/50'
                                : displayRank === 3
                                  ? 'bg-orange-400/20 text-orange-500 border-orange-400/50'
                                  : isTvMode
                                    ? 'bg-slate-800 text-slate-300 border-slate-700'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';

                          const isFavRow = !isTvMode && isPlayerFavorite(row.name);

                          return (
                            <tr
                              key={`${row.rank}-${row.name}`}
                              className={
                                isTvMode
                                  ? 'hover:bg-slate-800/40'
                                  : isFavRow
                                    ? 'bg-amber-50/60 dark:bg-amber-950/20 hover:bg-amber-100/60 dark:hover:bg-amber-950/35'
                                    : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                              }
                            >
                              <td className="py-3 px-4 text-center">
                                <div className="inline-flex flex-col items-center gap-0.5">
                                  <span
                                    className={`inline-flex items-center justify-center min-w-[30px] h-7 px-1.5 rounded-md border font-mono font-bold text-xs tabular-nums ${podiumBadge}`}
                                  >
                                    {displayRank}º
                                  </span>
                                  {isStandingsCategoryOrClubFiltered && (
                                    <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500 tabular-nums leading-none">
                                      #{row.rank} geral
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-2 flex-wrap">
                                  {!isTvMode && (
                                    <button
                                      type="button"
                                      onClick={() => toggleFavoritePlayer(row.name)}
                                      aria-pressed={isFavRow}
                                      aria-label={
                                        isFavRow
                                          ? `Remover ${row.name} dos favoritos`
                                          : `Favoritar ${row.name}`
                                      }
                                      title={
                                        isFavRow
                                          ? 'Remover dos favoritos'
                                          : 'Acompanhar jogador (salvo neste aparelho)'
                                      }
                                      className="p-1 -ml-1 rounded-md hover:bg-amber-500/10 cursor-pointer shrink-0 transition-colors"
                                    >
                                      <Star
                                        className={`w-4 h-4 ${
                                          isFavRow
                                            ? 'fill-amber-400 text-amber-500'
                                            : 'text-slate-300 dark:text-slate-600 hover:text-amber-500'
                                        }`}
                                      />
                                    </button>
                                  )}
                                  {row.title && (
                                    <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30">
                                      {row.title}
                                    </span>
                                  )}
                                  {isTvMode ? (
                                    <span className="font-semibold text-base sm:text-lg text-white">
                                      {row.name}
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openPlayerSheet({
                                          startNumber: row.startNumber || undefined,
                                          name: row.name,
                                          title: row.title || undefined,
                                          rating: row.rating || undefined,
                                          federation: row.federation || undefined,
                                        })
                                      }
                                      title={`Ver ficha e histórico de ${row.name}`}
                                      className="text-left font-semibold text-sm text-slate-900 dark:text-slate-100 hover:text-[#0F1E36] dark:hover:text-emerald-300 hover:underline underline-offset-2 cursor-pointer"
                                    >
                                      {row.name}
                                    </button>
                                  )}
                                  {row.federation && (
                                    <FederationBadge
                                      code={row.federation}
                                      showCode
                                      size={isTvMode ? 'md' : 'sm'}
                                      codeClassName={
                                        isTvMode
                                          ? 'font-mono text-xs text-slate-300'
                                          : 'font-mono text-[11px] text-slate-500 dark:text-slate-400'
                                      }
                                    />
                                  )}
                                  {!isTvMode && row.category && (
                                    <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                      {row.category}
                                    </span>
                                  )}
                                  {!isTvMode && row.clubOrCity && (
                                    <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                                      · {row.clubOrCity}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-center">
                                <span
                                  className={`inline-flex items-center justify-center min-w-[44px] px-2.5 py-1 rounded-md font-mono font-extrabold tabular-nums ${
                                    isTvMode
                                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-base'
                                      : 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 text-sm'
                                  }`}
                                >
                                  {row.points}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ) : loadError ? (
            <div className="flex items-start gap-2.5 p-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{loadError}</span>
            </div>
          ) : isLoading ? (
            <div className="space-y-4">
              <div className="h-44 rounded-2xl bg-slate-100 dark:bg-slate-800 animate-pulse" />
              <div className="grid grid-cols-3 sm:grid-cols-6 md:grid-cols-8 gap-3">
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <div key={n} className="aspect-square rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse" />
                ))}
              </div>
            </div>
          ) : activeMatches.length === 0 ? (
            <div className="py-14 px-6 text-center space-y-2 border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
              <MonitorPlay className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Nenhuma mesa encontrada para a Rodada {activeRoundNumber}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Selecione outro torneio ou rodada acima para acompanhar o placar e o mapa de mesas ao vivo.
              </p>
            </div>
          ) : (
            <>
              {/* Football-Broadcast Style Dual Scoreboard Carousel (2 by 2, 5s auto-advance) */}
              {currentSlides.length > 0 && (
                <div
                  className={`rounded-2xl text-white border border-slate-800 shadow-lg overflow-hidden ${
                    isTvMode ? 'shrink-0 bg-slate-900/70 p-5 sm:p-7' : 'bg-slate-950 p-3.5 sm:p-5'
                  }`}
                >
                  {/* Top Scoreboard Bar */}
                  <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-slate-800">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`px-2.5 py-1 rounded-md bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 font-mono font-bold tracking-wider whitespace-nowrap ${
                          isTvMode ? 'text-sm' : 'text-xs'
                        }`}
                      >
                        {currentSlides.length === 2
                          ? `MESAS ${String(currentSlides[0].boardNumber).padStart(2, '0')} e ${String(currentSlides[1].boardNumber).padStart(2, '0')}`
                          : `MESA ${String(currentSlides[0].boardNumber).padStart(2, '0')}`}
                      </span>
                      <span className="text-xs text-slate-400 font-medium hidden sm:inline truncate">
                        {currentSlides.length === 2
                          ? 'Placar ao vivo'
                          : MATCH_STATUS_LABELS[currentSlides[0].status]}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 min-h-[30px]">
                      {totalCarouselPages > 1 && (
                        <>
                          <span className="text-[11px] font-mono text-slate-400 hidden sm:inline">
                            {isPaused ? 'Pausado' : 'Atualiza a cada 5s'}
                          </span>
                          {!isTvUiHidden && (
                            <button
                              type="button"
                              onClick={() => setIsPaused((p) => !p)}
                              aria-label={isPaused ? 'Retomar carrossel' : 'Pausar carrossel'}
                              title={isPaused ? 'Retomar rotação automática' : 'Pausar rotação automática'}
                              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
                            >
                              {isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                            </button>
                          )}
                        </>
                      )}
                      {!isTvUiHidden && (
                        <button
                          type="button"
                          disabled={totalCarouselPages <= 1}
                          onClick={() => {
                            setCarouselIndex(
                              (prev) => (prev - 1 + totalCarouselPages) % totalCarouselPages,
                            );
                            setCarouselResetTick((t) => t + 1);
                          }}
                          aria-label="Par de partidas anterior"
                          className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                      )}
                      <span className="font-mono text-xs tabular-nums text-slate-300 min-w-[54px] text-center">
                        {slideRangeStart === slideRangeEnd
                          ? `${slideRangeStart}/${totalSlides}`
                          : `${slideRangeStart}–${slideRangeEnd}/${totalSlides}`}
                      </span>
                      {!isTvUiHidden && (
                        <button
                          type="button"
                          disabled={totalCarouselPages <= 1}
                          onClick={() => {
                            setCarouselIndex((prev) => (prev + 1) % totalCarouselPages);
                            setCarouselResetTick((t) => t + 1);
                          }}
                          aria-label="Próximo par de partidas"
                          className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Animated Dual Scoreboard Cards (Smooth Fade, 2 Results Side-by-Side on Desktop/TV) */}
                  <div className={`relative ${isTvMode ? 'pt-5 pb-1' : 'pt-4'}`}>
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.div
                        key={currentSlides.map((s) => s.id).join('__')}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{
                          duration: 0.75,
                          ease: [0.4, 0, 0.2, 1],
                        }}
                        className={
                          currentSlides.length === 1
                            ? 'max-w-3xl mx-auto w-full'
                            : 'grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4'
                        }
                      >
                        {currentSlides.map((slide) => {
                          const outcomes = !isNonPlayableMatch(slide)
                            ? getPlayerOutcomes(slide.submittedResult)
                            : { white: null, black: null };
                          const score = slide.submittedResult || '×';
                          const whiteFed =
                            slide.whiteFederation ||
                            (slide.whiteStartNumber
                              ? standingsFedByStartNumber.get(slide.whiteStartNumber)
                              : undefined) ||
                            standingsFedByName.get(normalizePlayerKey(slide.whitePlayerName));
                          const blackFed =
                            slide.blackFederation ||
                            (slide.blackStartNumber
                              ? standingsFedByStartNumber.get(slide.blackStartNumber)
                              : undefined) ||
                            standingsFedByName.get(normalizePlayerKey(slide.blackPlayerName));
                          const isWhiteFav =
                            !isTvMode && !isNonPlayableMatch(slide) && isPlayerFavorite(slide.whitePlayerName);
                          const isBlackFav =
                            !isTvMode && !isNonPlayableMatch(slide) && isPlayerFavorite(slide.blackPlayerName);

                          const scoreBoxBorder = slide.submittedResult
                            ? slide.status === 'APROVADO'
                              ? 'border-emerald-500/50 bg-emerald-950/25'
                              : 'border-amber-500/50 bg-amber-950/25'
                            : 'border-slate-700 bg-slate-950';

                          const statusBadgeText = slide.submittedResult
                            ? slide.status === 'APROVADO'
                              ? 'Oficial'
                              : 'Conferência'
                            : 'Em jogo';

                          const statusTextColor = slide.submittedResult
                            ? slide.status === 'APROVADO'
                              ? 'text-emerald-400'
                              : 'text-amber-300'
                            : 'text-slate-400';

                          return (
                            <div
                              key={slide.id}
                              className={`rounded-xl border border-slate-800/90 flex flex-col gap-2.5 ${
                                isTvMode
                                  ? `bg-slate-950/75 p-4 sm:px-5 sm:py-4 ${
                                      hasAnySlideFederation ? 'h-[178px]' : 'h-[146px]'
                                    }`
                                  : 'bg-slate-900/80 p-3.5 sm:p-4 justify-between gap-3'
                              }`}
                            >
                              {/* Individual Match Header */}
                              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800/80 shrink-0">
                                <span
                                  className={`font-mono font-bold tracking-wider text-emerald-300 ${
                                    isTvMode ? 'text-xs sm:text-sm' : 'text-[11px] sm:text-xs'
                                  }`}
                                >
                                  MESA {String(slide.boardNumber).padStart(2, '0')}
                                </span>
                                <span className={`text-[11px] font-medium ${statusTextColor}`}>
                                  {MATCH_STATUS_LABELS[slide.status]}
                                </span>
                              </div>

                              {/* Players Stack + Score Box */}
                              <div className="flex-1 flex items-center justify-between gap-3 sm:gap-4 min-w-0">
                                <div className={`flex-1 min-w-0 ${isTvMode ? 'space-y-2' : 'space-y-2.5'}`}>
                                  {/* White Player */}
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <ChessPawnIcon
                                      pieceColor="white"
                                      className={
                                        isTvMode
                                          ? 'w-7 h-7 shrink-0'
                                          : 'w-5 h-5 sm:w-6 sm:h-6 shrink-0'
                                      }
                                    />
                                    <div className="min-w-0 flex-1 space-y-0.5">
                                      <div
                                        className={`flex items-center gap-1.5 min-w-0 ${
                                          isTvMode ? 'flex-nowrap' : 'flex-wrap'
                                        }`}
                                      >
                                        {outcomes.white && (
                                          <PlayerOutcomeTag outcome={outcomes.white} compact />
                                        )}
                                        {slide.whiteTitle && (
                                          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 font-semibold leading-none shrink-0">
                                            {slide.whiteTitle}
                                          </span>
                                        )}
                                        {isTvMode || isNonPlayableMatch(slide) ? (
                                          <span
                                            className={`font-display font-bold text-white leading-snug ${
                                              isTvMode
                                                ? 'text-lg sm:text-xl xl:text-2xl truncate min-w-0'
                                                : 'text-sm sm:text-base break-words'
                                            }`}
                                          >
                                            {slide.whitePlayerName}
                                          </span>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              openPlayerSheet({
                                                startNumber: slide.whiteStartNumber,
                                                name: slide.whitePlayerName,
                                                title: slide.whiteTitle,
                                                rating: slide.whiteRating,
                                                federation: whiteFed,
                                              })
                                            }
                                            title={`Ver ficha e histórico de ${slide.whitePlayerName}`}
                                            className="text-left font-display font-bold text-sm sm:text-base text-white hover:text-emerald-300 hover:underline underline-offset-2 leading-snug break-words cursor-pointer"
                                          >
                                            {slide.whitePlayerName}
                                          </button>
                                        )}
                                        {!isTvMode && !isNonPlayableMatch(slide) && (
                                          <button
                                            type="button"
                                            onClick={() => toggleFavoritePlayer(slide.whitePlayerName)}
                                            aria-pressed={isWhiteFav}
                                            aria-label={
                                              isWhiteFav
                                                ? `Remover ${slide.whitePlayerName} dos favoritos`
                                                : `Favoritar ${slide.whitePlayerName}`
                                            }
                                            title={
                                              isWhiteFav
                                                ? 'Remover dos favoritos'
                                                : 'Acompanhar jogador (salvo neste aparelho)'
                                            }
                                            className="p-0.5 rounded-md hover:bg-slate-800 cursor-pointer shrink-0 transition-colors"
                                          >
                                            <Star
                                              className={`w-3.5 h-3.5 ${
                                                isWhiteFav
                                                  ? 'fill-amber-400 text-amber-400'
                                                  : 'text-slate-500 hover:text-amber-400'
                                              }`}
                                            />
                                          </button>
                                        )}
                                      </div>
                                      {whiteFed && (
                                        <div
                                          className={`flex items-center gap-2 ${
                                            isTvMode ? 'h-4 overflow-hidden' : 'flex-wrap'
                                          }`}
                                        >
                                          <FederationBadge
                                            code={whiteFed}
                                            showCode
                                            showName={isTvMode}
                                            size="xs"
                                            codeClassName="font-mono text-[11px] text-slate-300"
                                            nameClassName="text-[11px] text-slate-400 truncate"
                                          />
                                        </div>
                                      )}
                                    </div>
                                  </div>

                                  <div className="border-t border-slate-800/70" />

                                  {/* Black Player */}
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <ChessPawnIcon
                                      pieceColor="black"
                                      className={
                                        isTvMode
                                          ? 'w-7 h-7 shrink-0'
                                          : 'w-5 h-5 sm:w-6 sm:h-6 shrink-0'
                                      }
                                    />
                                    <div className="min-w-0 flex-1 space-y-0.5">
                                      <div
                                        className={`flex items-center gap-1.5 min-w-0 ${
                                          isTvMode ? 'flex-nowrap' : 'flex-wrap'
                                        }`}
                                      >
                                        {outcomes.black && (
                                          <PlayerOutcomeTag outcome={outcomes.black} compact />
                                        )}
                                        {slide.blackTitle && (
                                          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 font-semibold leading-none shrink-0">
                                            {slide.blackTitle}
                                          </span>
                                        )}
                                        {isTvMode || isNonPlayableMatch(slide) ? (
                                          <span
                                            className={`font-display font-bold text-white leading-snug ${
                                              isTvMode
                                                ? 'text-lg sm:text-xl xl:text-2xl truncate min-w-0'
                                                : 'text-sm sm:text-base break-words'
                                            }`}
                                          >
                                            {slide.blackPlayerName}
                                          </span>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              openPlayerSheet({
                                                startNumber: slide.blackStartNumber,
                                                name: slide.blackPlayerName,
                                                title: slide.blackTitle,
                                                rating: slide.blackRating,
                                                federation: blackFed,
                                              })
                                            }
                                            title={`Ver ficha e histórico de ${slide.blackPlayerName}`}
                                            className="text-left font-display font-bold text-sm sm:text-base text-white hover:text-emerald-300 hover:underline underline-offset-2 leading-snug break-words cursor-pointer"
                                          >
                                            {slide.blackPlayerName}
                                          </button>
                                        )}
                                        {!isTvMode && !isNonPlayableMatch(slide) && (
                                          <button
                                            type="button"
                                            onClick={() => toggleFavoritePlayer(slide.blackPlayerName)}
                                            aria-pressed={isBlackFav}
                                            aria-label={
                                              isBlackFav
                                                ? `Remover ${slide.blackPlayerName} dos favoritos`
                                                : `Favoritar ${slide.blackPlayerName}`
                                            }
                                            title={
                                              isBlackFav
                                                ? 'Remover dos favoritos'
                                                : 'Acompanhar jogador (salvo neste aparelho)'
                                            }
                                            className="p-0.5 rounded-md hover:bg-slate-800 cursor-pointer shrink-0 transition-colors"
                                          >
                                            <Star
                                              className={`w-3.5 h-3.5 ${
                                                isBlackFav
                                                  ? 'fill-amber-400 text-amber-400'
                                                  : 'text-slate-500 hover:text-amber-400'
                                              }`}
                                            />
                                          </button>
                                        )}
                                      </div>
                                      {blackFed && (
                                        <div
                                          className={`flex items-center gap-2 ${
                                            isTvMode ? 'h-4 overflow-hidden' : 'flex-wrap'
                                          }`}
                                        >
                                          <FederationBadge
                                            code={blackFed}
                                            showCode
                                            showName={isTvMode}
                                            size="xs"
                                            codeClassName="font-mono text-[11px] text-slate-300"
                                            nameClassName="text-[11px] text-slate-400 truncate"
                                          />
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                {/* Right Scoreboard Box */}
                                <div
                                  className={`rounded-xl border-2 text-center shrink-0 flex flex-col items-center justify-center ${scoreBoxBorder} ${
                                    isTvMode
                                      ? 'px-4 py-3.5 min-w-[116px] sm:min-w-[138px]'
                                      : 'px-3 py-2.5 min-w-[82px] sm:min-w-[104px]'
                                  }`}
                                >
                                  <div
                                    className={`font-mono font-extrabold tabular-nums tracking-tight text-white leading-none whitespace-nowrap ${
                                      isTvMode
                                        ? 'text-2xl sm:text-3xl xl:text-4xl'
                                        : 'text-xl sm:text-2xl'
                                    }`}
                                  >
                                    {score}
                                  </div>
                                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mt-1.5 whitespace-nowrap">
                                    {statusBadgeText}
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </motion.div>
                    </AnimatePresence>
                  </div>

                  {/* Smooth 5s Auto-Advance Progress Indicator */}
                  {totalCarouselPages > 1 && !isPaused && (
                    <div className="mt-4 h-0.5 w-full bg-slate-800/80 rounded-full overflow-hidden">
                      <motion.div
                        key={`${safePageIndex}-${carouselResetTick}`}
                        initial={{ scaleX: 0 }}
                        animate={{ scaleX: 1 }}
                        transition={{ duration: 5, ease: 'linear' }}
                        style={{ transformOrigin: 'left center' }}
                        className="h-full w-full bg-emerald-500/70"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Search, Filter & View Controls (100% local on loaded round) */}
              <div className={isTvMode ? 'flex-1 min-h-0 flex flex-col gap-3' : 'space-y-4'}>
                <div
                  className={
                    isTvMode
                      ? `shrink-0 transition-all duration-300 ease-out overflow-hidden ${
                          isTvUiHidden
                            ? 'max-h-0 opacity-0 pointer-events-none -mb-3'
                            : 'max-h-56 opacity-100'
                        }`
                      : ''
                  }
                >
                  <div
                    className={`p-3 sm:p-3.5 rounded-xl border flex flex-col lg:flex-row lg:items-center gap-2.5 ${
                      isTvMode
                        ? 'border-slate-800 bg-slate-900/70'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50'
                    }`}
                  >
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="search"
                        value={boardSearch}
                        onChange={(e) => setBoardSearch(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            const firstPlayable = filteredBoardMatches.find((m) =>
                              slideIndexById.has(m.id),
                            );
                            if (firstPlayable) {
                              const idx = slideIndexById.get(firstPlayable.id);
                              if (idx !== undefined) {
                                setCarouselIndex(Math.floor(idx / CAROUSEL_PAGE_SIZE));
                                setCarouselResetTick((t) => t + 1);
                              }
                            }
                          }
                        }}
                        placeholder="Buscar jogador ou mesa..."
                        aria-label="Buscar jogador ou número da mesa"
                        className={`w-full min-h-[40px] pl-9 pr-9 py-2 text-xs sm:text-sm border rounded-lg placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                          isTvMode
                            ? 'bg-slate-950 border-slate-700 text-white focus:ring-white/60'
                            : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:ring-slate-900 dark:focus:ring-slate-200'
                        }`}
                      />
                      {boardSearch && (
                        <button
                          type="button"
                          onClick={() => setBoardSearch('')}
                          aria-label="Limpar busca de mesas"
                          className={`absolute right-1 top-1/2 -translate-y-1/2 min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-md cursor-pointer ${
                            isTvMode
                              ? 'text-slate-400 hover:text-white'
                              : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                          }`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div
                      role="group"
                      aria-label="Formato de visualização das mesas"
                      className={`lg:hidden inline-flex items-center gap-1 p-1 rounded-lg shrink-0 ${
                        isTvMode
                          ? 'bg-slate-950 border border-slate-800'
                          : 'bg-slate-200/75 dark:bg-slate-800/80'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setBoardLayout('GRID')}
                        aria-label="Visualização em grade"
                        title="Grade"
                        className={`min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          boardLayout === 'GRID'
                            ? isTvMode
                              ? 'bg-white text-slate-950 font-semibold shadow-xs'
                              : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold shadow-xs'
                            : isTvMode
                              ? 'text-slate-300 hover:text-white'
                              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                        <span className="hidden sm:inline">Grade</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setBoardLayout('LIST')}
                        aria-label="Visualização em lista"
                        title="Lista"
                        className={`min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          boardLayout === 'LIST'
                            ? isTvMode
                              ? 'bg-white text-slate-950 font-semibold shadow-xs'
                              : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold shadow-xs'
                            : isTvMode
                              ? 'text-slate-300 hover:text-white'
                              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <List className="w-3.5 h-3.5 shrink-0" />
                        <span className="hidden sm:inline">Lista</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2">
                    {!isTvMode && favoriteNames.length > 0 && (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          aria-pressed={favoritesOnly}
                          onClick={() => setFavoritesOnly((prev) => !prev)}
                          title="Mostrar apenas mesas dos jogadores favoritados"
                          className={`min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border whitespace-nowrap transition-colors cursor-pointer ${
                            favoritesOnly
                              ? 'bg-amber-500 text-slate-950 border-amber-500 font-semibold'
                              : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Star
                            className={`w-3.5 h-3.5 shrink-0 ${
                              favoritesOnly
                                ? 'fill-slate-950 text-slate-950'
                                : 'fill-amber-400 text-amber-500'
                            }`}
                          />
                          <span>Favoritos ({boardCounts.favorites})</span>
                        </button>
                        <button
                          type="button"
                          onClick={clearAllFavorites}
                          aria-label="Limpar todos os favoritos"
                          title="Limpar favoritos salvos"
                          className="min-h-[38px] px-2 py-1.5 rounded-lg text-[11px] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          Limpar
                        </button>
                      </div>
                    )}

                    <div
                      role="group"
                      aria-label="Filtrar mesas por andamento"
                      className={`w-full lg:w-auto grid grid-cols-3 lg:inline-flex items-center gap-1 p-1 rounded-lg ${
                        isTvMode
                          ? 'bg-slate-950 border border-slate-800'
                          : 'bg-slate-200/75 dark:bg-slate-800/80'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setBoardStatusFilter('ALL')}
                        className={`min-h-[34px] px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          boardStatusFilter === 'ALL'
                            ? isTvMode
                              ? 'bg-white text-slate-950 font-semibold shadow-xs'
                              : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold shadow-xs'
                            : isTvMode
                              ? 'text-slate-300 hover:text-white'
                              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        Todas ({boardCounts.all})
                      </button>
                      <button
                        type="button"
                        onClick={() => setBoardStatusFilter('IN_PROGRESS')}
                        className={`min-h-[34px] px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          boardStatusFilter === 'IN_PROGRESS'
                            ? isTvMode
                              ? 'bg-white text-slate-950 font-semibold shadow-xs'
                              : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold shadow-xs'
                            : isTvMode
                              ? 'text-slate-300 hover:text-white'
                              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <span className="sm:hidden">Em jogo ({boardCounts.inProgress})</span>
                        <span className="hidden sm:inline">
                          Em andamento ({boardCounts.inProgress})
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setBoardStatusFilter('APPROVED')}
                        className={`min-h-[34px] px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          boardStatusFilter === 'APPROVED'
                            ? isTvMode
                              ? 'bg-white text-slate-950 font-semibold shadow-xs'
                              : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold shadow-xs'
                            : isTvMode
                              ? 'text-slate-300 hover:text-white'
                              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        Aprovadas ({boardCounts.approved})
                      </button>
                    </div>

                    <div
                      role="group"
                      aria-label="Formato de visualização das mesas"
                      className={`hidden lg:inline-flex items-center gap-1 p-1 rounded-lg shrink-0 ${
                        isTvMode
                          ? 'bg-slate-950 border border-slate-800'
                          : 'bg-slate-200/75 dark:bg-slate-800/80'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setBoardLayout('GRID')}
                        aria-label="Visualização em grade"
                        title="Grade"
                        className={`min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          boardLayout === 'GRID'
                            ? isTvMode
                              ? 'bg-white text-slate-950 font-semibold shadow-xs'
                              : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold shadow-xs'
                            : isTvMode
                              ? 'text-slate-300 hover:text-white'
                              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                        <span>Grade</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setBoardLayout('LIST')}
                        aria-label="Visualização em lista"
                        title="Lista"
                        className={`min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          boardLayout === 'LIST'
                            ? isTvMode
                              ? 'bg-white text-slate-950 font-semibold shadow-xs'
                              : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold shadow-xs'
                            : isTvMode
                              ? 'text-slate-300 hover:text-white'
                              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <List className="w-3.5 h-3.5 shrink-0" />
                        <span>Lista</span>
                      </button>
                    </div>

                    {isTvMode && filteredBoardMatches.length > 0 && (
                      <div className="inline-flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setTvBoardsAutoScrollPaused((p) => !p)}
                          aria-pressed={!tvBoardsAutoScrollPaused}
                          aria-label={
                            tvBoardsAutoScrollPaused
                              ? 'Retomar rolagem automática das mesas'
                              : 'Pausar rolagem automática das mesas'
                          }
                          title={
                            tvBoardsAutoScrollPaused
                              ? 'Retomar rolagem automática das mesas'
                              : 'Pausar rolagem automática das mesas'
                          }
                          className={`min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors whitespace-nowrap ${
                            tvBoardsAutoScrollPaused
                              ? 'bg-slate-950 hover:bg-slate-800 border-slate-700 text-slate-400'
                              : 'bg-emerald-600/20 hover:bg-emerald-600/30 border-emerald-500/50 text-emerald-200'
                          }`}
                        >
                          {tvBoardsAutoScrollPaused ? (
                            <Play className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <Pause className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span className="hidden sm:inline">
                            {tvBoardsAutoScrollPaused ? 'Rolagem pausada' : 'Auto-rolagem'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (tvBoardsAutoScrollPaused) {
                              boardListScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                            } else if (boardListScrollRef.current) {
                              boardListScrollRef.current.scrollTop = 0;
                            }
                          }}
                          title="Voltar ao topo das mesas"
                          className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-300 cursor-pointer whitespace-nowrap"
                        >
                          Topo
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                </div>

                {(boardLayout === 'GRID' || !isTvMode) && (
                  <div
                    className={`flex flex-wrap items-center justify-between gap-3 text-xs ${
                      isTvMode ? 'shrink-0 text-slate-300' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                  {boardLayout === 'GRID' && (
                    <div className="flex flex-wrap items-center gap-4">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`w-3.5 h-3.5 rounded border-2 inline-block ${
                            isTvMode
                              ? 'border-slate-600 bg-slate-900'
                              : 'border-slate-400 dark:border-slate-500 bg-white dark:bg-slate-900'
                          }`}
                        />
                        Falta resultado
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`w-3.5 h-3.5 rounded border-2 border-amber-500 inline-block ${
                            isTvMode ? 'bg-amber-950/60' : 'bg-amber-100 dark:bg-amber-950/60'
                          }`}
                        />
                        Aguardando conferência
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`w-3.5 h-3.5 rounded border-2 border-emerald-500 inline-block ${
                            isTvMode ? 'bg-emerald-950/60' : 'bg-emerald-100 dark:bg-emerald-950/60'
                          }`}
                        />
                        Aprovado
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`w-3.5 h-3.5 rounded border-2 border-red-500 inline-block ${
                            isTvMode ? 'bg-red-950/60' : 'bg-red-100 dark:bg-red-950/60'
                          }`}
                        />
                        Rejeitado
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`w-3.5 h-3.5 rounded border-2 border-dashed inline-block ${
                            isTvMode
                              ? 'border-slate-700 bg-slate-950'
                              : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950'
                          }`}
                        />
                        BYE / Automática
                      </span>
                    </div>
                  )}
                  {!isTvMode && (
                    <div className="flex items-center gap-2.5 ml-auto">
                      {allowSelection && (
                        <>
                          {lastMatchesSyncAt && (
                            <span className="text-[11px] font-mono text-slate-400">
                              Atualizado às{' '}
                              {new Date(lastMatchesSyncAt).toLocaleTimeString('pt-BR', {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              })}
                            </span>
                          )}
                          <button
                            type="button"
                            disabled={loadingMatches || refreshingMatches}
                            onClick={() => void fetchPublicMatches(true, false)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${
                                loadingMatches || refreshingMatches ? 'animate-spin' : ''
                              }`}
                            />
                            Atualizar
                          </button>
                        </>
                      )}
                      <span className="text-[11px] text-slate-400 hidden sm:inline">
                        Clique em uma mesa para destacá-la no placar
                      </span>
                    </div>
                  )}
                  </div>
                )}

                <div
                  ref={boardListScrollRef}
                  className={
                    isTvMode
                      ? `flex-1 min-h-0 overflow-y-auto no-scrollbar [overflow-anchor:none] -mx-1.5 px-1.5 pt-1 ${
                          showTvQr && tvQrDataUrl ? 'pb-36 sm:pb-44' : 'pb-6'
                        }`
                      : ''
                  }
                >
                {filteredBoardMatches.length === 0 ? (
                  <div
                    className={`py-10 px-6 text-center space-y-3 border border-dashed rounded-2xl ${
                      isTvMode ? 'border-slate-800' : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <Search className="w-7 h-7 text-slate-400 mx-auto" />
                    <div className="space-y-1">
                      <p
                        className={`font-display text-sm font-semibold ${
                          isTvMode ? 'text-white' : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        Nenhuma mesa encontrada com os filtros atuais
                      </p>
                      <p className="text-xs text-slate-400">
                        Tente outro nome, número de mesa ou limpe os filtros.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setBoardSearch('');
                        setBoardStatusFilter('ALL');
                        setFavoritesOnly(false);
                      }}
                      className={`min-h-[38px] inline-flex items-center justify-center px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                        isTvMode
                          ? 'bg-white text-slate-950 hover:bg-slate-200'
                          : 'bg-[#0F1E36] text-white hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900'
                      }`}
                    >
                      Limpar filtros
                    </button>
                  </div>
                ) : boardLayout === 'LIST' ? (
                  <div
                    className={`grid grid-cols-1 lg:grid-cols-2 gap-2.5 ${
                      isTvMode ? '2xl:grid-cols-3' : ''
                    }`}
                  >
                    {filteredBoardMatches.map((m) => {
                      const nonPlayable = isNonPlayableMatch(m);
                      const isFeatured = featuredSlideIdSet.has(m.id);
                      const slideIdx = slideIndexById.get(m.id);
                      const outcomes = nonPlayable
                        ? { white: null, black: null }
                        : getPlayerOutcomes(m.submittedResult);

                      let statusLabel = 'Falta resultado';
                      let statusTextClass = isTvMode
                        ? 'text-slate-400'
                        : 'text-slate-500 dark:text-slate-400';
                      let statusIcon = <CircleDashed className="w-3.5 h-3.5 text-slate-400 shrink-0" />;

                      if (nonPlayable) {
                        statusLabel = 'BYE / Automática';
                        statusIcon = <MinusCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
                      } else if (m.status === 'APROVADO') {
                        statusLabel = 'Aprovado';
                        statusTextClass = isTvMode
                          ? 'text-emerald-400'
                          : 'text-emerald-700 dark:text-emerald-400';
                        statusIcon = (
                          <CheckCircle2
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isTvMode ? 'text-emerald-400' : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          />
                        );
                      } else if (m.status === 'AGUARDANDO_CONFERENCIA') {
                        statusLabel = 'Aguardando conferência';
                        statusTextClass = isTvMode
                          ? 'text-amber-400'
                          : 'text-amber-700 dark:text-amber-400';
                        statusIcon = (
                          <Clock
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isTvMode ? 'text-amber-400' : 'text-amber-600 dark:text-amber-400'
                            }`}
                          />
                        );
                      } else if (m.status === 'REJEITADO') {
                        statusLabel = 'Rejeitado';
                        statusTextClass = isTvMode
                          ? 'text-red-400'
                          : 'text-red-700 dark:text-red-400';
                        statusIcon = (
                          <AlertTriangle
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isTvMode ? 'text-red-400' : 'text-red-600 dark:text-red-400'
                            }`}
                          />
                        );
                      }

                      const isWhiteFav = !isTvMode && !nonPlayable && isPlayerFavorite(m.whitePlayerName);
                      const isBlackFav = !isTvMode && !nonPlayable && isPlayerFavorite(m.blackPlayerName);
                      const isFavMatch = isWhiteFav || isBlackFav;
                      const hasResult = !nonPlayable && Boolean(m.submittedResult);

                      return (
                        <div
                          key={m.id}
                          role={slideIdx !== undefined ? 'button' : undefined}
                          tabIndex={slideIdx !== undefined ? 0 : undefined}
                          onClick={() => {
                            if (slideIdx !== undefined) {
                              setCarouselIndex(Math.floor(slideIdx / CAROUSEL_PAGE_SIZE));
                              setCarouselResetTick((t) => t + 1);
                            }
                          }}
                          onKeyDown={(e) => {
                            if (slideIdx !== undefined && (e.key === 'Enter' || e.key === ' ')) {
                              e.preventDefault();
                              setCarouselIndex(Math.floor(slideIdx / CAROUSEL_PAGE_SIZE));
                              setCarouselResetTick((t) => t + 1);
                            }
                          }}
                          className={`w-full text-left rounded-xl border p-3 sm:p-3.5 space-y-2 transition-colors ${
                            slideIdx !== undefined ? 'cursor-pointer' : ''
                          } ${
                            nonPlayable
                              ? isTvMode
                                ? 'border-dashed border-slate-800 bg-slate-950/70 opacity-75'
                                : 'border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/50 opacity-80'
                              : isFeatured
                                ? isTvMode
                                  ? hasResult
                                    ? 'border-white ring-1 ring-white bg-slate-800/80'
                                    : 'border-white ring-1 ring-white bg-slate-900'
                                  : 'border-[#0F1E36] dark:border-white ring-1 ring-[#0F1E36] dark:ring-white bg-slate-50 dark:bg-slate-800/60'
                                : isFavMatch
                                  ? 'border-amber-400 dark:border-amber-500/70 bg-amber-50/45 dark:bg-amber-950/20 hover:bg-amber-50 dark:hover:bg-amber-950/30'
                                  : isTvMode
                                    ? hasResult
                                      ? 'border-slate-700/80 bg-slate-800/70 hover:bg-slate-800/85'
                                      : 'border-slate-800 bg-slate-900/80 hover:bg-slate-800/70'
                                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <div
                            className={`flex items-center justify-between gap-2 pb-2 border-b ${
                              isTvMode
                                ? hasResult
                                  ? 'border-slate-700/70'
                                  : 'border-slate-800'
                                : 'border-slate-100 dark:border-slate-800'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0 text-xs">
                              <span
                                className={`font-mono font-bold tabular-nums shrink-0 ${
                                  isTvMode ? 'text-white' : 'text-slate-900 dark:text-slate-100'
                                }`}
                              >
                                MESA {String(m.boardNumber).padStart(2, '0')}
                              </span>
                              <span
                                aria-hidden="true"
                                className={isTvMode ? 'text-slate-700' : 'text-slate-300 dark:text-slate-700'}
                              >
                                ·
                              </span>
                              <span className={`inline-flex items-center gap-1 font-medium truncate ${statusTextClass}`}>
                                {statusIcon}
                                <span className="truncate">{statusLabel}</span>
                              </span>
                            </div>

                            <span
                              className={`font-mono text-xs font-bold tabular-nums px-2 py-0.5 rounded-md border shrink-0 ${
                                nonPlayable
                                  ? isTvMode
                                    ? 'bg-slate-950 border-slate-800 text-slate-400'
                                    : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-500'
                                  : m.submittedResult
                                    ? m.status === 'APROVADO'
                                      ? isTvMode
                                        ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                                        : 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300'
                                      : isTvMode
                                        ? 'bg-amber-950/60 border-amber-500/40 text-amber-300'
                                        : 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900 text-amber-700 dark:text-amber-300'
                                    : isTvMode
                                      ? 'bg-slate-950 border-slate-800 text-slate-400'
                                      : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {nonPlayable ? 'BYE' : m.submittedResult || 'Sem placar'}
                            </span>
                          </div>

                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2 min-w-0">
                              <div className="flex items-center gap-2 min-w-0">
                                <ChessPawnIcon pieceColor="white" className="w-3.5 h-3.5 shrink-0" />
                                {(m.whiteFederation ||
                                  standingsFedByName.get(
                                    normalizePlayerKey(m.whitePlayerName),
                                  )) && (
                                  <FederationBadge
                                    code={
                                      m.whiteFederation ||
                                      standingsFedByName.get(
                                        normalizePlayerKey(m.whitePlayerName),
                                      )
                                    }
                                    showCode={false}
                                    size="xs"
                                  />
                                )}
                                {isTvMode || nonPlayable ? (
                                  <p
                                    className={`text-xs sm:text-sm font-semibold truncate ${
                                      isTvMode ? 'text-white' : 'text-slate-900 dark:text-slate-100'
                                    }`}
                                  >
                                    {m.whiteTitle ? (
                                      <span
                                        className={`font-mono text-[11px] mr-1 ${
                                          isTvMode ? 'text-amber-300' : 'text-slate-500'
                                        }`}
                                      >
                                        {m.whiteTitle}
                                      </span>
                                    ) : null}
                                    {m.whitePlayerName}
                                  </p>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openPlayerSheet({
                                        startNumber: m.whiteStartNumber,
                                        name: m.whitePlayerName,
                                        title: m.whiteTitle,
                                        rating: m.whiteRating,
                                        federation:
                                          m.whiteFederation ||
                                          (m.whiteStartNumber
                                            ? standingsFedByStartNumber.get(m.whiteStartNumber)
                                            : undefined) ||
                                          standingsFedByName.get(
                                            normalizePlayerKey(m.whitePlayerName),
                                          ),
                                      });
                                    }}
                                    title={`Ver ficha e histórico de ${m.whitePlayerName}`}
                                    className="text-left text-xs sm:text-sm font-semibold truncate text-slate-900 dark:text-slate-100 hover:text-[#0F1E36] dark:hover:text-emerald-300 hover:underline underline-offset-2 cursor-pointer"
                                  >
                                    {m.whiteTitle ? (
                                      <span className="font-mono text-[11px] mr-1 text-slate-500">
                                        {m.whiteTitle}
                                      </span>
                                    ) : null}
                                    {m.whitePlayerName}
                                  </button>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {outcomes.white && <PlayerOutcomeTag outcome={outcomes.white} compact />}
                                {!isTvMode && !nonPlayable && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleFavoritePlayer(m.whitePlayerName);
                                    }}
                                    aria-pressed={isWhiteFav}
                                    aria-label={
                                      isWhiteFav
                                        ? `Remover ${m.whitePlayerName} dos favoritos`
                                        : `Favoritar ${m.whitePlayerName}`
                                    }
                                    title={
                                      isWhiteFav
                                        ? 'Remover dos favoritos'
                                        : 'Acompanhar jogador (salvo neste aparelho)'
                                    }
                                    className="p-1.5 -mr-1 rounded-md hover:bg-amber-500/15 cursor-pointer transition-colors"
                                  >
                                    <Star
                                      className={`w-3.5 h-3.5 ${
                                        isWhiteFav
                                          ? 'fill-amber-400 text-amber-500'
                                          : 'text-slate-300 dark:text-slate-600 hover:text-amber-500'
                                      }`}
                                    />
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 min-w-0">
                              <div className="flex items-center gap-2 min-w-0">
                                <ChessPawnIcon pieceColor="black" className="w-3.5 h-3.5 shrink-0" />
                                {(m.blackFederation ||
                                  standingsFedByName.get(
                                    normalizePlayerKey(m.blackPlayerName),
                                  )) && (
                                  <FederationBadge
                                    code={
                                      m.blackFederation ||
                                      standingsFedByName.get(
                                        normalizePlayerKey(m.blackPlayerName),
                                      )
                                    }
                                    showCode={false}
                                    size="xs"
                                  />
                                )}
                                {isTvMode || nonPlayable ? (
                                  <p
                                    className={`text-xs sm:text-sm font-semibold truncate ${
                                      isTvMode ? 'text-white' : 'text-slate-900 dark:text-slate-100'
                                    }`}
                                  >
                                    {m.blackTitle ? (
                                      <span
                                        className={`font-mono text-[11px] mr-1 ${
                                          isTvMode ? 'text-amber-300' : 'text-slate-500'
                                        }`}
                                      >
                                        {m.blackTitle}
                                      </span>
                                    ) : null}
                                    {m.blackPlayerName}
                                  </p>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openPlayerSheet({
                                        startNumber: m.blackStartNumber,
                                        name: m.blackPlayerName,
                                        title: m.blackTitle,
                                        rating: m.blackRating,
                                        federation:
                                          m.blackFederation ||
                                          (m.blackStartNumber
                                            ? standingsFedByStartNumber.get(m.blackStartNumber)
                                            : undefined) ||
                                          standingsFedByName.get(
                                            normalizePlayerKey(m.blackPlayerName),
                                          ),
                                      });
                                    }}
                                    title={`Ver ficha e histórico de ${m.blackPlayerName}`}
                                    className="text-left text-xs sm:text-sm font-semibold truncate text-slate-900 dark:text-slate-100 hover:text-[#0F1E36] dark:hover:text-emerald-300 hover:underline underline-offset-2 cursor-pointer"
                                  >
                                    {m.blackTitle ? (
                                      <span className="font-mono text-[11px] mr-1 text-slate-500">
                                        {m.blackTitle}
                                      </span>
                                    ) : null}
                                    {m.blackPlayerName}
                                  </button>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {outcomes.black && <PlayerOutcomeTag outcome={outcomes.black} compact />}
                                {!isTvMode && !nonPlayable && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleFavoritePlayer(m.blackPlayerName);
                                    }}
                                    aria-pressed={isBlackFav}
                                    aria-label={
                                      isBlackFav
                                        ? `Remover ${m.blackPlayerName} dos favoritos`
                                        : `Favoritar ${m.blackPlayerName}`
                                    }
                                    title={
                                      isBlackFav
                                        ? 'Remover dos favoritos'
                                        : 'Acompanhar jogador (salvo neste aparelho)'
                                    }
                                    className="p-1.5 -mr-1 rounded-md hover:bg-amber-500/15 cursor-pointer transition-colors"
                                  >
                                    <Star
                                      className={`w-3.5 h-3.5 ${
                                        isBlackFav
                                          ? 'fill-amber-400 text-amber-500'
                                          : 'text-slate-300 dark:text-slate-600 hover:text-amber-500'
                                      }`}
                                    />
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div
                    className={`grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10 gap-3 ${
                      isTvMode ? '2xl:grid-cols-12' : ''
                    }`}
                  >
                    {filteredBoardMatches.map((m) => {
                      const nonPlayable = isNonPlayableMatch(m);
                      const isFeatured = featuredSlideIdSet.has(m.id);
                      const isFavTile = !isTvMode && isMatchFavorited(m);
                      let tileStyle = isTvMode
                        ? 'border-slate-700 bg-slate-900/90 text-slate-100'
                        : 'border-slate-400 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100';
                      let icon = <CircleDashed className="w-3.5 h-3.5 text-slate-400" />;

                      if (nonPlayable) {
                        tileStyle = isTvMode
                          ? 'border-dashed border-slate-800 bg-slate-950/70 text-slate-500 opacity-75'
                          : 'border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/50 text-slate-400 dark:text-slate-500 opacity-75';
                        icon = <MinusCircle className="w-3.5 h-3.5 text-slate-400" />;
                      } else if (m.status === 'APROVADO') {
                        tileStyle = isTvMode
                          ? 'border-emerald-500/80 bg-emerald-950/60 text-emerald-100'
                          : 'border-emerald-500 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-100';
                        icon = (
                          <CheckCircle2
                            className={`w-3.5 h-3.5 ${
                              isTvMode ? 'text-emerald-400' : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          />
                        );
                      } else if (m.status === 'AGUARDANDO_CONFERENCIA') {
                        tileStyle = isTvMode
                          ? 'border-amber-500/80 bg-amber-950/60 text-amber-100'
                          : 'border-amber-500 bg-amber-50/80 dark:bg-amber-950/40 text-amber-950 dark:text-amber-100';
                        icon = (
                          <Clock
                            className={`w-3.5 h-3.5 ${
                              isTvMode ? 'text-amber-400' : 'text-amber-600 dark:text-amber-400'
                            }`}
                          />
                        );
                      } else if (m.status === 'REJEITADO') {
                        tileStyle = isTvMode
                          ? 'border-red-500/80 bg-red-950/60 text-red-100'
                          : 'border-red-500 bg-red-50/80 dark:bg-red-950/40 text-red-950 dark:text-red-100';
                        icon = (
                          <AlertTriangle
                            className={`w-3.5 h-3.5 ${
                              isTvMode ? 'text-red-400' : 'text-red-600 dark:text-red-400'
                            }`}
                          />
                        );
                      }

                      const slideIdx = slideIndexById.get(m.id);

                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            if (slideIdx !== undefined) {
                              setCarouselIndex(Math.floor(slideIdx / CAROUSEL_PAGE_SIZE));
                              setCarouselResetTick((t) => t + 1);
                            }
                          }}
                          title={`Mesa ${String(m.boardNumber).padStart(2, '0')}: ${m.whitePlayerName} × ${m.blackPlayerName}`}
                          className={`aspect-square min-h-[86px] rounded-xl border-2 p-2.5 flex flex-col justify-between text-left transition-all duration-500 ease-out cursor-pointer ${tileStyle} ${
                            isFeatured
                              ? isTvMode
                                ? 'ring-2 ring-offset-2 ring-white ring-offset-slate-950 scale-[1.03]'
                                : 'ring-2 ring-offset-2 ring-[#0F1E36] dark:ring-white dark:ring-offset-slate-900 scale-[1.03]'
                              : isFavTile
                                ? 'ring-2 ring-amber-400 dark:ring-amber-500 hover:-translate-y-0.5'
                                : 'hover:-translate-y-0.5'
                          }`}
                        >
                          <div className="w-full flex items-center justify-between gap-1">
                            <span className="text-[10px] font-medium uppercase tracking-wider opacity-70 inline-flex items-center gap-1">
                              {isFavTile && (
                                <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-500 shrink-0" />
                              )}
                              Mesa
                            </span>
                            {icon}
                          </div>

                          <div className="w-full text-center font-mono text-2xl font-bold tabular-nums leading-none">
                            {String(m.boardNumber).padStart(2, '0')}
                          </div>

                          <div className="w-full text-center font-mono text-[11px] font-semibold truncate opacity-85">
                            {nonPlayable ? 'BYE' : m.submittedResult || 'Sem placar'}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Live Newly Approved Match Alert Overlay in TV Mode */}
        <div className="absolute bottom-4 sm:bottom-6 inset-x-3 sm:inset-x-6 z-50 flex justify-center pointer-events-none">
          <AnimatePresence mode="wait">
            {activeTvAlert && (() => {
              const alertOutcomes = getPlayerOutcomes(activeTvAlert.result);
              const queuedAhead = Math.max(0, tvAlertQueue.length - 1);
              return (
                <motion.div
                  key={activeTvAlert.key}
                  initial={{ opacity: 0, y: 24, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 16, scale: 0.97 }}
                  transition={{ duration: 0.25, ease: 'easeOut' }}
                  role="status"
                  aria-live="polite"
                  className="pointer-events-auto w-full max-w-3xl lg:max-w-4xl rounded-2xl bg-slate-950/96 backdrop-blur-md border-2 border-emerald-500/60 shadow-2xl overflow-hidden select-none"
                >
                  <div className="px-5 py-4 sm:px-7 sm:py-5 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="inline-flex items-center gap-2 text-[11px] sm:text-xs font-mono font-bold uppercase tracking-wider text-emerald-300">
                          <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                          {activeTvAlert.isCorrection ? 'Placar atualizado' : 'Resultado aprovado'}
                        </span>
                        <span className="px-2.5 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-xs sm:text-sm font-mono font-bold text-white tabular-nums shrink-0">
                          Mesa {String(activeTvAlert.boardNumber).padStart(2, '0')}
                        </span>
                        {queuedAhead > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-mono font-semibold text-emerald-200 tabular-nums shrink-0">
                            +{queuedAhead} na fila
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setTvAlertQueue((prev) => prev.slice(1))}
                        aria-label="Dispensar alerta"
                        title="Dispensar alerta"
                        className="w-7 h-7 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 inline-flex items-center justify-center cursor-pointer transition-colors shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 sm:gap-5">
                      <div className="min-w-0 flex items-center gap-2">
                        {alertOutcomes.white && (
                          <PlayerOutcomeTag outcome={alertOutcomes.white} compact />
                        )}
                        {activeTvAlert.whiteTitle && (
                          <span className="text-[11px] sm:text-xs font-mono font-bold px-1.5 py-0.5 rounded bg-amber-400/15 text-amber-300 border border-amber-400/30 shrink-0">
                            {activeTvAlert.whiteTitle}
                          </span>
                        )}
                        <span className="text-sm sm:text-base lg:text-lg font-bold text-white leading-snug break-words">
                          {activeTvAlert.whitePlayerName}
                        </span>
                      </div>

                      <div className="justify-self-center px-4 py-1.5 sm:px-5 sm:py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/50 font-mono text-base sm:text-xl lg:text-2xl font-bold text-emerald-200 tabular-nums whitespace-nowrap text-center">
                        {activeTvAlert.result}
                      </div>

                      <div className="min-w-0 flex items-center sm:justify-end gap-2">
                        {alertOutcomes.black && (
                          <PlayerOutcomeTag outcome={alertOutcomes.black} compact />
                        )}
                        {activeTvAlert.blackTitle && (
                          <span className="text-[11px] sm:text-xs font-mono font-bold px-1.5 py-0.5 rounded bg-amber-400/15 text-amber-300 border border-amber-400/30 shrink-0">
                            {activeTvAlert.blackTitle}
                          </span>
                        )}
                        <span className="text-sm sm:text-base lg:text-lg font-bold text-white leading-snug break-words sm:text-right">
                          {activeTvAlert.blackPlayerName}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="h-1.5 w-full bg-slate-800/90 overflow-hidden">
                    <motion.div
                      initial={{ scaleX: 1 }}
                      animate={{ scaleX: 0 }}
                      transition={{ duration: 7.5, ease: 'linear' }}
                      style={{ transformOrigin: 'left' }}
                      className="h-full w-full bg-emerald-400"
                    />
                  </div>
                </motion.div>
              );
            })()}
          </AnimatePresence>
        </div>

        {/* Floating Bottom-Right QR Code Overlay in TV Mode */}
        {isTvMode && showTvQr && tvQrDataUrl && (
          <div className="flex flex-col items-center gap-1.5 p-2 sm:p-2.5 rounded-2xl bg-slate-950/92 backdrop-blur-md border border-slate-700/80 shadow-2xl absolute bottom-4 right-4 sm:bottom-5 sm:right-5 z-40 select-none">
            <button
              type="button"
              onClick={() => setShowTvQr(false)}
              aria-label="Ocultar QR Code"
              title="Ocultar QR Code"
              className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-600 inline-flex items-center justify-center shadow-md cursor-pointer transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
            <div className="bg-white p-1.5 sm:p-2 rounded-xl shadow-inner">
              <img
                src={tvQrDataUrl}
                alt="QR Code para acompanhar o torneio no celular"
                className="w-20 h-20 sm:w-24 sm:h-24 lg:w-28 lg:h-28 block"
              />
            </div>
            <span className="text-[10px] sm:text-[11px] font-semibold text-slate-200 tracking-tight whitespace-nowrap">
              Acompanhe no celular
            </span>
          </div>
        )}
      </div>

      {!isTvMode && (
        <ShowroomPlayerSheet
          open={Boolean(selectedPlayer)}
          onClose={() => setSelectedPlayer(null)}
          tournamentId={activeTournamentId}
          tournamentName={activeTournamentName}
          chessResultsUrl={activeChessResultsUrl}
          activeRoundNumber={activeRoundNumber}
          player={selectedPlayer}
          currentRoundMatch={selectedPlayerCurrentMatch}
          standingRow={selectedPlayerStandingRow}
          standingsFedByName={standingsFedByName}
          standingsFedByStartNumber={standingsFedByStartNumber}
          loadingStandings={loadingOfficialStandings}
          hasChessResultsUrl={Boolean(activeChessResultsUrl)}
          isFavorite={Boolean(selectedPlayer && isPlayerFavorite(selectedPlayer.name))}
          onToggleFavorite={(name) => toggleFavoritePlayer(name)}
          onSelectPlayer={(next) => openPlayerSheet(next)}
          onJumpToBoard={handleJumpToPlayerBoard}
        />
      )}
    </div>
  );
}
