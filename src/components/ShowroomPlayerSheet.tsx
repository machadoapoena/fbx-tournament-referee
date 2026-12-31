import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import {
  ArrowRight,
  Building2,
  Calendar,
  ChevronRight,
  ExternalLink,
  FileCode2,
  Hash,
  MonitorPlay,
  RefreshCw,
  Star,
  TrendingDown,
  TrendingUp,
  Trophy,
  X,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { getPlayerOutcomes, isNonPlayableMatch, type PlayerOutcome } from '../lib/matchOutcomes';
import {
  MATCH_STATUS_LABELS,
  type ImportedPlayerCardResponse,
  type ImportedPlayerCardRound,
  type ImportedStandingRow,
  type MatchRecord,
} from '../types/chessArbiter';
import { ChessPawnIcon } from './ChessEmblem';
import { FederationBadge } from './FederationBadge';
import { PlayerOutcomeTag } from './PlayerOutcomeTag';

export interface SelectedShowroomPlayer {
  startNumber?: number;
  name: string;
  title?: string;
  rating?: number;
  federation?: string;
}

interface ShowroomPlayerSheetProps {
  open: boolean;
  onClose: () => void;
  tournamentId: string;
  tournamentName: string;
  chessResultsUrl?: string;
  activeRoundNumber: number;
  player: SelectedShowroomPlayer | null;
  currentRoundMatch: MatchRecord | null;
  standingRow: ImportedStandingRow | null;
  standingsFedByName: Map<string, string>;
  standingsFedByStartNumber: Map<number, string>;
  loadingStandings: boolean;
  hasChessResultsUrl: boolean;
  isFavorite: boolean;
  onToggleFavorite: (playerName: string) => void;
  onSelectPlayer: (nextPlayer: SelectedShowroomPlayer) => void;
  onJumpToBoard?: (match: MatchRecord) => void;
}

interface UnifiedHistoryRow {
  key: string;
  roundNumber: number;
  boardNumber: number;
  color: 'white' | 'black' | null;
  nonPlayable: boolean;
  opponentStartNumber?: number;
  opponentName: string;
  opponentTitle?: string;
  opponentRating?: number;
  opponentFed?: string;
  opponentClub?: string;
  opponentPoints?: string;
  scoreText: string;
  myOutcome: PlayerOutcome | null;
  canOpenOpponent: boolean;
  inProgress: boolean;
  awaitingApproval: boolean;
  pgnUrl?: string;
  source: 'APP' | 'CR';
}

function normalizeNameKey(value?: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/gi, ' ')
    .toLowerCase()
    .trim();
}

function isSelectablePlayerName(value?: string): boolean {
  const key = normalizeNameKey(value);
  return Boolean(
    key &&
      key !== 'bye' &&
      key !== 'nao emparceirado' &&
      key !== 'sem adversario' &&
      key !== 'not paired',
  );
}

function buildChessResultsPlayerUrl(tournamentUrl?: string, startNumber?: number): string | null {
  if (!tournamentUrl || !startNumber || startNumber < 1) return null;
  try {
    const u = new URL(tournamentUrl);
    u.searchParams.set('art', '9');
    u.searchParams.set('snr', String(startNumber));
    return u.toString();
  } catch {
    return null;
  }
}

function outcomeFromCrSingleResult(rawResult: string): PlayerOutcome | null {
  const cleaned = rawResult.trim().toLowerCase();
  if (!cleaned) return null;
  if (cleaned === '1' || cleaned === '+' || cleaned === '1k' || cleaned === '+k') return 'VITORIA';
  if (cleaned === '½' || cleaned === '0.5' || cleaned === '0,5' || cleaned === '1/2') return 'EMPATE';
  if (cleaned === '0' || cleaned === '-' || cleaned === '0k' || cleaned === '-k') return 'DERROTA';
  return null;
}

function formatCrSingleResultScore(rawResult: string, color: 'white' | 'black' | null): string {
  const cleaned = rawResult.trim();
  if (!cleaned) return '—';
  if (cleaned === '1') return color === 'black' ? '0 - 1' : color === 'white' ? '1 - 0' : '1';
  if (cleaned === '0') return color === 'black' ? '1 - 0' : color === 'white' ? '0 - 1' : '0';
  if (cleaned === '½' || cleaned === '0.5' || cleaned === '0,5') return '½ - ½';
  if (cleaned === '+') return color === 'black' ? '- - +' : '+ - -';
  if (cleaned === '-') return color === 'black' ? '+ - -' : '- - +';
  return cleaned;
}

export function ShowroomPlayerSheet({
  open,
  onClose,
  tournamentId,
  tournamentName,
  chessResultsUrl,
  activeRoundNumber,
  player,
  currentRoundMatch,
  standingRow,
  standingsFedByName,
  standingsFedByStartNumber,
  loadingStandings,
  hasChessResultsUrl,
  isFavorite,
  onToggleFavorite,
  onSelectPlayer,
  onJumpToBoard,
}: ShowroomPlayerSheetProps) {
  const [historyMatches, setHistoryMatches] = useState<MatchRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [refreshingHistory, setRefreshingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const fetchSeqRef = useRef(0);

  const [playerCard, setPlayerCard] = useState<ImportedPlayerCardResponse | null>(null);
  const [loadingCard, setLoadingCard] = useState(false);
  const cardSeqRef = useRef(0);

  const playerName = player?.name?.trim() || '';
  const playerKey = normalizeNameKey(playerName);
  const resolvedStartNumber =
    (player?.startNumber && player.startNumber > 0 ? player.startNumber : undefined) ||
    (standingRow?.startNumber && standingRow.startNumber > 0
      ? standingRow.startNumber
      : undefined);

  const isTargetPlayerSide = useCallback(
    (sideStartNumber?: number, sideName?: string): boolean => {
      const targetSno = resolvedStartNumber || playerCard?.startNumber;
      if (targetSno && sideStartNumber && sideStartNumber > 0) {
        return sideStartNumber === targetSno;
      }
      return Boolean(playerKey && normalizeNameKey(sideName) === playerKey);
    },
    [resolvedStartNumber, playerCard?.startNumber, playerKey],
  );

  const fetchPlayerCard = useCallback(
    async (forceRefresh = false, signal?: AbortSignal) => {
      const crUrl = chessResultsUrl?.trim();
      if (!open || !crUrl || (!resolvedStartNumber && !playerName)) {
        setPlayerCard(null);
        setLoadingCard(false);
        return;
      }

      const seq = ++cardSeqRef.current;
      setLoadingCard(true);
      try {
        const res = await fetch('/api/chess-results/player', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify({
            url: crUrl,
            startNumber: resolvedStartNumber || 0,
            playerName,
            rating: player?.rating || standingRow?.rating || 0,
            forceRefresh,
          }),
        });
        if (!res.ok) {
          if (seq === cardSeqRef.current && !signal?.aborted) {
            setPlayerCard(null);
          }
          return;
        }
        const data = (await res.json()) as ImportedPlayerCardResponse;
        if (seq !== cardSeqRef.current || signal?.aborted) return;
        setPlayerCard(data);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq === cardSeqRef.current && !signal?.aborted) {
          setPlayerCard(null);
        }
      } finally {
        if (seq === cardSeqRef.current && !signal?.aborted) {
          setLoadingCard(false);
        }
      }
    },
    [open, chessResultsUrl, resolvedStartNumber, playerName, player?.rating, standingRow?.rating],
  );

  const fetchPlayerHistory = useCallback(
    async (forceRefresh = false) => {
      if (!open || !tournamentId || (!playerName && !resolvedStartNumber)) return;
      const seq = ++fetchSeqRef.current;
      if (forceRefresh) {
        setRefreshingHistory(true);
      } else {
        setLoadingHistory(true);
      }
      setHistoryError(null);

      try {
        const params = new URLSearchParams({
          type: 'player-history',
          tournamentId,
        });
        if (resolvedStartNumber) params.set('startNumber', String(resolvedStartNumber));
        if (playerName) params.set('playerName', playerName);
        if (forceRefresh) params.set('forceRefresh', '1');

        const res = await fetch(`/api/showroom?${params.toString()}`);
        if (res.ok) {
          const data = (await res.json()) as { matches?: MatchRecord[] };
          if (Array.isArray(data.matches)) {
            if (seq !== fetchSeqRef.current) return;
            setHistoryMatches(data.matches);
            setLoadingHistory(false);
            setRefreshingHistory(false);
            return;
          }
        }
        throw new Error('Fallback to Firestore');
      } catch {
        try {
          const matchesRef = collection(db, 'tournaments', tournamentId, 'matches');
          const queries = [];
          if (resolvedStartNumber) {
            queries.push(
              getDocs(
                query(matchesRef, where('whiteStartNumber', '==', resolvedStartNumber), limit(60)),
              ),
              getDocs(
                query(matchesRef, where('blackStartNumber', '==', resolvedStartNumber), limit(60)),
              ),
            );
          }
          if (playerName) {
            queries.push(
              getDocs(query(matchesRef, where('whitePlayerName', '==', playerName), limit(60))),
              getDocs(query(matchesRef, where('blackPlayerName', '==', playerName), limit(60))),
            );
          }
          const snaps = await Promise.all(queries);
          if (seq !== fetchSeqRef.current) return;
          const byId = new Map<string, MatchRecord>();
          for (const snap of snaps) {
            for (const d of snap.docs) {
              byId.set(d.id, { ...(d.data() as Omit<MatchRecord, 'id'>), id: d.id });
            }
          }
          const sorted = Array.from(byId.values()).sort(
            (a, b) => a.roundNumber - b.roundNumber || a.boardNumber - b.boardNumber,
          );
          setHistoryMatches(sorted);
        } catch {
          if (seq === fetchSeqRef.current) {
            setHistoryError('Não foi possível carregar o histórico de rodadas no momento.');
          }
        } finally {
          if (seq === fetchSeqRef.current) {
            setLoadingHistory(false);
            setRefreshingHistory(false);
          }
        }
      }
    },
    [open, tournamentId, playerName, resolvedStartNumber],
  );

  useEffect(() => {
    if (!open || (!playerName && !resolvedStartNumber)) {
      setHistoryMatches([]);
      setHistoryError(null);
      setLoadingHistory(false);
      setRefreshingHistory(false);
      setPlayerCard(null);
      setLoadingCard(false);
      return;
    }
    setPlayerCard(null);
    const controller = new AbortController();
    void fetchPlayerHistory(false);
    void fetchPlayerCard(false, controller.signal);
    return () => controller.abort();
  }, [open, playerName, resolvedStartNumber, tournamentId, fetchPlayerHistory, fetchPlayerCard]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  // Merge currentRoundMatch so the active round is always visible immediately even while loading
  const mergedAppHistory = useMemo(() => {
    const byRound = new Map<number, MatchRecord>();
    for (const m of historyMatches) {
      byRound.set(m.roundNumber, m);
    }
    if (currentRoundMatch && !byRound.has(currentRoundMatch.roundNumber)) {
      byRound.set(currentRoundMatch.roundNumber, currentRoundMatch);
    }
    return Array.from(byRound.values()).sort(
      (a, b) => a.roundNumber - b.roundNumber || a.boardNumber - b.boardNumber,
    );
  }, [historyMatches, currentRoundMatch]);

  // Enrich player metadata from playerCard (art=9), standingRow, currentRoundMatch, and historyMatches
  const resolvedProfile = useMemo(() => {
    let startNumber = resolvedStartNumber || (playerCard?.startNumber || undefined);
    let title = player?.title || standingRow?.title || playerCard?.title || '';
    let rating =
      playerCard?.ratingInternational || player?.rating || standingRow?.rating || 0;
    const ratingNational = playerCard?.ratingNational || 0;
    const performanceRating = playerCard?.performanceRating || 0;
    let federation =
      player?.federation ||
      standingRow?.federation ||
      playerCard?.federation ||
      (startNumber ? standingsFedByStartNumber.get(startNumber) : undefined) ||
      standingsFedByName.get(playerKey) ||
      '';

    for (const m of mergedAppHistory) {
      const isWhite = isTargetPlayerSide(m.whiteStartNumber, m.whitePlayerName);
      const isBlack = isTargetPlayerSide(m.blackStartNumber, m.blackPlayerName);
      if (isWhite) {
        if (!startNumber && m.whiteStartNumber) startNumber = m.whiteStartNumber;
        if (!title && m.whiteTitle) title = m.whiteTitle;
        if (!rating && m.whiteRating) rating = m.whiteRating;
        if (!federation && m.whiteFederation) federation = m.whiteFederation;
      } else if (isBlack) {
        if (!startNumber && m.blackStartNumber) startNumber = m.blackStartNumber;
        if (!title && m.blackTitle) title = m.blackTitle;
        if (!rating && m.blackRating) rating = m.blackRating;
        if (!federation && m.blackFederation) federation = m.blackFederation;
      }
    }

    const rank = standingRow?.rank || playerCard?.rank || 0;
    const points = standingRow?.points || playerCard?.points || '';

    return {
      startNumber,
      name: playerName,
      title: title || undefined,
      rating: rating > 0 ? rating : undefined,
      ratingNational: ratingNational > 0 ? ratingNational : undefined,
      performanceRating: performanceRating > 0 ? performanceRating : undefined,
      federation: federation || undefined,
      clubOrCity: playerCard?.clubOrCity || undefined,
      fideId: playerCard?.fideId || undefined,
      identNumber: playerCard?.identNumber || undefined,
      yearOfBirth: playerCard?.yearOfBirth || undefined,
      rank: rank > 0 ? rank : undefined,
      points: points || undefined,
      fideRatingDelta: playerCard?.fideRatingDelta ?? null,
      fideRatingDeltaText: playerCard?.fideRatingDeltaText || '',
      nationalRatingDelta: playerCard?.nationalRatingDelta ?? null,
      nationalRatingDeltaText: playerCard?.nationalRatingDeltaText || '',
    };
  }, [
    resolvedStartNumber,
    playerCard,
    player,
    standingRow,
    standingsFedByStartNumber,
    standingsFedByName,
    playerKey,
    mergedAppHistory,
    playerName,
    isTargetPlayerSide,
  ]);

  const extractPerspective = useCallback(
    (m: MatchRecord) => {
      const isWhite = isTargetPlayerSide(m.whiteStartNumber, m.whitePlayerName);
      const nonPlayable = isNonPlayableMatch(m);
      const opponentStartNumber = isWhite ? m.blackStartNumber : m.whiteStartNumber;
      const opponentName = isWhite ? m.blackPlayerName : m.whitePlayerName;
      const opponentTitle = isWhite ? m.blackTitle : m.whiteTitle;
      const opponentRating = isWhite ? m.blackRating : m.whiteRating;
      const opponentFed =
        (isWhite ? m.blackFederation : m.whiteFederation) ||
        (opponentStartNumber ? standingsFedByStartNumber.get(opponentStartNumber) : undefined) ||
        standingsFedByName.get(normalizeNameKey(opponentName));
      const effectiveResult = m.submittedResult || m.chessResultsResult;
      const outcomes = nonPlayable
        ? { white: null, black: null }
        : getPlayerOutcomes(effectiveResult);
      const myOutcome = isWhite ? outcomes.white : outcomes.black;
      const canOpenOpponent = !nonPlayable && isSelectablePlayerName(opponentName);

      return {
        isWhite,
        nonPlayable,
        opponentStartNumber,
        opponentName,
        opponentTitle,
        opponentRating,
        opponentFed,
        effectiveResult,
        myOutcome,
        canOpenOpponent,
      };
    },
    [isTargetPlayerSide, standingsFedByStartNumber, standingsFedByName],
  );

  // Unified round-by-round history combining live Firestore matches + official Chess-Results art=9 rounds
  const unifiedHistory = useMemo<UnifiedHistoryRow[]>(() => {
    const crRoundsByNumber = new Map<number, ImportedPlayerCardRound>();
    if (playerCard?.rounds) {
      for (const r of playerCard.rounds) {
        crRoundsByNumber.set(r.roundNumber, r);
      }
    }

    const rowsByRound = new Map<number, UnifiedHistoryRow>();

    // 1. Seed with Chess-Results art=9 official rounds (covers all rounds published on CR + PGN + club)
    for (const cr of crRoundsByNumber.values()) {
      const nonPlayable = !isSelectablePlayerName(cr.opponentName) || cr.color === null;
      const myOutcome = outcomeFromCrSingleResult(cr.result);
      const opponentFed =
        cr.opponentFederation ||
        (cr.opponentStartNumber ? standingsFedByStartNumber.get(cr.opponentStartNumber) : undefined) ||
        standingsFedByName.get(normalizeNameKey(cr.opponentName));

      rowsByRound.set(cr.roundNumber, {
        key: `cr_r${cr.roundNumber}`,
        roundNumber: cr.roundNumber,
        boardNumber: cr.boardNumber,
        color: cr.color,
        nonPlayable,
        opponentStartNumber: cr.opponentStartNumber > 0 ? cr.opponentStartNumber : undefined,
        opponentName: cr.opponentName || 'BYE / Sem adversário',
        opponentTitle: cr.opponentTitle || undefined,
        opponentRating: cr.opponentRating > 0 ? cr.opponentRating : undefined,
        opponentFed: opponentFed || undefined,
        opponentClub: cr.opponentClub || undefined,
        opponentPoints: cr.opponentPoints || undefined,
        scoreText: nonPlayable
          ? cr.result
            ? `BYE (${cr.result})`
            : 'BYE'
          : formatCrSingleResultScore(cr.result, cr.color),
        myOutcome,
        canOpenOpponent: !nonPlayable && isSelectablePlayerName(cr.opponentName),
        inProgress: !nonPlayable && !cr.result,
        awaitingApproval: false,
        pgnUrl: cr.pgnUrl,
        source: 'CR',
      });
    }

    // 2. Overlay live Firestore matches (real-time arbiter submissions take priority over CR lag)
    for (const m of mergedAppHistory) {
      const p = extractPerspective(m);
      const cr = crRoundsByNumber.get(m.roundNumber);
      const hasAppResult = Boolean(m.submittedResult || m.chessResultsResult);
      const crOutcome = cr ? outcomeFromCrSingleResult(cr.result) : null;

      const scoreText = p.nonPlayable
        ? 'BYE'
        : hasAppResult
          ? m.submittedResult || m.chessResultsResult || '—'
          : cr && cr.result
            ? formatCrSingleResultScore(cr.result, cr.color ?? (p.isWhite ? 'white' : 'black'))
            : '—';

      const myOutcome = p.myOutcome ?? crOutcome;

      rowsByRound.set(m.roundNumber, {
        key: m.id,
        roundNumber: m.roundNumber,
        boardNumber: m.boardNumber || cr?.boardNumber || 0,
        color: p.nonPlayable ? null : p.isWhite ? 'white' : 'black',
        nonPlayable: p.nonPlayable,
        opponentStartNumber:
          p.opponentStartNumber || (cr && cr.opponentStartNumber > 0 ? cr.opponentStartNumber : undefined),
        opponentName: p.opponentName || cr?.opponentName || 'BYE / Sem adversário',
        opponentTitle: p.opponentTitle || cr?.opponentTitle || undefined,
        opponentRating:
          p.opponentRating || (cr && cr.opponentRating > 0 ? cr.opponentRating : undefined),
        opponentFed: p.opponentFed || cr?.opponentFederation || undefined,
        opponentClub: cr?.opponentClub || undefined,
        opponentPoints: cr?.opponentPoints || undefined,
        scoreText,
        myOutcome,
        canOpenOpponent: p.canOpenOpponent,
        inProgress: !p.nonPlayable && !hasAppResult && !(cr && cr.result),
        awaitingApproval: !p.nonPlayable && Boolean(m.submittedResult) && m.status !== 'APROVADO',
        pgnUrl: cr?.pgnUrl,
        source: 'APP',
      });
    }

    return Array.from(rowsByRound.values()).sort(
      (a, b) => a.roundNumber - b.roundNumber || a.boardNumber - b.boardNumber,
    );
  }, [playerCard, mergedAppHistory, extractPerspective, standingsFedByStartNumber, standingsFedByName]);

  const recordSummary = useMemo(() => {
    let wins = 0;
    let draws = 0;
    let losses = 0;
    let pending = 0;
    for (const row of unifiedHistory) {
      if (row.myOutcome === 'VITORIA') wins += 1;
      else if (row.myOutcome === 'EMPATE') draws += 1;
      else if (row.myOutcome === 'DERROTA') losses += 1;
      else if (!row.nonPlayable) pending += 1;
    }
    return { wins, draws, losses, pending, decided: wins + draws + losses };
  }, [unifiedHistory]);

  if (!open || !player || !playerName) return null;

  const chessResultsPlayerUrl =
    playerCard?.chessResultsUrl ||
    buildChessResultsPlayerUrl(chessResultsUrl, resolvedProfile.startNumber);

  const activeRoundPerspective = currentRoundMatch
    ? extractPerspective(currentRoundMatch)
    : null;

  const activeDeltaValue =
    resolvedProfile.fideRatingDelta !== null
      ? resolvedProfile.fideRatingDelta
      : resolvedProfile.nationalRatingDelta;
  const activeDeltaText =
    resolvedProfile.fideRatingDelta !== null
      ? resolvedProfile.fideRatingDeltaText
      : resolvedProfile.nationalRatingDeltaText;
  const activeDeltaLabel =
    resolvedProfile.fideRatingDelta !== null
      ? 'FIDE +/-'
      : resolvedProfile.nationalRatingDelta !== null
        ? 'Nac. +/-'
        : 'FIDE +/-';

  const performanceDiff =
    resolvedProfile.performanceRating && resolvedProfile.rating
      ? resolvedProfile.performanceRating - resolvedProfile.rating
      : null;

  const handleRefreshAll = () => {
    void fetchPlayerHistory(true);
    void fetchPlayerCard(true);
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-950/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="showroom-player-sheet-title"
        className="w-full sm:max-w-lg max-h-[90vh] sm:max-h-[88vh] bg-white dark:bg-slate-900 border-t sm:border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Top Mobile Drag Indicator */}
        <div className="sm:hidden flex justify-center pt-2 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                {resolvedProfile.title && (
                  <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                    {resolvedProfile.title}
                  </span>
                )}
                <h3
                  id="showroom-player-sheet-title"
                  className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 leading-snug break-words"
                >
                  {resolvedProfile.name}
                </h3>
              </div>

              <div className="flex items-center gap-x-2.5 gap-y-1 flex-wrap text-xs text-slate-600 dark:text-slate-400">
                {resolvedProfile.federation && (
                  <FederationBadge
                    code={resolvedProfile.federation}
                    showCode
                    showName
                    size="sm"
                    codeClassName="font-mono text-xs font-semibold text-slate-700 dark:text-slate-200"
                    nameClassName="text-xs text-slate-500 dark:text-slate-400"
                  />
                )}
                {resolvedProfile.clubOrCity && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
                    {resolvedProfile.clubOrCity}
                  </span>
                )}
                {resolvedProfile.startNumber ? (
                  <span className="inline-flex items-center gap-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    <Hash className="w-3 h-3" />
                    SNo {resolvedProfile.startNumber}
                  </span>
                ) : null}
                {resolvedProfile.yearOfBirth && (
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    Nasc. {resolvedProfile.yearOfBirth}
                  </span>
                )}
              </div>

              {/* External IDs & Official Links */}
              <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-[11px] text-slate-500 dark:text-slate-400">
                {resolvedProfile.fideId && (
                  <a
                    href={`https://ratings.fide.com/profile/${resolvedProfile.fideId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-slate-600 dark:text-slate-300 hover:text-[#0F1E36] dark:hover:text-emerald-300 hover:underline underline-offset-2"
                  >
                    <span>FIDE {resolvedProfile.fideId}</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                )}
                {resolvedProfile.identNumber && (
                  <span className="font-mono">ID {resolvedProfile.identNumber}</span>
                )}
                {chessResultsPlayerUrl && (
                  <a
                    href={chessResultsPlayerUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[#0F1E36] dark:text-emerald-300 hover:underline underline-offset-2"
                  >
                    <span>Chess-Results</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                <span className="truncate opacity-80">{tournamentName}</span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onToggleFavorite(resolvedProfile.name)}
                aria-pressed={isFavorite}
                aria-label={
                  isFavorite
                    ? `Remover ${resolvedProfile.name} dos favoritos`
                    : `Favoritar ${resolvedProfile.name}`
                }
                className={`min-h-[36px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                  isFavorite
                    ? 'bg-amber-500 text-slate-950 border-amber-500'
                    : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Star
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isFavorite
                      ? 'fill-slate-950 text-slate-950'
                      : 'text-slate-400'
                  }`}
                />
                <span className="hidden xs:inline sm:inline">
                  {isFavorite ? 'Favorito' : 'Favoritar'}
                </span>
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label="Fechar ficha do jogador"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Primary Stats Strip: Position, Points, Rating Variation (FIDE +/-) */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3 py-2.5 text-center">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Posição
              </div>
              <div className="mt-1 font-mono text-lg font-extrabold tabular-nums text-slate-900 dark:text-slate-100">
                {resolvedProfile.rank ? (
                  `${resolvedProfile.rank}º`
                ) : (loadingStandings || loadingCard) && hasChessResultsUrl ? (
                  <span className="inline-block w-8 h-5 bg-slate-200 dark:bg-slate-800 rounded animate-pulse align-middle" />
                ) : (
                  '—'
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3 py-2.5 text-center">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Pontos
              </div>
              <div className="mt-1 font-mono text-lg font-extrabold tabular-nums text-emerald-700 dark:text-emerald-400">
                {resolvedProfile.points ? (
                  resolvedProfile.points
                ) : (loadingStandings || loadingCard) && hasChessResultsUrl ? (
                  <span className="inline-block w-8 h-5 bg-slate-200 dark:bg-slate-800 rounded animate-pulse align-middle" />
                ) : (
                  '—'
                )}
              </div>
            </div>

            <div
              className={`rounded-xl border px-3 py-2.5 text-center transition-colors ${
                activeDeltaValue !== null && activeDeltaValue > 0
                  ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30'
                  : activeDeltaValue !== null && activeDeltaValue < 0
                    ? 'border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60'
              }`}
            >
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {activeDeltaLabel}
              </div>
              <div
                className={`mt-1 font-mono text-lg font-extrabold tabular-nums inline-flex items-center justify-center gap-1 ${
                  activeDeltaValue !== null && activeDeltaValue > 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : activeDeltaValue !== null && activeDeltaValue < 0
                      ? 'text-rose-700 dark:text-rose-400'
                      : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {activeDeltaText ? (
                  <>
                    {activeDeltaValue !== null && activeDeltaValue > 0 && (
                      <TrendingUp className="w-4 h-4 shrink-0" />
                    )}
                    {activeDeltaValue !== null && activeDeltaValue < 0 && (
                      <TrendingDown className="w-4 h-4 shrink-0" />
                    )}
                    <span>{activeDeltaText}</span>
                  </>
                ) : loadingCard && hasChessResultsUrl ? (
                  <span className="inline-block w-10 h-5 bg-slate-200 dark:bg-slate-800 rounded animate-pulse align-middle" />
                ) : (
                  '—'
                )}
              </div>
            </div>
          </div>

          {/* Secondary Rating Details: FIDE, Performance, National Rating */}
          <div
            className={`grid gap-2 ${
              resolvedProfile.ratingNational ? 'grid-cols-3' : 'grid-cols-2'
            }`}
          >
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 px-3 py-2 flex flex-col items-center justify-center text-center">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Rating FIDE
              </span>
              <span className="mt-0.5 font-mono text-sm sm:text-base font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {resolvedProfile.rating || '—'}
              </span>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 px-3 py-2 flex flex-col items-center justify-center text-center">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Performance
              </span>
              {resolvedProfile.performanceRating ? (
                <div className="mt-0.5 flex items-baseline gap-1">
                  <span className="font-mono text-sm sm:text-base font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {resolvedProfile.performanceRating}
                  </span>
                  {performanceDiff !== null && performanceDiff !== 0 && (
                    <span
                      className={`font-mono text-[10px] font-semibold tabular-nums ${
                        performanceDiff > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      ({performanceDiff > 0 ? `+${performanceDiff}` : performanceDiff})
                    </span>
                  )}
                </div>
              ) : loadingCard && hasChessResultsUrl ? (
                <span className="mt-1 inline-block w-10 h-4 bg-slate-200 dark:bg-slate-800 rounded animate-pulse" />
              ) : (
                <span className="mt-0.5 font-mono text-sm sm:text-base font-bold text-slate-400">
                  —
                </span>
              )}
            </div>

            {resolvedProfile.ratingNational ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 px-3 py-2 flex flex-col items-center justify-center text-center">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Rating Nac.
                </span>
                <span className="mt-0.5 font-mono text-sm sm:text-base font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  {resolvedProfile.ratingNational}
                </span>
              </div>
            ) : null}
          </div>

          {/* Official Tiebreaks (when available from Chess-Results) */}
          {standingRow && standingRow.tiebreaks.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                <Trophy className="w-3 h-3" />
                Desempates:
              </span>
              {standingRow.tiebreaks.slice(0, 4).map((tb) => (
                <span
                  key={tb.label}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-300"
                >
                  <span className="text-slate-500 dark:text-slate-400">{tb.label}:</span>
                  <span className="font-semibold">{tb.value}</span>
                </span>
              ))}
            </div>
          )}

          {/* Active Round Match Card */}
          {currentRoundMatch && activeRoundPerspective && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-white p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
                <span className="font-mono text-xs font-bold tracking-wider text-emerald-300">
                  RODADA {currentRoundMatch.roundNumber} · MESA{' '}
                  {String(currentRoundMatch.boardNumber).padStart(2, '0')}
                </span>
                <span className="text-[11px] font-medium text-slate-300">
                  {activeRoundPerspective.nonPlayable
                    ? 'BYE / Automática'
                    : MATCH_STATUS_LABELS[currentRoundMatch.status]}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs text-slate-300">
                    <ChessPawnIcon
                      pieceColor={activeRoundPerspective.isWhite ? 'white' : 'black'}
                      className="w-4 h-4 shrink-0"
                    />
                    <span>
                      Jogando de{' '}
                      <strong className="text-white">
                        {activeRoundPerspective.isWhite ? 'Brancas' : 'Pretas'}
                      </strong>{' '}
                      contra
                    </span>
                  </div>

                  {activeRoundPerspective.canOpenOpponent ? (
                    <button
                      type="button"
                      onClick={() =>
                        onSelectPlayer({
                          startNumber: activeRoundPerspective.opponentStartNumber,
                          name: activeRoundPerspective.opponentName,
                          title: activeRoundPerspective.opponentTitle,
                          rating: activeRoundPerspective.opponentRating,
                          federation: activeRoundPerspective.opponentFed,
                        })
                      }
                      className="group inline-flex items-center gap-1.5 text-left max-w-full cursor-pointer"
                      title={`Abrir ficha de ${activeRoundPerspective.opponentName}`}
                    >
                      {activeRoundPerspective.opponentFed && (
                        <FederationBadge
                          code={activeRoundPerspective.opponentFed}
                          showCode={false}
                          size="xs"
                        />
                      )}
                      {activeRoundPerspective.opponentTitle && (
                        <span className="font-mono text-[11px] font-semibold text-amber-300 shrink-0">
                          {activeRoundPerspective.opponentTitle}
                        </span>
                      )}
                      <span className="font-display text-sm font-bold text-white group-hover:text-emerald-300 underline decoration-slate-600 group-hover:decoration-emerald-400 underline-offset-2 truncate">
                        {activeRoundPerspective.opponentName}
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-emerald-300 shrink-0" />
                    </button>
                  ) : (
                    <p className="font-display text-sm font-semibold text-slate-300">
                      {activeRoundPerspective.opponentName || 'BYE / Sem adversário'}
                    </p>
                  )}

                  {activeRoundPerspective.opponentRating ? (
                    <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                      Rating {activeRoundPerspective.opponentRating}
                    </div>
                  ) : null}
                </div>

                <div className="shrink-0 flex flex-col items-end gap-1">
                  <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 font-mono text-base font-extrabold tabular-nums text-white">
                    {activeRoundPerspective.nonPlayable
                      ? 'BYE'
                      : activeRoundPerspective.effectiveResult || '×'}
                  </span>
                  {activeRoundPerspective.myOutcome && (
                    <PlayerOutcomeTag outcome={activeRoundPerspective.myOutcome} compact />
                  )}
                </div>
              </div>

              {onJumpToBoard && !activeRoundPerspective.nonPlayable && (
                <button
                  type="button"
                  onClick={() => onJumpToBoard(currentRoundMatch)}
                  className="w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 transition-colors cursor-pointer"
                >
                  <MonitorPlay className="w-3.5 h-3.5" />
                  <span>
                    Destacar Mesa {String(currentRoundMatch.boardNumber).padStart(2, '0')} no placar
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {/* Round-by-Round Match History */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Calendar className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Histórico de rodadas
                </h4>
                {recordSummary.decided > 0 && (
                  <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 tabular-nums">
                    {recordSummary.wins}V · {recordSummary.draws}E · {recordSummary.losses}D
                  </span>
                )}
              </div>

              <button
                type="button"
                disabled={loadingHistory || refreshingHistory || loadingCard}
                onClick={handleRefreshAll}
                aria-label="Atualizar dados e histórico do jogador"
                title="Atualizar dados do Chess-Results e histórico"
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    loadingHistory || refreshingHistory || loadingCard ? 'animate-spin' : ''
                  }`}
                />
              </button>
            </div>

            {(loadingHistory || loadingCard) && unifiedHistory.length === 0 ? (
              <div className="space-y-2">
                {[1, 2, 3].map((n) => (
                  <div
                    key={n}
                    className="h-12 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse"
                  />
                ))}
              </div>
            ) : historyError && unifiedHistory.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                {historyError}
              </div>
            ) : unifiedHistory.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhuma partida registrada para este jogador nas rodadas sincronizadas.
              </div>
            ) : (
              <div className="space-y-1.5">
                {unifiedHistory.map((row) => {
                  const isCurrentRound = row.roundNumber === activeRoundNumber;

                  return (
                    <div
                      key={row.key}
                      className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2.5 transition-colors ${
                        isCurrentRound
                          ? 'border-[#0F1E36]/30 dark:border-slate-600 bg-slate-50 dark:bg-slate-800/60'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div className="flex flex-col items-center justify-center min-w-[42px] px-1.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0">
                          <span className="font-mono text-[11px] font-bold text-slate-900 dark:text-slate-100 leading-none">
                            R{row.roundNumber}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 leading-none mt-1">
                            {row.boardNumber > 0
                              ? `M${String(row.boardNumber).padStart(2, '0')}`
                              : '—'}
                          </span>
                        </div>

                        {row.color ? (
                          <ChessPawnIcon
                            pieceColor={row.color}
                            className="w-4 h-4 shrink-0"
                          />
                        ) : (
                          <span className="w-4 h-4 shrink-0 inline-flex items-center justify-center font-mono text-[10px] text-slate-400">
                            ·
                          </span>
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {row.opponentFed && (
                              <FederationBadge
                                code={row.opponentFed}
                                showCode={false}
                                size="xs"
                              />
                            )}
                            {row.canOpenOpponent ? (
                              <button
                                type="button"
                                onClick={() =>
                                  onSelectPlayer({
                                    startNumber: row.opponentStartNumber,
                                    name: row.opponentName,
                                    title: row.opponentTitle,
                                    rating: row.opponentRating,
                                    federation: row.opponentFed,
                                  })
                                }
                                title={`Ver ficha de ${row.opponentName}`}
                                className="text-left text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 hover:text-[#0F1E36] dark:hover:text-emerald-300 hover:underline underline-offset-2 truncate cursor-pointer"
                              >
                                {row.opponentTitle ? (
                                  <span className="font-mono text-[11px] text-slate-500 dark:text-amber-300 mr-1">
                                    {row.opponentTitle}
                                  </span>
                                ) : null}
                                {row.opponentName}
                              </button>
                            ) : (
                              <span className="text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400 truncate">
                                {row.opponentName || 'BYE / Sem adversário'}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {row.color && (
                              <span>{row.color === 'white' ? 'Brancas' : 'Pretas'}</span>
                            )}
                            {row.opponentRating ? (
                              <span className="font-mono tabular-nums">· {row.opponentRating}</span>
                            ) : null}
                            {row.opponentClub ? (
                              <span>· {row.opponentClub}</span>
                            ) : null}
                            {row.inProgress && <span>· Em jogo</span>}
                            {row.awaitingApproval && (
                              <span className="text-amber-600 dark:text-amber-400">
                                · Em conferência
                              </span>
                            )}
                            {row.pgnUrl && (
                              <a
                                href={row.pgnUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 font-mono text-[10px] font-semibold text-[#0F1E36] dark:text-emerald-300 hover:underline underline-offset-2"
                                title="Abrir partida PGN no Chess-Results"
                              >
                                · <FileCode2 className="w-3 h-3" /> PGN
                              </a>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span className="font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {row.scoreText}
                        </span>
                        {row.myOutcome ? (
                          <PlayerOutcomeTag outcome={row.myOutcome} compact />
                        ) : row.nonPlayable ? (
                          <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                            BYE
                          </span>
                        ) : (
                          <span className="text-[10px] font-medium text-slate-400">
                            Aguardando
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
