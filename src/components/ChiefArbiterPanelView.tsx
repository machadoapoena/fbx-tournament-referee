import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  Bell,
  BellRing,
  Check,
  CheckCheck,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  CircleDashed,
  Clock,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  Flag,
  GitCompareArrows,
  LayoutGrid,
  List,
  ListChecks,
  Megaphone,
  MinusCircle,
  MonitorPlay,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTournamentData } from '../context/TournamentDataContext';
import { formatMatchArbitersLabel, getMatchAssignedArbiters } from '../lib/arbiterAssignments';
import { db } from '../lib/firebase';
import { formatReadableError, handleFirestoreError, OperationType } from '../lib/firestoreErrors';
import {
  getPlayerOutcomes,
  hasChessResultsDivergence,
  isNonPlayableMatch,
  normalizeResultKey,
} from '../lib/matchOutcomes';
import { exportMatchSlipsPdf, exportPairingsWallSheetPdf } from '../lib/printPdf';
import { lazyWithRetry } from '../lib/pwaRecovery';
import {
  formatAlertRelativeTime,
  resolveBoardAlert,
} from '../lib/boardAlerts';
import {
  MATCH_STATUS_LABELS,
  PRIMARY_RESULT_OPTIONS,
  ROUND_STATUS_LABELS,
  SPECIAL_RESULT_OPTIONS,
  type ArbiterRecord,
  type BoardAlertRecord,
  type ImportedPairing,
  type ImportedPairingsResponse,
  type MatchRecord,
  type MatchStatus,
  type RoundRecord,
  type TvBannerRecord,
} from '../types/chessArbiter';
import { ChessPawnIcon } from './ChessEmblem';
import { FederationBadge } from './FederationBadge';
import { NotifyArbiterModal } from './NotifyArbiterModal';
import { PlayerOutcomeTag } from './PlayerOutcomeTag';
import { RoundStatsModal } from './RoundStatsModal';
import { TvBannerModal } from './TvBannerModal';

const ChessResultsCompareModal = lazy(() =>
  import('./ChessResultsCompareModal').then((m) => ({ default: m.ChessResultsCompareModal })),
);
const QueueReviewModal = lazyWithRetry(() =>
  import('./QueueReviewModal').then((m) => ({ default: m.QueueReviewModal })),
);
const ShowroomModal = lazy(() =>
  import('./ShowroomModal').then((m) => ({ default: m.ShowroomModal })),
);
const ShowroomQrModal = lazy(() =>
  import('./ShowroomQrModal').then((m) => ({ default: m.ShowroomQrModal })),
);

function ChiefStatusIcon({ status, nonPlayable }: { status: MatchStatus; nonPlayable: boolean }) {
  if (nonPlayable) {
    return (
      <span
        title="Partida automática (BYE / não emparceirado) — não entra na contagem"
        aria-label="Partida automática (BYE / não emparceirado)"
        className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 border border-slate-200 dark:border-slate-700"
      >
        <MinusCircle className="w-3.5 h-3.5" />
      </span>
    );
  }

  const label = MATCH_STATUS_LABELS[status];

  if (status === 'APROVADO') {
    return (
      <span
        title={label}
        aria-label={label}
        className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900"
      >
        <CheckCircle2 className="w-3.5 h-3.5" />
      </span>
    );
  }
  if (status === 'AGUARDANDO_CONFERENCIA') {
    return (
      <span
        title={label}
        aria-label={label}
        className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-900"
      >
        <Clock className="w-3.5 h-3.5" />
      </span>
    );
  }
  if (status === 'REJEITADO') {
    return (
      <span
        title={label}
        aria-label={label}
        className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900"
      >
        <AlertTriangle className="w-3.5 h-3.5" />
      </span>
    );
  }
  return (
    <span
      title={label}
      aria-label={label}
      className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700"
    >
      <CircleDashed className="w-3.5 h-3.5" />
    </span>
  );
}

function formatBoardRanges(boardNumbers: number[]): string {
  if (boardNumbers.length === 0) return '—';
  const sorted = Array.from(new Set(boardNumbers)).sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      ranges.push(start === end ? String(start) : `${start}–${end}`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  ranges.push(start === end ? String(start) : `${start}–${end}`);
  return ranges.join(', ');
}


interface ChiefArbiterPanelViewProps {
  activeTournamentId?: string;
  onSelectTournamentId?: (id: string) => void;
  onWaitingCountChange?: (count: number) => void;
}

export function ChiefArbiterPanelView({
  activeTournamentId,
  onSelectTournamentId,
  onWaitingCountChange,
}: ChiefArbiterPanelViewProps = {}) {
  const { user, profile, authReady } = useAuth();
  const canVerify =
    profile?.role === 'ADMINISTRADOR' || profile?.role === 'ARBITRO_PRINCIPAL';

  const { tournaments, tournamentsError } = useTournamentData();
  const [selectedTournamentId, setSelectedTournamentId] = useState(activeTournamentId || '');
  const [selectedRound, setSelectedRound] = useState(1);

  useEffect(() => {
    if (activeTournamentId && activeTournamentId !== selectedTournamentId) {
      setSelectedTournamentId(activeTournamentId);
    }
  }, [activeTournamentId, selectedTournamentId]);

  const handleTournamentChange = (id: string) => {
    setSelectedTournamentId(id);
    onSelectTournamentId?.(id);
  };

  const [roundMeta, setRoundMeta] = useState<RoundRecord | null>(null);
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [statusFilter, setStatusFilter] = useState<'ALL' | MatchStatus | 'DIVERGENT'>('ALL');
  const [arbiterFilter, setArbiterFilter] = useState('ALL');
  const [boardFilter, setBoardFilter] = useState('');
  const [playerSearch, setPlayerSearch] = useState('');
  const [showArbiterLoad, setShowArbiterLoad] = useState(false);

  // View Mode & Selection & Modals
  const [viewMode, setViewMode] = useState<'LIST' | 'GRID'>('LIST');
  const [queueReviewOpen, setQueueReviewOpen] = useState(false);
  const [safeBatchModalOpen, setSafeBatchModalOpen] = useState(false);
  const [showroomOpen, setShowroomOpen] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [statsModalOpen, setStatsModalOpen] = useState(false);
  const [tvBannerModalOpen, setTvBannerModalOpen] = useState(false);
  const [currentTvBanner, setCurrentTvBanner] = useState<TvBannerRecord | null>(null);
  const [crCompareOpen, setCrCompareOpen] = useState(false);
  const [finalizeModalOpen, setFinalizeModalOpen] = useState(false);
  const [finalizeCrStatus, setFinalizeCrStatus] = useState<'idle' | 'loading' | 'done' | 'error'>(
    'idle',
  );
  const [finalizeCrError, setFinalizeCrError] = useState<string | null>(null);
  const [finalizeCrPairings, setFinalizeCrPairings] = useState<ImportedPairing[]>([]);
  const [finalizeCrCheckedAt, setFinalizeCrCheckedAt] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [detailMatchId, setDetailMatchId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<MatchRecord | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const [editTarget, setEditTarget] = useState<MatchRecord | null>(null);
  const [editResult, setEditResult] = useState<string>('1 - 0');
  const [editApproveImmediately, setEditApproveImmediately] = useState(true);
  const [editReason, setEditReason] = useState('');
  const [editIncidentNote, setEditIncidentNote] = useState('');

  // Board collection notifications state
  const [activeAlerts, setActiveAlerts] = useState<BoardAlertRecord[]>([]);
  const [notifyTarget, setNotifyTarget] = useState<MatchRecord | null>(null);
  const [arbitersList, setArbitersList] = useState<ArbiterRecord[]>([]);
  const [arbitersLoaded, setArbitersLoaded] = useState(false);
  const [arbitersLoading, setArbitersLoading] = useState(false);

  const [busyAction, setBusyAction] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const [printMenuOpen, setPrintMenuOpen] = useState(false);
  const printMenuRef = useRef<HTMLDivElement | null>(null);
  const [newArrivalIds, setNewArrivalIds] = useState<string[]>([]);
  const prevMatchesSnapshotRef = useRef<Map<
    string,
    { status: MatchStatus; submittedResult?: string }
  > | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const dismissNewIds = (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    setNewArrivalIds((prev) => prev.filter((id) => !idSet.has(id)));
  };

  useEffect(() => {
    if (!exportMenuOpen && !printMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setExportMenuOpen(false);
      }
      if (printMenuRef.current && !printMenuRef.current.contains(event.target as Node)) {
        setPrintMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setExportMenuOpen(false);
        setPrintMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [exportMenuOpen, printMenuOpen]);

  useEffect(() => {
    if (!finalizeModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyAction) {
        setFinalizeModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [finalizeModalOpen, busyAction]);

  const finalizeChecklist = useMemo(() => {
    const playable = matches
      .filter((m) => !isNonPlayableMatch(m))
      .slice()
      .sort((a, b) => a.boardNumber - b.boardNumber);
    const pendingBoards = playable
      .filter((m) => m.status === 'PENDENTE')
      .map((m) => m.boardNumber);
    const waitingBoards = playable
      .filter((m) => m.status === 'AGUARDANDO_CONFERENCIA')
      .map((m) => m.boardNumber);
    const rejectedBoards = playable
      .filter((m) => m.status === 'REJEITADO')
      .map((m) => m.boardNumber);
    const incidentBoards = playable
      .filter((m) => Boolean(m.incidentNote?.trim()))
      .map((m) => m.boardNumber);
    const approvedCount = playable.filter((m) => m.status === 'APROVADO').length;
    const unresolvedCount =
      pendingBoards.length + waitingBoards.length + rejectedBoards.length;

    return {
      total: playable.length,
      approvedCount,
      pendingBoards,
      waitingBoards,
      rejectedBoards,
      incidentBoards,
      unresolvedCount,
    };
  }, [matches]);

  const detailTarget = useMemo(
    () => matches.find((m) => m.id === detailMatchId) || null,
    [matches, detailMatchId],
  );

  const selectedTournament = useMemo(
    () => tournaments.find((t) => t.id === selectedTournamentId) || null,
    [tournaments, selectedTournamentId],
  );

  const runFinalizeCrCheck = useCallback(
    async (signal?: AbortSignal) => {
      const crUrl = selectedTournament?.chessResultsUrl?.trim();
      if (!crUrl) {
        setFinalizeCrStatus('idle');
        setFinalizeCrPairings([]);
        setFinalizeCrError(null);
        setFinalizeCrCheckedAt(null);
        return;
      }
      setFinalizeCrStatus('loading');
      setFinalizeCrError(null);
      try {
        const res = await fetch('/api/chess-results/pairings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify({
            url: crUrl,
            roundNumber: selectedRound,
            forceRefresh: true,
          }),
        });
        const data = (await res.json()) as Partial<ImportedPairingsResponse> & { error?: string };
        if (!res.ok || !Array.isArray(data.pairings)) {
          throw new Error(
            data.error || 'Não foi possível consultar os resultados desta rodada no Chess-Results.',
          );
        }
        if (signal?.aborted) return;
        setFinalizeCrPairings(data.pairings);
        setFinalizeCrCheckedAt(data.fetchedAt || new Date().toISOString());
        setFinalizeCrStatus('done');
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (signal?.aborted) return;
        setFinalizeCrPairings([]);
        setFinalizeCrError(
          err instanceof Error
            ? err.message
            : 'Falha ao consultar o Chess-Results antes da finalização.',
        );
        setFinalizeCrStatus('error');
      }
    },
    [selectedTournament?.chessResultsUrl, selectedRound],
  );

  useEffect(() => {
    if (!finalizeModalOpen) {
      setFinalizeCrStatus('idle');
      setFinalizeCrPairings([]);
      setFinalizeCrError(null);
      setFinalizeCrCheckedAt(null);
      return;
    }
    if (!selectedTournament?.chessResultsUrl?.trim()) {
      setFinalizeCrStatus('idle');
      return;
    }
    const controller = new AbortController();
    void runFinalizeCrCheck(controller.signal);
    return () => controller.abort();
  }, [finalizeModalOpen, selectedTournament?.chessResultsUrl, runFinalizeCrCheck]);

  const finalizeCrSummary = useMemo(() => {
    const pairingsByBoard = new Map<number, ImportedPairing>();
    for (const p of finalizeCrPairings) {
      pairingsByBoard.set(p.boardNumber, p);
    }

    const playable = matches
      .filter((m) => !isNonPlayableMatch(m))
      .slice()
      .sort((a, b) => a.boardNumber - b.boardNumber);

    const divergentBoards: number[] = [];
    const approvedBlankCrBoards: number[] = [];
    const onlyCrBoards: number[] = [];
    let matchedCount = 0;

    for (const match of playable) {
      const pairing = pairingsByBoard.get(match.boardNumber) || null;
      const appKey = normalizeResultKey((match.submittedResult || '').trim());
      const crKey = normalizeResultKey((pairing?.chessResultsResult || '').trim());

      if (appKey !== null && crKey !== null) {
        if (appKey === crKey) matchedCount += 1;
        else divergentBoards.push(match.boardNumber);
      } else if (appKey !== null && crKey === null) {
        if (match.status === 'APROVADO') {
          approvedBlankCrBoards.push(match.boardNumber);
        }
      } else if (appKey === null && crKey !== null) {
        onlyCrBoards.push(match.boardNumber);
      }
    }

    const hasIssues =
      divergentBoards.length > 0 ||
      approvedBlankCrBoards.length > 0 ||
      onlyCrBoards.length > 0;

    return {
      total: playable.length,
      matchedCount,
      divergentBoards,
      approvedBlankCrBoards,
      onlyCrBoards,
      hasIssues,
    };
  }, [matches, finalizeCrPairings]);

  useEffect(() => {
    if (!authReady || !user || !canVerify) {
      setLoading(false);
      return;
    }
    if (tournaments.length === 0) {
      if (selectedTournamentId) {
        setSelectedTournamentId('');
        onSelectTournamentId?.('');
      }
      return;
    }
    if (!selectedTournamentId || !tournaments.some((t) => t.id === selectedTournamentId)) {
      const active = tournaments.find((t) => t.status === 'EM_ANDAMENTO') || tournaments[0];
      setSelectedTournamentId(active.id);
      onSelectTournamentId?.(active.id);
      setSelectedRound(1);
    }
  }, [authReady, user, canVerify, tournaments, selectedTournamentId, onSelectTournamentId]);

  useEffect(() => {
    if (tournamentsError) {
      setFeedback({ type: 'error', text: tournamentsError });
    }
  }, [tournamentsError]);

  // Real-time listeners for round & matches
  useEffect(() => {
    if (!authReady || !user || !canVerify || !selectedTournamentId) {
      setMatches([]);
      setRoundMeta(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setSelectedIds([]);
    setNewArrivalIds([]);
    prevMatchesSnapshotRef.current = null;

    const roundRef = doc(db, 'tournaments', selectedTournamentId, 'rounds', `r_${selectedRound}`);
    const unsubRound = onSnapshot(
      roundRef,
      (snap) => {
        setRoundMeta(snap.exists() ? ({ ...(snap.data() as Omit<RoundRecord, 'id'>), id: snap.id }) : null);
      },
      () => {
        setRoundMeta(null);
      },
    );

    const path = `tournaments/${selectedTournamentId}/matches`;
    const mQuery = query(
      collection(db, 'tournaments', selectedTournamentId, 'matches'),
      where('roundNumber', '==', selectedRound),
      limit(300),
    );

    const unsubMatches = onSnapshot(
      mQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            ...(d.data() as Omit<MatchRecord, 'id'>),
            id: d.id,
          }))
          .sort((a, b) => a.boardNumber - b.boardNumber);

        const prevMap = prevMatchesSnapshotRef.current;
        const nextMap = new Map<string, { status: MatchStatus; submittedResult?: string }>();
        for (const m of list) {
          nextMap.set(m.id, { status: m.status, submittedResult: m.submittedResult });
        }

        if (prevMap !== null) {
          const arrived: string[] = [];
          const resolvedIds = new Set<string>();

          for (const m of list) {
            const prev = prevMap.get(m.id);
            if (m.status === 'APROVADO' || m.status === 'REJEITADO') {
              resolvedIds.add(m.id);
            }
            if (
              !isNonPlayableMatch(m) &&
              m.status === 'AGUARDANDO_CONFERENCIA' &&
              Boolean(m.submittedResult) &&
              m.submittedBy !== user.uid &&
              (!prev ||
                prev.status !== 'AGUARDANDO_CONFERENCIA' ||
                prev.submittedResult !== m.submittedResult)
            ) {
              arrived.push(m.id);
            }
          }

          if (arrived.length > 0 || resolvedIds.size > 0) {
            setNewArrivalIds((curr) => {
              const filtered = curr.filter((id) => !resolvedIds.has(id));
              const merged = new Set([...filtered, ...arrived]);
              return Array.from(merged);
            });
          }
        }

        prevMatchesSnapshotRef.current = nextMap;
        setMatches(list);
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        try {
          handleFirestoreError(err, OperationType.LIST, path);
        } catch (wrapped) {
          setFeedback({
            type: 'error',
            text: formatReadableError(wrapped, 'Erro ao acompanhar resultados em tempo real.'),
          });
        }
      },
    );

    return () => {
      unsubRound();
      unsubMatches();
    };
  }, [authReady, user, canVerify, selectedTournamentId, selectedRound]);

  // Real-time listener for active board collection alerts
  useEffect(() => {
    if (!authReady || !user || !canVerify || !selectedTournamentId) {
      setActiveAlerts([]);
      return;
    }

    const alertsQuery = query(
      collection(db, 'tournaments', selectedTournamentId, 'board_alerts'),
      where('status', 'in', ['ABERTO', 'ATENDENDO']),
      limit(50),
    );

    const unsubscribe = onSnapshot(
      alertsQuery,
      (snap) => {
        const list = snap.docs.map((d) => ({
          ...(d.data() as Omit<BoardAlertRecord, 'id'>),
          id: d.id,
        }));
        setActiveAlerts(list);
      },
      () => {
        setActiveAlerts([]);
      },
    );

    return unsubscribe;
  }, [authReady, user, canVerify, selectedTournamentId]);

  // Real-time listener for the live TV Mode top announcement banner
  useEffect(() => {
    if (!authReady || !user || !canVerify || !selectedTournamentId) {
      setCurrentTvBanner(null);
      return;
    }

    const bannerRef = doc(db, 'tournaments', selectedTournamentId, 'tv_banner', 'current');
    const unsubscribe = onSnapshot(
      bannerRef,
      (snap) => {
        if (!snap.exists()) {
          setCurrentTvBanner(null);
          return;
        }
        setCurrentTvBanner(snap.data() as TvBannerRecord);
      },
      () => {
        setCurrentTvBanner(null);
      },
    );

    return unsubscribe;
  }, [authReady, user, canVerify, selectedTournamentId]);

  const activeAlertsByMatchId = useMemo(() => {
    const map = new Map<string, BoardAlertRecord>();
    for (const alert of activeAlerts) {
      map.set(alert.matchId, alert);
    }
    return map;
  }, [activeAlerts]);

  const openNotifyModal = (match: MatchRecord) => {
    setNotifyTarget(match);
    if (!arbitersLoaded && !arbitersLoading) {
      setArbitersLoading(true);
      void getDocs(query(collection(db, 'arbiters'), limit(200)))
        .then((snap) => {
          const list = snap.docs.map((d) => ({
            ...(d.data() as Omit<ArbiterRecord, 'id'>),
            id: d.id,
          }));
          setArbitersList(list);
          setArbitersLoaded(true);
        })
        .catch(() => {
          // Modal still allows notifying ALL arbiters even if directory fails to load
        })
        .finally(() => {
          setArbitersLoading(false);
        });
    }
  };

  const roundOptions = useMemo(() => {
    if (!selectedTournament) return [];
    const count = Math.max(selectedTournament.roundsCount || 6, 1);
    return Array.from({ length: count }, (_, i) => i + 1);
  }, [selectedTournament]);

  useEffect(() => {
    if (!selectedTournament) return;
    const maxRounds = Math.max(selectedTournament.roundsCount || 6, 1);
    if (selectedRound > maxRounds) {
      setSelectedRound(1);
    }
  }, [selectedTournament, selectedRound]);

  const arbiterOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of matches) {
      for (const arb of getMatchAssignedArbiters(m)) {
        if (arb.name) {
          map.set(arb.name, arb.name);
        }
      }
    }
    return Array.from(map.values()).sort();
  }, [matches]);

  const arbiterLoadSummary = useMemo(() => {
    interface ArbiterLoadAcc {
      key: string;
      name: string;
      total: number;
      pending: number;
      waiting: number;
      approved: number;
      rejected: number;
      boards: number[];
    }

    const byName = new Map<string, ArbiterLoadAcc>();
    const unassigned: ArbiterLoadAcc = {
      key: 'Sem árbitro',
      name: 'Sem árbitro atribuído',
      total: 0,
      pending: 0,
      waiting: 0,
      approved: 0,
      rejected: 0,
      boards: [],
    };

    const addMatchToAcc = (acc: ArbiterLoadAcc, match: MatchRecord) => {
      acc.total += 1;
      acc.boards.push(match.boardNumber);
      if (match.status === 'PENDENTE') acc.pending += 1;
      else if (match.status === 'AGUARDANDO_CONFERENCIA') acc.waiting += 1;
      else if (match.status === 'APROVADO') acc.approved += 1;
      else if (match.status === 'REJEITADO') acc.rejected += 1;
    };

    for (const m of matches) {
      if (isNonPlayableMatch(m)) continue;
      const assigned = getMatchAssignedArbiters(m);
      if (assigned.length === 0) {
        addMatchToAcc(unassigned, m);
        continue;
      }
      const seenNames = new Set<string>();
      for (const arb of assigned) {
        if (!arb.name || seenNames.has(arb.name)) continue;
        seenNames.add(arb.name);
        let acc = byName.get(arb.name);
        if (!acc) {
          acc = {
            key: arb.name,
            name: arb.name,
            total: 0,
            pending: 0,
            waiting: 0,
            approved: 0,
            rejected: 0,
            boards: [],
          };
          byName.set(arb.name, acc);
        }
        addMatchToAcc(acc, m);
      }
    }

    const arbiters = Array.from(byName.values())
      .map((item) => ({
        ...item,
        rangesLabel: formatBoardRanges(item.boards),
        openOnFloor: item.pending + item.rejected,
        isFinishedOnFloor: item.pending === 0 && item.rejected === 0,
      }))
      .sort((a, b) => {
        if (a.openOnFloor !== b.openOnFloor) return b.openOnFloor - a.openOnFloor;
        if (a.waiting !== b.waiting) return b.waiting - a.waiting;
        if (a.total !== b.total) return b.total - a.total;
        return a.name.localeCompare(b.name, 'pt-BR');
      });

    return {
      unassigned:
        unassigned.total > 0
          ? {
              ...unassigned,
              rangesLabel: formatBoardRanges(unassigned.boards),
            }
          : null,
      arbiters,
    };
  }, [matches]);

  const metrics = useMemo(() => {
    const countable = matches.filter((m) => !isNonPlayableMatch(m));
    const total = countable.length;
    const pending = countable.filter((m) => m.status === 'PENDENTE').length;
    const waiting = countable.filter((m) => m.status === 'AGUARDANDO_CONFERENCIA').length;
    const approved = countable.filter((m) => m.status === 'APROVADO').length;
    const rejected = countable.filter((m) => m.status === 'REJEITADO').length;
    const divergent = countable.filter((m) => hasChessResultsDivergence(m)).length;
    const nonPlayable = matches.length - countable.length;
    const completionPct = total > 0 ? Math.round((approved / total) * 100) : 0;
    return { total, pending, waiting, approved, rejected, divergent, nonPlayable, completionPct };
  }, [matches]);

  useEffect(() => {
    if (loading) return;
    onWaitingCountChange?.(metrics.waiting);
  }, [loading, metrics.waiting, onWaitingCountChange]);

  useEffect(() => {
    if (statusFilter === 'DIVERGENT' && metrics.divergent === 0) {
      setStatusFilter('ALL');
    }
  }, [statusFilter, metrics.divergent]);

  const filteredMatches = useMemo(() => {
    const q = playerSearch.trim().toLowerCase();
    const bFilter = boardFilter.trim();
    return matches.filter((m) => {
      const nonPlayable = isNonPlayableMatch(m);
      if (statusFilter === 'DIVERGENT') {
        if (!hasChessResultsDivergence(m)) return false;
      } else if (statusFilter !== 'ALL') {
        if (nonPlayable) return false;
        if (m.status !== statusFilter) return false;
      }
      if (arbiterFilter !== 'ALL') {
        const assignedNames = getMatchAssignedArbiters(m).map((a) => a.name);
        if (arbiterFilter === 'Sem árbitro') {
          if (assignedNames.length > 0) return false;
        } else if (!assignedNames.includes(arbiterFilter)) {
          return false;
        }
      }
      if (bFilter && String(m.boardNumber) !== bFilter) return false;
      if (!q) return true;
      return (
        (m.whitePlayerName || '').toLowerCase().includes(q) ||
        (m.blackPlayerName || '').toLowerCase().includes(q) ||
        String(m.boardNumber).includes(q)
      );
    });
  }, [matches, statusFilter, arbiterFilter, boardFilter, playerSearch]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const waitingQueue = useMemo(
    () =>
      matches
        .filter(
          (m) =>
            !isNonPlayableMatch(m) &&
            m.status === 'AGUARDANDO_CONFERENCIA' &&
            Boolean(m.submittedResult),
        )
        .sort((a, b) => a.boardNumber - b.boardNumber),
    [matches],
  );

  const safeWaitingQueue = useMemo(
    () => waitingQueue.filter((m) => !hasChessResultsDivergence(m)),
    [waitingQueue],
  );

  const divergentWaitingQueue = useMemo(
    () => waitingQueue.filter((m) => hasChessResultsDivergence(m)),
    [waitingQueue],
  );

  const approvableFilteredIds = useMemo(
    () =>
      filteredMatches
        .filter(
          (m) =>
            !isNonPlayableMatch(m) &&
            m.status === 'AGUARDANDO_CONFERENCIA' &&
            Boolean(m.submittedResult),
        )
        .map((m) => m.id),
    [filteredMatches],
  );

  const toggleSelectAllApprovable = () => {
    if (
      approvableFilteredIds.length > 0 &&
      approvableFilteredIds.every((id) => selectedIds.includes(id))
    ) {
      setSelectedIds([]);
    } else {
      setSelectedIds(approvableFilteredIds);
    }
  };

  const handleApproveSingle = async (match: MatchRecord): Promise<boolean> => {
    if (!user || !profile || !selectedTournamentId || !match.submittedResult) return false;
    setBusyAction(true);
    setFeedback(null);
    try {
      const batch = writeBatch(db);
      const matchRef = doc(db, 'tournaments', selectedTournamentId, 'matches', match.id);
      const historyRef = doc(
        collection(db, 'tournaments', selectedTournamentId, 'result_history'),
      );

      batch.update(matchRef, {
        status: 'APROVADO',
        approvedBy: user.uid,
        approvedByName: profile.displayName.slice(0, 120),
        approvedAt: serverTimestamp(),
        rejectionReason: '',
        updatedAt: serverTimestamp(),
      });

      batch.set(historyRef, {
        tournamentId: selectedTournamentId,
        roundNumber: match.roundNumber,
        boardNumber: match.boardNumber,
        matchId: match.id,
        previousResult: match.submittedResult,
        newResult: match.submittedResult,
        previousStatus: match.status,
        newStatus: 'APROVADO',
        changedBy: user.uid,
        changedByName: profile.displayName.slice(0, 120),
        changedByRole: profile.role,
        reason: 'Resultado conferido e aprovado',
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      dismissNewIds([match.id]);
      return true;
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, 'Erro ao aprovar resultado.'),
      });
      return false;
    } finally {
      setBusyAction(false);
    }
  };

  const approveMatchesBatch = async (
    rawTargets: MatchRecord[],
    reason: string,
  ): Promise<number> => {
    if (!user || !profile || !selectedTournamentId || rawTargets.length === 0) return 0;
    const targets = rawTargets.filter(
      (m) => !isNonPlayableMatch(m) && Boolean(m.submittedResult) && m.status !== 'APROVADO',
    );
    if (targets.length === 0) return 0;

    setBusyAction(true);
    setFeedback(null);
    try {
      const CHUNK_SIZE = 200; // 2 writes per match => 400 ops max (< 500 Firestore batch limit)
      for (let i = 0; i < targets.length; i += CHUNK_SIZE) {
        const chunk = targets.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const match of chunk) {
          const matchRef = doc(db, 'tournaments', selectedTournamentId, 'matches', match.id);
          const historyRef = doc(
            collection(db, 'tournaments', selectedTournamentId, 'result_history'),
          );
          batch.update(matchRef, {
            status: 'APROVADO',
            approvedBy: user.uid,
            approvedByName: profile.displayName.slice(0, 120),
            approvedAt: serverTimestamp(),
            rejectionReason: '',
            updatedAt: serverTimestamp(),
          });
          batch.set(historyRef, {
            tournamentId: selectedTournamentId,
            roundNumber: match.roundNumber,
            boardNumber: match.boardNumber,
            matchId: match.id,
            previousResult: match.submittedResult || '—',
            newResult: match.submittedResult || '—',
            previousStatus: match.status,
            newStatus: 'APROVADO',
            changedBy: user.uid,
            changedByName: profile.displayName.slice(0, 120),
            changedByRole: profile.role,
            reason,
            createdAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
      const approvedIds = targets.map((t) => t.id);
      const approvedIdSet = new Set(approvedIds);
      dismissNewIds(approvedIds);
      setSelectedIds((prev) => prev.filter((id) => !approvedIdSet.has(id)));
      setFeedback({
        type: 'success',
        text:
          targets.length === 1
            ? '1 resultado aprovado em lote.'
            : `${targets.length} resultados aprovados em lote.`,
      });
      return targets.length;
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, 'Erro ao aprovar resultados em lote.'),
      });
      return 0;
    } finally {
      setBusyAction(false);
    }
  };

  const handleApproveBatch = async () => {
    if (selectedIds.length === 0) return;
    const targets = matches.filter((m) => selectedIds.includes(m.id));
    await approveMatchesBatch(targets, 'Aprovação em lote pelo painel de conferência');
  };

  const rejectMatchWithReason = async (
    target: MatchRecord,
    rawReason: string,
  ): Promise<boolean> => {
    if (!user || !profile || !selectedTournamentId) return false;
    const reason = rawReason.trim().slice(0, 300) || 'Solicitada conferência na mesa';

    setBusyAction(true);
    setFeedback(null);
    try {
      const batch = writeBatch(db);
      const matchRef = doc(db, 'tournaments', selectedTournamentId, 'matches', target.id);
      const historyRef = doc(
        collection(db, 'tournaments', selectedTournamentId, 'result_history'),
      );

      batch.update(matchRef, {
        status: 'REJEITADO',
        rejectionReason: reason,
        updatedAt: serverTimestamp(),
      });

      batch.set(historyRef, {
        tournamentId: selectedTournamentId,
        roundNumber: target.roundNumber,
        boardNumber: target.boardNumber,
        matchId: target.id,
        previousResult: target.submittedResult || '—',
        newResult: target.submittedResult || '—',
        previousStatus: target.status,
        newStatus: 'REJEITADO',
        changedBy: user.uid,
        changedByName: profile.displayName.slice(0, 120),
        changedByRole: profile.role,
        reason,
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      dismissNewIds([target.id]);
      return true;
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, 'Erro ao rejeitar resultado.'),
      });
      return false;
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    const ok = await rejectMatchWithReason(rejectTarget, rejectReason);
    if (ok) {
      setRejectTarget(null);
      setRejectReason('');
    }
  };

  const openEditModal = (match: MatchRecord) => {
    dismissNewIds([match.id]);
    setEditTarget(match);
    setEditResult(match.submittedResult || '1 - 0');
    setEditApproveImmediately(true);
    setEditReason('');
    setEditIncidentNote(match.incidentNote || '');
  };

  const handleSaveChiefEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile || !selectedTournamentId || !editTarget) return;

    const wasApproved = editTarget.status === 'APROVADO';
    const trimmedReason = editReason.trim().slice(0, 300);
    const trimmedIncident = editIncidentNote.trim().slice(0, 300);
    if (wasApproved && !trimmedReason) {
      setFeedback({
        type: 'error',
        text: 'Informe o motivo da alteração para corrigir um resultado já aprovado.',
      });
      return;
    }

    const nextStatus: MatchStatus = editApproveImmediately
      ? 'APROVADO'
      : 'AGUARDANDO_CONFERENCIA';

    setBusyAction(true);
    setFeedback(null);
    try {
      const batch = writeBatch(db);
      const matchRef = doc(db, 'tournaments', selectedTournamentId, 'matches', editTarget.id);
      const historyRef = doc(
        collection(db, 'tournaments', selectedTournamentId, 'result_history'),
      );

      batch.update(matchRef, {
        submittedResult: editResult,
        submittedBy: user.uid,
        submittedByName: profile.displayName.slice(0, 120),
        submittedAt: serverTimestamp(),
        status: nextStatus,
        ...(nextStatus === 'APROVADO'
          ? {
              approvedBy: user.uid,
              approvedByName: profile.displayName.slice(0, 120),
              approvedAt: serverTimestamp(),
            }
          : {}),
        rejectionReason: '',
        incidentNote: trimmedIncident,
        updatedAt: serverTimestamp(),
      });

      batch.set(historyRef, {
        tournamentId: selectedTournamentId,
        roundNumber: editTarget.roundNumber,
        boardNumber: editTarget.boardNumber,
        matchId: editTarget.id,
        previousResult: editTarget.submittedResult || '—',
        newResult: editResult,
        previousStatus: editTarget.status,
        newStatus: nextStatus,
        changedBy: user.uid,
        changedByName: profile.displayName.slice(0, 120),
        changedByRole: profile.role,
        reason:
          trimmedReason ||
          (editTarget.submittedResult
            ? 'Correção direta realizada pelo árbitro principal'
            : 'Resultado lançado diretamente pelo árbitro principal'),
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      if (activeAlertsByMatchId.has(editTarget.id)) {
        void resolveBoardAlert(
          selectedTournamentId,
          editTarget.id,
          user.uid,
          profile.displayName || user.email || 'Árbitro Principal',
        ).catch(() => {});
      }
      setEditTarget(null);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, 'Erro ao lançar/corrigir resultado.'),
      });
    } finally {
      setBusyAction(false);
    }
  };

  const handleFinalizeRound = async () => {
    if (!user || !selectedTournamentId) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const roundRef = doc(db, 'tournaments', selectedTournamentId, 'rounds', `r_${selectedRound}`);
      await setDoc(
        roundRef,
        {
          tournamentId: selectedTournamentId,
          roundNumber: selectedRound,
          label: `Rodada ${selectedRound}`,
          status: 'FINALIZADA',
          boardsCount: matches.length,
          finalizedBy: user.uid,
          finalizedAt: serverTimestamp(),
          createdAt: roundMeta?.createdAt || serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      setFinalizeModalOpen(false);
      setFeedback({
        type: 'success',
        text: `Rodada ${selectedRound} marcada como FINALIZADA.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, 'Erro ao finalizar a rodada.'),
      });
    } finally {
      setBusyAction(false);
    }
  };

  const getApprovedMatchesForExport = () =>
    matches
      .filter((m) => !isNonPlayableMatch(m) && m.status === 'APROVADO')
      .sort((a, b) => a.boardNumber - b.boardNumber);

  const getExportFilePrefix = () => {
    const safeSlug = (selectedTournament?.name || 'torneio')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40);
    return `${safeSlug || 'torneio'}_rodada_${selectedRound}_aprovados`;
  };

  const formatExportTimestamp = (ts: unknown): string => {
    if (!ts) return '';
    const maybe = ts as { toDate?: () => Date };
    if (typeof maybe.toDate === 'function') {
      return maybe.toDate().toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
    return '';
  };

  const handleExportApprovedExcel = async () => {
    setExportMenuOpen(false);
    const approvedMatches = getApprovedMatchesForExport();

    if (approvedMatches.length === 0) {
      setFeedback({
        type: 'error',
        text: `Nenhuma mesa aprovada na Rodada ${selectedRound} para exportar.`,
      });
      return;
    }

    const XLSX = await import('xlsx');
    const rows = approvedMatches.map((m) => ({
      Mesa: m.boardNumber,
      'Título Brancas': m.whiteTitle || '',
      Brancas: m.whitePlayerName,
      'FIDE Brancas': m.whiteFideId || '',
      Resultado: m.submittedResult || m.chessResultsResult || '',
      'Título Negras': m.blackTitle || '',
      Negras: m.blackPlayerName,
      'FIDE Negras': m.blackFideId || '',
      Ocorrências: m.incidentNote || '',
      'Enviado por': m.submittedByName || formatMatchArbitersLabel(m) || '',
      'Aprovado por': m.approvedByName || '',
      'Aprovado em': formatExportTimestamp(m.approvedAt),
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [
      { wch: 7 },
      { wch: 14 },
      { wch: 28 },
      { wch: 14 },
      { wch: 14 },
      { wch: 14 },
      { wch: 28 },
      { wch: 14 },
      { wch: 30 },
      { wch: 22 },
      { wch: 22 },
      { wch: 18 },
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `Rodada ${selectedRound}`);
    XLSX.writeFile(wb, `${getExportFilePrefix()}.xlsx`);

    setFeedback({
      type: 'success',
      text: `${approvedMatches.length} resultado(s) aprovado(s) da Rodada ${selectedRound} exportado(s) em Excel.`,
    });
  };

  const handleExportApprovedPdf = async () => {
    setExportMenuOpen(false);
    const approvedMatches = getApprovedMatchesForExport();

    if (approvedMatches.length === 0) {
      setFeedback({
        type: 'error',
        text: `Nenhuma mesa aprovada na Rodada ${selectedRound} para exportar.`,
      });
      return;
    }

    const [{ jsPDF }, { default: autoTable }] = await Promise.all([
      import('jspdf'),
      import('jspdf-autotable'),
    ]);

    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    });

    const tournamentTitle = selectedTournament?.name || 'Torneio de Xadrez';
    const generatedAt = new Date().toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    pdf.setFillColor(15, 30, 54);
    pdf.rect(0, 0, 210, 26, 'F');

    pdf.setTextColor(255, 255, 255);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(13);
    pdf.text(tournamentTitle, 14, 11, { maxWidth: 182 });

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9.5);
    pdf.text(
      `Resultados Oficiais Aprovados  ·  Rodada ${selectedRound}  ·  ${approvedMatches.length} mesa(s)`,
      14,
      19,
    );

    const hasIncidents = approvedMatches.some((m) => Boolean(m.incidentNote?.trim()));

    const bodyRows = approvedMatches.map((m) => {
      const whiteLabel = [m.whiteTitle, m.whitePlayerName].filter(Boolean).join(' ');
      const blackLabel = [m.blackTitle, m.blackPlayerName].filter(Boolean).join(' ');
      const rawScore = m.submittedResult || m.chessResultsResult || '';
      const pdfScore = rawScore.replace(/½/g, '1/2');
      const arbiterLabel =
        m.approvedByName || m.submittedByName || formatMatchArbitersLabel(m) || '—';

      return hasIncidents
        ? [
            String(m.boardNumber).padStart(2, '0'),
            whiteLabel,
            pdfScore,
            blackLabel,
            m.incidentNote?.trim() || '—',
            arbiterLabel,
          ]
        : [
            String(m.boardNumber).padStart(2, '0'),
            whiteLabel,
            pdfScore,
            blackLabel,
            arbiterLabel,
          ];
    });

    autoTable(pdf, {
      startY: 32,
      head: [
        hasIncidents
          ? ['Mesa', 'Brancas', 'Placar', 'Negras', 'Ocorrências', 'Conferência']
          : ['Mesa', 'Brancas', 'Placar', 'Negras', 'Conferência'],
      ],
      body: bodyRows,
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 8.5,
        cellPadding: { top: 2.5, right: 2.5, bottom: 2.5, left: 2.5 },
        textColor: [15, 23, 42],
        lineColor: [226, 232, 240],
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: [15, 30, 54],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8.5,
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      columnStyles: hasIncidents
        ? {
            0: { halign: 'center', cellWidth: 13, fontStyle: 'bold' },
            1: { cellWidth: 44 },
            2: { halign: 'center', cellWidth: 20, fontStyle: 'bold' },
            3: { cellWidth: 44 },
            4: { cellWidth: 38 },
            5: { cellWidth: 25 },
          }
        : {
            0: { halign: 'center', cellWidth: 14, fontStyle: 'bold' },
            1: { cellWidth: 58 },
            2: { halign: 'center', cellWidth: 24, fontStyle: 'bold' },
            3: { cellWidth: 58 },
            4: { cellWidth: 30 },
          },
      margin: { left: 13, right: 13, bottom: 18 },
      didDrawPage: () => {
        const pageCount = pdf.getNumberOfPages();
        const pageCurrent = pdf.getCurrentPageInfo().pageNumber;
        pdf.setFontSize(8);
        pdf.setTextColor(100, 116, 139);
        pdf.text(`Emitido em ${generatedAt}`, 13, 289);
        pdf.text(`Página ${pageCurrent} de ${pageCount}`, 197, 289, { align: 'right' });
      },
    });

    pdf.save(`${getExportFilePrefix()}.pdf`);
    setFeedback({
      type: 'success',
      text: `${approvedMatches.length} resultado(s) aprovado(s) da Rodada ${selectedRound} exportado(s) em PDF.`,
    });
  };

  const handlePrintPairingsPdf = async () => {
    setPrintMenuOpen(false);
    if (matches.length === 0) return;
    const { count } = await exportPairingsWallSheetPdf({
      tournament: selectedTournament,
      roundNumber: selectedRound,
      matches,
    });
    setFeedback({
      type: 'success',
      text: `Folha de emparceiramento da Rodada ${selectedRound} gerada em PDF (${count} mesa(s)).`,
    });
  };

  const handlePrintSlipsPdf = async () => {
    setPrintMenuOpen(false);
    if (matches.length === 0) return;
    const { count } = await exportMatchSlipsPdf({
      tournament: selectedTournament,
      roundNumber: selectedRound,
      matches,
    });
    if (count === 0) {
      setFeedback({
        type: 'error',
        text: 'Nenhuma partida jogável encontrada para gerar súmulas nesta rodada.',
      });
      return;
    }
    setFeedback({
      type: 'success',
      text: `Súmulas para assinatura geradas em PDF (${count} mesa(s), 4 por folha A4).`,
    });
  };

  if (!canVerify) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 max-w-2xl">
        <h2 className="font-display text-lg font-semibold">Acesso restrito</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">
          O painel de conferência e aprovação em tempo real é exclusivo para o Árbitro Principal e Administradores.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Tournament/Round Selection */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100">
            Painel do Árbitro Principal
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Acompanhe resultados em tempo real, aprove envios dos árbitros auxiliares ou lance e corrija placares diretamente.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 sm:gap-2.5 w-full lg:w-auto">
          {selectedIds.length > 0 && (
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void handleApproveBatch()}
              className="w-full sm:w-auto min-h-[38px] sm:min-h-[42px] inline-flex items-center justify-center gap-2 px-3.5 sm:px-4 py-1.5 sm:py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <CheckSquare className="w-4 h-4 shrink-0" />
              Aprovar selecionados ({selectedIds.length})
            </button>
          )}

          {matches.length > 0 && (
            <div
              className={`grid ${
                selectedTournament?.chessResultsUrl
                  ? roundMeta?.status !== 'FINALIZADA'
                    ? 'grid-cols-4'
                    : 'grid-cols-3'
                  : roundMeta?.status !== 'FINALIZADA'
                    ? 'grid-cols-3'
                    : 'grid-cols-2'
              } sm:flex sm:flex-wrap items-center gap-1.5 w-full sm:w-auto`}
            >
              {selectedTournament?.chessResultsUrl && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => {
                    setPrintMenuOpen(false);
                    setExportMenuOpen(false);
                    setCrCompareOpen(true);
                  }}
                  aria-label={`Conferir Rodada ${selectedRound} com o Chess-Results`}
                  title={`Conferir resultados da Rodada ${selectedRound} com o Chess-Results`}
                  className="min-h-[40px] sm:min-h-[36px] inline-flex items-center justify-center gap-1.5 px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg disabled:opacity-50 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <GitCompareArrows className="w-3.5 h-3.5 shrink-0 text-[#0F1E36] dark:text-sky-400" />
                  <span className="sm:hidden">CR</span>
                  <span className="hidden sm:inline">Conferir CR</span>
                </button>
              )}

              <div ref={printMenuRef} className="relative">
                <button
                  type="button"
                  disabled={busyAction}
                  aria-haspopup="menu"
                  aria-expanded={printMenuOpen}
                  aria-label="Imprimir PDF"
                  onClick={() => {
                    setExportMenuOpen(false);
                    setPrintMenuOpen((prev) => !prev);
                  }}
                  className="w-full sm:w-auto min-h-[40px] sm:min-h-[36px] inline-flex items-center justify-center gap-1 px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg disabled:opacity-50 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5 shrink-0" />
                  <span>PDF</span>
                  <ChevronDown
                    className={`w-3 h-3 shrink-0 opacity-60 transition-transform ${
                      printMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {printMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Impressão da rodada em PDF"
                    className="absolute left-0 sm:left-auto sm:right-0 mt-1.5 w-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg p-1.5 z-30"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handlePrintPairingsPdf()}
                      className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer text-left"
                    >
                      <FileText className="w-4 h-4 text-[#0F1E36] dark:text-slate-300 shrink-0" />
                      <span>Folha de Emparceiramento (Mural)</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handlePrintSlipsPdf()}
                      className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer text-left"
                    >
                      <Printer className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>Súmulas para Assinatura (4/folha)</span>
                    </button>
                  </div>
                )}
              </div>

              <div ref={exportMenuRef} className="relative">
                <button
                  type="button"
                  disabled={busyAction || metrics.approved === 0}
                  aria-haspopup="menu"
                  aria-expanded={exportMenuOpen}
                  aria-label={`Exportar aprovados (${metrics.approved})`}
                  onClick={() => {
                    setPrintMenuOpen(false);
                    setExportMenuOpen((prev) => !prev);
                  }}
                  title={
                    metrics.approved === 0
                      ? 'Aprove pelo menos uma mesa para exportar'
                      : `Exportar ${metrics.approved} resultado(s) aprovado(s) da Rodada ${selectedRound}`
                  }
                  className="w-full sm:w-auto min-h-[40px] sm:min-h-[36px] inline-flex items-center justify-center gap-1 px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg disabled:opacity-50 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden tabular-nums">{metrics.approved}</span>
                  <span className="hidden sm:inline tabular-nums">
                    Exportar ({metrics.approved})
                  </span>
                  <ChevronDown
                    className={`w-3 h-3 shrink-0 opacity-60 transition-transform ${
                      exportMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {exportMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Formato de exportação"
                    className="absolute right-0 mt-1.5 w-52 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg p-1.5 z-30"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handleExportApprovedExcel()}
                      className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer text-left"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>Exportar em Excel (.xlsx)</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handleExportApprovedPdf()}
                      className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer text-left"
                    >
                      <FileText className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                      <span>Exportar em PDF (.pdf)</span>
                    </button>
                  </div>
                )}
              </div>

              {selectedTournament && roundMeta?.status !== 'FINALIZADA' && (
                <button
                  type="button"
                  disabled={busyAction}
                  aria-label={`Finalizar Rodada ${selectedRound}`}
                  onClick={() => setFinalizeModalOpen(true)}
                  className="min-h-[40px] sm:min-h-[36px] inline-flex items-center justify-center gap-1.5 px-2 sm:px-3.5 py-1.5 text-[11px] sm:text-xs font-semibold text-white bg-[#0F1E36] hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <Flag className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden">Fim R{selectedRound}</span>
                  <span className="hidden sm:inline">Finalizar R{selectedRound}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Selector & Round Completion Progress */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
          <div className="md:col-span-5">
            <select
              disabled={tournaments.length === 0}
              value={selectedTournamentId}
              onChange={(e) => handleTournamentChange(e.target.value)}
              className="w-full min-h-[42px] px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg disabled:opacity-60"
            >
              {tournaments.length === 0 && <option value="">Nenhum torneio cadastrado</option>}
              {tournaments.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              disabled={!selectedTournament}
              value={selectedTournament ? selectedRound : ''}
              onChange={(e) => setSelectedRound(Number(e.target.value))}
              className="w-full min-h-[42px] px-3 py-2 text-sm font-mono font-semibold bg-black text-white border border-black dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-200 disabled:opacity-50"
            >
              {roundOptions.length === 0 && (
                <option value="" className="bg-black text-white">
                  —
                </option>
              )}
              {roundOptions.map((r) => (
                <option key={r} value={r} className="bg-black text-white">
                  Rodada {r}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-4 flex items-center justify-between md:justify-end gap-2.5 text-xs text-slate-500 dark:text-slate-400">
            <span className="truncate">
              Situação:{' '}
              <strong className="text-slate-900 dark:text-slate-100">
                {roundMeta ? ROUND_STATUS_LABELS[roundMeta.status] : 'Não sincronizada'}
              </strong>
            </span>
            {selectedTournament && (
              <div className="inline-flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setTvBannerModalOpen(true)}
                  aria-label="Publicar ou editar recado ao vivo na TV"
                  title={
                    currentTvBanner?.active
                      ? `Recado ativo na TV: ${currentTvBanner.message}`
                      : 'Publicar recado ao vivo no topo do Modo TV'
                  }
                  className={`relative min-h-[40px] min-w-[40px] sm:min-h-[34px] sm:min-w-[34px] inline-flex items-center justify-center border rounded-lg transition-colors cursor-pointer shrink-0 ${
                    currentTvBanner?.active
                      ? currentTvBanner.tone === 'WARNING'
                        ? 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 dark:hover:bg-amber-950/70 text-amber-800 dark:text-amber-200 border-amber-300 dark:border-amber-700'
                        : 'bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/50 dark:hover:bg-sky-950/70 text-sky-800 dark:text-sky-200 border-sky-300 dark:border-sky-700'
                      : 'text-slate-700 dark:text-slate-200 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <Megaphone className="w-4 h-4 shrink-0" />
                  {currentTvBanner?.active && (
                    <span
                      className={`absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full ring-2 ring-white dark:ring-slate-900 animate-pulse ${
                        currentTvBanner.tone === 'WARNING' ? 'bg-amber-500' : 'bg-sky-500'
                      }`}
                    />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setStatsModalOpen(true)}
                  aria-label="Abrir estatísticas da rodada"
                  title="Estatísticas rápidas da rodada"
                  className="min-h-[40px] min-w-[40px] sm:min-h-[34px] sm:min-w-[34px] inline-flex items-center justify-center text-slate-700 dark:text-slate-200 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg transition-colors cursor-pointer shrink-0"
                >
                  <BarChart3 className="w-4 h-4 shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={() => setQrModalOpen(true)}
                  aria-label="QR Code e link público do Showroom"
                  title="QR Code e link público do Showroom"
                  className="min-h-[40px] sm:min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg transition-colors cursor-pointer shrink-0"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>QR</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Completion Progress Bar */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-600 dark:text-slate-400">
              Conclusão da rodada (aprovados)
            </span>
            <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {metrics.approved}/{metrics.total} ({metrics.completionPct}%)
            </span>
          </div>
          <div className="h-2 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-600 dark:bg-emerald-500 transition-all duration-300"
              style={{ width: `${metrics.completionPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-x divide-slate-200 dark:divide-slate-800">
        <div className="px-1 py-2 sm:p-4 text-center sm:text-left min-w-0">
          <p className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 leading-tight truncate">
            <span className="sm:hidden">Válidas</span>
            <span className="hidden sm:inline">
              Mesas válidas
              {metrics.nonPlayable > 0 ? ` (+${metrics.nonPlayable} BYE)` : ''}
            </span>
          </p>
          <p className="font-mono text-base sm:text-xl font-semibold tabular-nums mt-0.5 sm:mt-1 leading-tight">
            {metrics.total}
          </p>
          {metrics.nonPlayable > 0 && (
            <p className="sm:hidden text-[9px] text-slate-400 leading-none mt-0.5 truncate">
              +{metrics.nonPlayable} BYE
            </p>
          )}
        </div>
        <div className="px-1 py-2 sm:p-4 text-center sm:text-left min-w-0">
          <p className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 leading-tight truncate">
            <span className="sm:hidden">Pend.</span>
            <span className="hidden sm:inline">Pendentes</span>
          </p>
          <p className="font-mono text-base sm:text-xl font-semibold tabular-nums mt-0.5 sm:mt-1 leading-tight text-slate-600 dark:text-slate-300">
            {metrics.pending}
          </p>
        </div>
        <div className="px-1 py-2 sm:p-4 text-center sm:text-left min-w-0">
          <p className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 leading-tight truncate">
            <span className="sm:hidden">Aguard.</span>
            <span className="hidden sm:inline">Aguardando</span>
          </p>
          <p className="font-mono text-base sm:text-xl font-semibold tabular-nums mt-0.5 sm:mt-1 leading-tight text-amber-600 dark:text-amber-400">
            {metrics.waiting}
          </p>
        </div>
        <div className="px-1 py-2 sm:p-4 text-center sm:text-left min-w-0">
          <p className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 leading-tight truncate">
            <span className="sm:hidden">Aprov.</span>
            <span className="hidden sm:inline">Aprovados</span>
          </p>
          <p className="font-mono text-base sm:text-xl font-semibold tabular-nums mt-0.5 sm:mt-1 leading-tight text-emerald-600 dark:text-emerald-400">
            {metrics.approved}
          </p>
        </div>
        <div className="px-1 py-2 sm:p-4 text-center sm:text-left min-w-0">
          <p className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 leading-tight truncate">
            <span className="sm:hidden">Rejeit.</span>
            <span className="hidden sm:inline">Rejeitados</span>
          </p>
          <p className="font-mono text-base sm:text-xl font-semibold tabular-nums mt-0.5 sm:mt-1 leading-tight text-red-600 dark:text-red-400">
            {metrics.rejected}
          </p>
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-start justify-between gap-3 p-3.5 rounded-lg border text-sm ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Fechar aviso"
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter & View Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 sm:p-4 space-y-3">
        {/* Row 1: Status Tabs + View Mode Switcher */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Filtrar mesas por status"
            className="grid grid-cols-2 sm:inline-flex sm:flex-wrap items-center gap-1.5 sm:gap-1 sm:p-1 sm:bg-slate-100 sm:dark:bg-slate-800/90 sm:rounded-lg"
          >
            {(
              [
                {
                  id: 'ALL',
                  label: 'Todos',
                  count: metrics.total,
                  countClass: 'text-slate-500 dark:text-slate-400',
                  activeRing: 'border-slate-900 dark:border-slate-200',
                },
                {
                  id: 'AGUARDANDO_CONFERENCIA',
                  label: 'Aguardando',
                  count: metrics.waiting,
                  countClass: 'text-amber-600 dark:text-amber-400',
                  activeRing: 'border-amber-500',
                },
                {
                  id: 'PENDENTE',
                  label: 'Pendentes',
                  count: metrics.pending,
                  countClass: 'text-slate-500 dark:text-slate-400',
                  activeRing: 'border-slate-500',
                },
                {
                  id: 'APROVADO',
                  label: 'Aprovados',
                  count: metrics.approved,
                  countClass: 'text-emerald-600 dark:text-emerald-400',
                  activeRing: 'border-emerald-500',
                },
                {
                  id: 'REJEITADO',
                  label: 'Rejeitados',
                  count: metrics.rejected,
                  countClass: 'text-red-600 dark:text-red-400',
                  activeRing: 'border-red-500',
                },
                ...(metrics.divergent > 0 || statusFilter === 'DIVERGENT'
                  ? [
                      {
                        id: 'DIVERGENT' as const,
                        label: 'Divergências',
                        count: metrics.divergent,
                        countClass: 'text-rose-600 dark:text-rose-400',
                        activeRing: 'border-rose-500',
                      },
                    ]
                  : []),
              ] as ReadonlyArray<{
                id: 'ALL' | MatchStatus | 'DIVERGENT';
                label: string;
                count: number;
                countClass: string;
                activeRing: string;
              }>
            ).map((tab) => {
              const isActive = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setStatusFilter(tab.id)}
                  className={`${
                    tab.id === 'ALL' ? 'col-span-2 sm:col-span-1' : ''
                  } min-h-[38px] sm:min-h-[34px] inline-flex items-center justify-between sm:justify-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg sm:rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-all border sm:border-0 ${
                    isActive
                      ? `bg-slate-50 sm:bg-white dark:bg-slate-800 sm:dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold sm:shadow-sm ${tab.activeRing}`
                      : 'bg-white sm:bg-transparent dark:bg-slate-900 sm:dark:bg-transparent border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {tab.id === 'AGUARDANDO_CONFERENCIA' && newArrivalIds.length > 0 && (
                      <span
                        aria-hidden="true"
                        className="w-2 h-2 rounded-full bg-amber-500 animate-pulse shrink-0"
                      />
                    )}
                    <span>{tab.label}</span>
                  </span>
                  <span
                    className={`font-mono text-[11px] font-semibold tabular-nums ${
                      isActive ? tab.countClass : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
            {waitingQueue.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setQueueReviewOpen(true)}
                  title="Abrir conferência em fila (um resultado por vez)"
                  className="flex-1 sm:flex-initial min-h-[38px] sm:min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[#0F1E36] hover:bg-[#192F52] text-white dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <ListChecks className="w-3.5 h-3.5 shrink-0" />
                  <span>Revisar fila</span>
                  <span className="font-mono text-[11px] tabular-nums opacity-85">
                    ({waitingQueue.length})
                  </span>
                </button>

                {safeWaitingQueue.length > 0 && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => setSafeBatchModalOpen(true)}
                    title={
                      divergentWaitingQueue.length > 0
                        ? `Aprovar em lote ${safeWaitingQueue.length} mesa(s) sem divergência (${divergentWaitingQueue.length} divergente(s) ficarão para revisão manual)`
                        : `Aprovar em lote ${safeWaitingQueue.length} mesa(s) aguardando aprovação`
                    }
                    className="flex-1 sm:flex-initial min-h-[38px] sm:min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer transition-colors"
                  >
                    <CheckCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>Aprovar conferidas</span>
                    <span className="font-mono text-[11px] tabular-nums opacity-90">
                      ({safeWaitingQueue.length})
                    </span>
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/90 rounded-lg shrink-0">
              <button
                type="button"
                onClick={() => setViewMode('LIST')}
                className={`min-h-[36px] sm:min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  viewMode === 'LIST'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                Lista
              </button>
              <button
                type="button"
                onClick={() => setViewMode('GRID')}
                className={`min-h-[36px] sm:min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  viewMode === 'GRID'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-semibold shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Mapa de Mesas
              </button>
            </div>
          </div>
        </div>

        {/* Row 2: Search, Board, Arbiter & Clear */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={playerSearch}
              onChange={(e) => setPlayerSearch(e.target.value)}
              placeholder="Pesquisar jogador..."
              className="w-full min-h-[38px] pl-8 pr-8 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 dark:focus:ring-slate-100/15"
            />
            {playerSearch && (
              <button
                type="button"
                onClick={() => setPlayerSearch('')}
                aria-label="Limpar busca"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 sm:gap-2.5 min-w-0 w-full sm:w-auto">
            <input
              type="number"
              min={1}
              value={boardFilter}
              onChange={(e) => setBoardFilter(e.target.value)}
              placeholder="Mesa nº"
              className="w-20 sm:w-28 shrink-0 min-h-[38px] px-2.5 sm:px-3 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 dark:focus:ring-slate-100/15"
            />

            <select
              value={arbiterFilter}
              onChange={(e) => setArbiterFilter(e.target.value)}
              className="flex-1 min-w-[130px] sm:flex-none sm:w-48 min-h-[38px] px-2.5 sm:px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 dark:focus:ring-slate-100/15 truncate"
            >
              <option value="ALL">Todos os árbitros</option>
              <option value="Sem árbitro">Sem árbitro atribuído</option>
              {arbiterOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>

            {metrics.total > 0 && (
              <button
                type="button"
                aria-expanded={showArbiterLoad}
                onClick={() => setShowArbiterLoad((prev) => !prev)}
                title="Ver resumo de mesas por árbitro em tempo real"
                className={`min-h-[38px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  showArbiterLoad
                    ? 'bg-[#0F1E36] text-white border-[#0F1E36] dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                    : arbiterLoadSummary.unassigned
                      ? 'bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 border-amber-300 dark:border-amber-800 hover:bg-amber-100/70'
                      : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span className="sm:hidden">Equipe</span>
                <span className="hidden sm:inline">Por árbitro</span>
                {arbiterLoadSummary.arbiters.length > 0 && (
                  <span className="font-mono text-[11px] tabular-nums opacity-75">
                    {arbiterLoadSummary.arbiters.length}
                  </span>
                )}
              </button>
            )}

            {(statusFilter !== 'ALL' ||
              arbiterFilter !== 'ALL' ||
              boardFilter !== '' ||
              playerSearch !== '') && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('ALL');
                  setArbiterFilter('ALL');
                  setBoardFilter('');
                  setPlayerSearch('');
                }}
                className="min-h-[38px] inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <X className="w-3.5 h-3.5" />
                Limpar
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Per-Arbiter Workload Summary */}
        {showArbiterLoad && metrics.total > 0 && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  Carga por árbitro · Rodada {selectedRound}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Toque em um árbitro para filtrar suas mesas
                </span>
              </div>
              <div className="flex items-center gap-3">
                {arbiterFilter !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setArbiterFilter('ALL')}
                    className="font-medium text-slate-700 dark:text-slate-200 hover:underline cursor-pointer"
                  >
                    Mostrar todos
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowArbiterLoad(false)}
                  className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  Recolher
                </button>
              </div>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
              {arbiterLoadSummary.unassigned && (() => {
                const u = arbiterLoadSummary.unassigned;
                const isSelected = arbiterFilter === 'Sem árbitro';
                const approvedPct = (u.approved / u.total) * 100;
                const waitingPct = (u.waiting / u.total) * 100;
                const rejectedPct = (u.rejected / u.total) * 100;
                return (
                  <button
                    type="button"
                    onClick={() => setArbiterFilter((curr) => (curr === 'Sem árbitro' ? 'ALL' : 'Sem árbitro'))}
                    className={`w-full min-h-[44px] py-2.5 px-2.5 text-left transition-colors cursor-pointer space-y-1.5 ${
                      isSelected
                        ? 'bg-amber-100/80 dark:bg-amber-950/50'
                        : 'bg-amber-50/50 hover:bg-amber-50 dark:bg-amber-950/20 dark:hover:bg-amber-950/35'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                      <div className="min-w-0 flex items-baseline gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                          Sem árbitro atribuído
                        </span>
                        <span className="font-mono text-[11px] text-amber-700 dark:text-amber-400">
                          Mesas {u.rangesLabel}
                        </span>
                        {isSelected && (
                          <span className="text-[11px] font-semibold text-amber-900 dark:text-amber-100">
                            · Filtrado
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-amber-800 dark:text-amber-300 shrink-0">
                        {u.pending} pend. · {u.waiting} aguard. · {u.approved}/{u.total} aprov.
                      </div>
                    </div>
                    <div className="h-1.5 w-full bg-amber-200/60 dark:bg-amber-950 rounded-full overflow-hidden flex">
                      {approvedPct > 0 && (
                        <div className="h-full bg-emerald-600 dark:bg-emerald-500" style={{ width: `${approvedPct}%` }} />
                      )}
                      {waitingPct > 0 && (
                        <div className="h-full bg-amber-500" style={{ width: `${waitingPct}%` }} />
                      )}
                      {rejectedPct > 0 && (
                        <div className="h-full bg-red-600" style={{ width: `${rejectedPct}%` }} />
                      )}
                    </div>
                  </button>
                );
              })()}

              {arbiterLoadSummary.arbiters.length === 0 ? (
                <p className="py-3 text-xs text-slate-500 dark:text-slate-400">
                  Nenhum árbitro atribuído às mesas desta rodada ainda.
                </p>
              ) : (
                arbiterLoadSummary.arbiters.map((item) => {
                  const isSelected = arbiterFilter === item.key;
                  const approvedPct = (item.approved / item.total) * 100;
                  const waitingPct = (item.waiting / item.total) * 100;
                  const rejectedPct = (item.rejected / item.total) * 100;
                  const sentOrApproved = item.waiting + item.approved;

                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() =>
                        setArbiterFilter((curr) => (curr === item.key ? 'ALL' : item.key))
                      }
                      className={`w-full min-h-[44px] py-2.5 px-2.5 text-left transition-colors cursor-pointer space-y-1.5 ${
                        isSelected
                          ? 'bg-slate-100 dark:bg-slate-800/90'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                        <div className="min-w-0 flex items-baseline gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {item.name}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            Mesas {item.rangesLabel}
                          </span>
                          {isSelected && (
                            <span className="text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                              · Filtrado
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums shrink-0">
                          {item.pending === 0 && item.rejected === 0 && item.waiting === 0 ? (
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                              Concluído ({item.approved}/{item.total})
                            </span>
                          ) : item.pending === 0 && item.rejected === 0 ? (
                            <span className="text-amber-700 dark:text-amber-400">
                              Tudo enviado · {item.waiting} aguard. · {item.approved}/{item.total} aprov.
                            </span>
                          ) : (
                            <span className="text-slate-600 dark:text-slate-300">
                              <strong className="text-slate-900 dark:text-slate-100">
                                {item.pending} pend.
                              </strong>
                              {item.rejected > 0 && (
                                <span className="text-red-600 dark:text-red-400">
                                  {' '}
                                  · {item.rejected} rej.
                                </span>
                              )}
                              {' · '}
                              {sentOrApproved}/{item.total} env.
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden flex">
                        {approvedPct > 0 && (
                          <div
                            className="h-full bg-emerald-600 dark:bg-emerald-500 transition-all duration-300"
                            style={{ width: `${approvedPct}%` }}
                          />
                        )}
                        {waitingPct > 0 && (
                          <div
                            className="h-full bg-amber-500 transition-all duration-300"
                            style={{ width: `${waitingPct}%` }}
                          />
                        )}
                        {rejectedPct > 0 && (
                          <div
                            className="h-full bg-red-600 transition-all duration-300"
                            style={{ width: `${rejectedPct}%` }}
                          />
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* Live New Arrivals Alert Banner */}
      {newArrivalIds.length > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 py-3 rounded-xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-950 dark:text-amber-100">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-amber-500 text-slate-950 font-semibold uppercase tracking-wide text-[11px] shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-slate-950 animate-pulse" />
              Novidade
            </span>
            <span className="font-medium">
              {newArrivalIds.length === 1
                ? '1 novo resultado recebido em tempo real aguardando conferência.'
                : `${newArrivalIds.length} novos resultados recebidos em tempo real aguardando conferência.`}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {waitingQueue.length > 0 && (
              <button
                type="button"
                onClick={() => setQueueReviewOpen(true)}
                className="px-2.5 py-1 rounded-md bg-[#0F1E36] hover:bg-[#192F52] text-white font-semibold cursor-pointer transition-colors"
              >
                Revisar fila ({waitingQueue.length})
              </button>
            )}
            {statusFilter !== 'AGUARDANDO_CONFERENCIA' && (
              <button
                type="button"
                onClick={() => setStatusFilter('AGUARDANDO_CONFERENCIA')}
                className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer transition-colors"
              >
                Filtrar aguardando
              </button>
            )}
            <button
              type="button"
              onClick={() => setNewArrivalIds([])}
              className="px-2.5 py-1 rounded-md border border-amber-300 dark:border-amber-700 hover:bg-amber-100 dark:hover:bg-amber-900/50 font-medium cursor-pointer transition-colors"
            >
              Marcar como visto
            </button>
          </div>
        </div>
      )}

      {/* Chess-Results Divergence Alert Banner */}
      {metrics.divergent > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 py-3 rounded-xl bg-rose-50/90 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-xs text-rose-950 dark:text-rose-100">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-600 text-white font-semibold uppercase tracking-wide text-[11px] shrink-0">
              <AlertTriangle className="w-3 h-3" />
              Divergência
            </span>
            <span className="font-medium">
              {metrics.divergent === 1
                ? '1 mesa está com resultado diferente do publicado no Chess-Results.'
                : `${metrics.divergent} mesas estão com resultados diferentes do publicado no Chess-Results.`}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {statusFilter !== 'DIVERGENT' ? (
              <button
                type="button"
                onClick={() => setStatusFilter('DIVERGENT')}
                className="px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white font-semibold cursor-pointer transition-colors"
              >
                Filtrar divergências
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStatusFilter('ALL')}
                className="px-2.5 py-1 rounded-md border border-rose-300 dark:border-rose-700 hover:bg-rose-100 dark:hover:bg-rose-900/50 font-medium cursor-pointer transition-colors"
              >
                Ver todas as mesas
              </button>
            )}
          </div>
        </div>
      )}

      {/* Matches Table or Board Map Grid */}
      <div
        className={
          viewMode === 'LIST' && !loading && filteredMatches.length > 0
            ? 'md:bg-white md:dark:bg-slate-900 md:border md:border-slate-200 md:dark:border-slate-800 md:rounded-xl md:overflow-hidden'
            : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden'
        }
      >
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((r) => (
              <div key={r} className="h-10 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
            ))}
          </div>
        ) : filteredMatches.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {matches.length === 0
                ? `Nenhuma mesa encontrada para a Rodada ${selectedRound}`
                : 'Nenhuma mesa corresponde aos filtros atuais'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {matches.length === 0
                ? 'Sincronize a rodada na aba "Sincronizar & Mesas" para começar a conferência.'
                : 'Limpe os filtros para visualizar todas as mesas.'}
            </p>
          </div>
        ) : viewMode === 'GRID' ? (
          <div className="p-5 space-y-4">
            {/* Compact Status Color Legend */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800 text-xs">
              <div className="flex flex-wrap items-center gap-4 text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded border-2 border-slate-400 dark:border-slate-500 bg-white dark:bg-slate-900 inline-block" />
                  Falta resultado
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded border-2 border-amber-500 bg-amber-100 dark:bg-amber-950/60 inline-block" />
                  Aguardando conferência
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded border-2 border-emerald-500 bg-emerald-100 dark:bg-emerald-950/60 inline-block" />
                  Aprovado
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded border-2 border-red-500 bg-red-100 dark:bg-red-950/60 inline-block" />
                  Rejeitado
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 inline-block" />
                  BYE / Automática
                </span>
              </div>
              <div className="flex items-center gap-3 ml-auto">
                <span className="hidden sm:inline text-[11px] text-slate-400">
                  Clique em uma mesa para ver detalhes e conferir
                </span>
                <button
                  type="button"
                  onClick={() => setShowroomOpen(true)}
                  className="min-h-[36px] inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0F1E36] hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 rounded-lg transition-colors cursor-pointer shrink-0"
                >
                  <MonitorPlay className="w-4 h-4" />
                  Showroom
                </button>
              </div>
            </div>

            {/* Restaurant-Style Board Squares Grid */}
            <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10 gap-3">
              {filteredMatches.map((m) => {
                const nonPlayable = isNonPlayableMatch(m);
                let tileStyle =
                  'border-slate-400 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 hover:border-slate-900 dark:hover:border-slate-300';
                let icon = <CircleDashed className="w-3.5 h-3.5 text-slate-400" />;

                if (nonPlayable) {
                  tileStyle =
                    'border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/50 text-slate-400 dark:text-slate-500 opacity-75';
                  icon = <MinusCircle className="w-3.5 h-3.5 text-slate-400" />;
                } else if (m.status === 'APROVADO') {
                  tileStyle =
                    'border-emerald-500 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-100 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/60';
                  icon = <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />;
                } else if (m.status === 'AGUARDANDO_CONFERENCIA') {
                  tileStyle =
                    'border-amber-500 bg-amber-50/80 dark:bg-amber-950/40 text-amber-950 dark:text-amber-100 hover:bg-amber-100/80 dark:hover:bg-amber-950/60';
                  icon = <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />;
                } else if (m.status === 'REJEITADO') {
                  tileStyle =
                    'border-red-500 bg-red-50/80 dark:bg-red-950/40 text-red-950 dark:text-red-100 hover:bg-red-100/80 dark:hover:bg-red-950/60';
                  icon = <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />;
                }

                const isNewArrival = newArrivalIds.includes(m.id);
                const isDivergent = hasChessResultsDivergence(m);
                const hasIncident = Boolean(m.incidentNote?.trim());
                const boardAlert = activeAlertsByMatchId.get(m.id);

                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      dismissNewIds([m.id]);
                      setDetailMatchId(m.id);
                    }}
                    title={`Mesa ${String(m.boardNumber).padStart(2, '0')}: ${m.whitePlayerName} × ${m.blackPlayerName}${
                      isDivergent
                        ? ` · Divergência (Enviado: ${m.submittedResult} | Chess-Results: ${m.chessResultsResult})`
                        : ''
                    }${hasIncident ? ` · Ocorrência: ${m.incidentNote}` : ''}${
                      boardAlert
                        ? boardAlert.status === 'ATENDENDO'
                          ? ` · ${boardAlert.acknowledgedByName || 'Árbitro'} atendendo chamado`
                          : ` · Chamado de coleta ativo`
                        : ''
                    }`}
                    className={`relative aspect-square min-h-[88px] rounded-xl border-2 p-2.5 flex flex-col justify-between text-left transition-all hover:-translate-y-0.5 cursor-pointer ${tileStyle} ${
                      isDivergent
                        ? 'ring-2 ring-rose-500 ring-offset-1 dark:ring-offset-slate-900'
                        : isNewArrival
                          ? 'ring-2 ring-amber-500 ring-offset-1 dark:ring-offset-slate-900'
                          : boardAlert
                            ? boardAlert.status === 'ATENDENDO'
                              ? 'ring-2 ring-sky-500/80 ring-offset-1 dark:ring-offset-slate-900'
                              : 'ring-2 ring-amber-400/80 ring-offset-1 dark:ring-offset-slate-900'
                            : ''
                    }`}
                  >
                    <div className="w-full flex items-center justify-between gap-1">
                      <span className="text-[10px] font-medium uppercase tracking-wider opacity-70 inline-flex items-center gap-1">
                        Mesa
                        {isNewArrival && (
                          <span
                            aria-label="Novo resultado"
                            className="w-2 h-2 rounded-full bg-amber-500 animate-pulse inline-block"
                          />
                        )}
                        {isDivergent && (
                          <span
                            aria-label="Divergência com Chess-Results"
                            className="w-2 h-2 rounded-full bg-rose-600 inline-block"
                          />
                        )}
                        {hasIncident && (
                          <FileText
                            aria-label="Mesa com ocorrência"
                            className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0"
                          />
                        )}
                        {boardAlert && (
                          <BellRing
                            aria-label={
                              boardAlert.status === 'ATENDENDO'
                                ? 'Árbitro atendendo chamado'
                                : 'Chamado de coleta enviado'
                            }
                            className={`w-3 h-3 shrink-0 ${
                              boardAlert.status === 'ATENDENDO'
                                ? 'text-sky-600 dark:text-sky-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          />
                        )}
                      </span>
                      {icon}
                    </div>

                    <div className="w-full text-center font-mono text-2xl font-bold tabular-nums leading-none">
                      {String(m.boardNumber).padStart(2, '0')}
                    </div>

                    <div className="w-full text-center font-mono text-[11px] font-semibold truncate opacity-85">
                      {nonPlayable
                        ? 'BYE'
                        : m.submittedResult || 'Sem placar'}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <>
            {/* Mobile Card View */}
            <div className="md:hidden space-y-3">
              {approvableFilteredIds.length > 0 && (
                <div className="px-4 py-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      aria-label="Selecionar aguardando conferência"
                      checked={
                        approvableFilteredIds.length > 0 &&
                        approvableFilteredIds.every((id) => selectedIds.includes(id))
                      }
                      onChange={toggleSelectAllApprovable}
                      className="w-4 h-4 rounded border-slate-300"
                    />
                    Selecionar aguardando ({approvableFilteredIds.length})
                  </label>
                </div>
              )}

              {filteredMatches.map((m) => {
                const nonPlayable = isNonPlayableMatch(m);
                const canApprove =
                  !nonPlayable && Boolean(m.submittedResult) && m.status !== 'APROVADO';
                const outcomes = nonPlayable
                  ? { white: null, black: null }
                  : getPlayerOutcomes(m.submittedResult);

                const isNewArrival = newArrivalIds.includes(m.id);
                const isDivergent = hasChessResultsDivergence(m);
                const boardAlert = activeAlertsByMatchId.get(m.id);
                const canNotifyCollection = !nonPlayable && !m.submittedResult;

                return (
                  <div
                    key={m.id}
                    className={`bg-white dark:bg-slate-900 border rounded-xl p-4 space-y-3 ${
                      isDivergent
                        ? 'border-rose-400 dark:border-rose-700 bg-rose-50/25 dark:bg-rose-950/15'
                        : isNewArrival
                          ? 'border-amber-400 dark:border-amber-700 bg-amber-50/30 dark:bg-amber-950/15'
                          : 'border-slate-200 dark:border-slate-800'
                    } ${nonPlayable ? 'opacity-75' : ''}`}
                  >
                    {/* Card Header */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        {!nonPlayable &&
                          m.status === 'AGUARDANDO_CONFERENCIA' &&
                          m.submittedResult && (
                            <input
                              type="checkbox"
                              checked={selectedIds.includes(m.id)}
                              onChange={() => toggleSelect(m.id)}
                              aria-label={`Selecionar mesa ${m.boardNumber}`}
                              className="w-4 h-4 rounded border-slate-300"
                            />
                          )}
                        <span className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          MESA {String(m.boardNumber).padStart(2, '0')}
                        </span>
                        {isNewArrival && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide bg-amber-500 text-slate-950">
                            Novo
                          </span>
                        )}
                        {isDivergent && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide bg-rose-600 text-white">
                            Divergente
                          </span>
                        )}
                        {m.incidentNote && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800">
                            <FileText className="w-2.5 h-2.5" />
                            Ocorrência
                          </span>
                        )}
                        {boardAlert && (
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide border ${
                              boardAlert.status === 'ATENDENDO'
                                ? 'bg-sky-100 text-sky-900 border-sky-300 dark:bg-sky-950/60 dark:text-sky-200 dark:border-sky-800'
                                : 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800'
                            }`}
                          >
                            <BellRing className="w-2.5 h-2.5" />
                            {boardAlert.status === 'ATENDENDO'
                              ? `Atendendo: ${(boardAlert.acknowledgedByName || 'Árbitro').split(' ')[0]}`
                              : 'Chamado'}
                          </span>
                        )}
                        {nonPlayable && (
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            · Automática
                          </span>
                        )}
                      </div>

                      <ChiefStatusIcon status={m.status} nonPlayable={nonPlayable} />
                    </div>

                    {isDivergent && (
                      <div className="px-2.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-[11px] text-rose-800 dark:text-rose-200 font-mono flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        <span>Enviado: <strong>{m.submittedResult}</strong></span>
                        <span>Chess-Results: <strong>{m.chessResultsResult}</strong></span>
                      </div>
                    )}

                    {/* Players */}
                    <div className="space-y-2.5 py-2 border-y border-slate-100 dark:border-slate-800">
                      <div className="flex items-center gap-2 min-w-0">
                        <ChessPawnIcon pieceColor="white" className="w-5 h-5 shrink-0" />
                        {m.whiteFederation && (
                          <FederationBadge code={m.whiteFederation} showCode={false} size="xs" />
                        )}
                        {outcomes.white && <PlayerOutcomeTag outcome={outcomes.white} compact />}
                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate min-w-0">
                          {m.whiteTitle ? (
                            <span className="font-mono text-xs text-slate-500 mr-1">
                              {m.whiteTitle}
                            </span>
                          ) : null}
                          {m.whitePlayerName}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 min-w-0">
                        <ChessPawnIcon pieceColor="black" className="w-5 h-5 shrink-0" />
                        {m.blackFederation && (
                          <FederationBadge code={m.blackFederation} showCode={false} size="xs" />
                        )}
                        {outcomes.black && <PlayerOutcomeTag outcome={outcomes.black} compact />}
                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate min-w-0">
                          {m.blackTitle ? (
                            <span className="font-mono text-xs text-slate-500 mr-1">
                              {m.blackTitle}
                            </span>
                          ) : null}
                          {m.blackPlayerName}
                        </span>
                      </div>
                    </div>

                    {/* Occurrence / Rejection */}
                    {m.incidentNote && (
                      <div className="p-2.5 rounded-lg bg-amber-50/80 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                        <FileText className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span><strong>Ocorrência:</strong> {m.incidentNote}</span>
                      </div>
                    )}

                    {!nonPlayable && m.status === 'REJEITADO' && m.rejectionReason && (
                      <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                        {m.rejectionReason}
                      </div>
                    )}

                    {/* Card Footer: Arbiter & Actions */}
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        Árbitro:{' '}
                        <strong className="font-medium text-slate-700 dark:text-slate-300">
                          {m.submittedByName || formatMatchArbitersLabel(m) || '—'}
                        </strong>
                      </span>

                      <div className="inline-flex items-center gap-1 shrink-0">
                        {canNotifyCollection && (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => openNotifyModal(m)}
                            title={
                              boardAlert
                                ? 'Ver ou reenviar chamado de coleta'
                                : 'Notificar árbitro para coletar resultado'
                            }
                            aria-label="Notificar árbitro para coletar resultado"
                            className={`min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg cursor-pointer transition-colors ${
                              boardAlert
                                ? boardAlert.status === 'ATENDENDO'
                                  ? 'text-sky-700 dark:text-sky-300 bg-sky-100 dark:bg-sky-950/50 hover:bg-sky-200/80'
                                  : 'text-amber-700 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/50 hover:bg-amber-200/80'
                                : 'text-amber-700 dark:text-amber-300 bg-amber-50/80 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-950/50'
                            }`}
                          >
                            {boardAlert ? (
                              <BellRing className="w-4 h-4" />
                            ) : (
                              <Bell className="w-4 h-4" />
                            )}
                          </button>
                        )}
                        {canApprove && (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => void handleApproveSingle(m)}
                            title="Aprovar resultado"
                            aria-label="Aprovar resultado"
                            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 cursor-pointer"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                        )}
                        {!nonPlayable && m.submittedResult && m.status !== 'REJEITADO' && (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => {
                              setRejectTarget(m);
                              setRejectReason('');
                            }}
                            title="Rejeitar / solicitar correção"
                            aria-label="Rejeitar / solicitar correção"
                            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-red-600 bg-red-50/70 dark:bg-red-950/30 hover:bg-red-100 dark:hover:bg-red-950/50 cursor-pointer"
                          >
                            <XCircle className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => openEditModal(m)}
                          title="Inserir ou corrigir resultado"
                          aria-label="Inserir ou corrigir resultado"
                          className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table View */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50/70 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500">
                    <th className="py-3 px-3 w-10">
                      <input
                        type="checkbox"
                        aria-label="Selecionar aguardando conferência"
                        checked={
                          approvableFilteredIds.length > 0 &&
                          approvableFilteredIds.every((id) => selectedIds.includes(id))
                        }
                        onChange={toggleSelectAllApprovable}
                        className="w-4 h-4 rounded border-slate-300"
                      />
                    </th>
                    <th className="py-3 px-3">Mesa</th>
                    <th className="py-3 px-3">Brancas</th>
                    <th className="py-3 px-3">Negras</th>
                    <th className="py-3 px-3">Árbitro</th>
                    <th className="py-3 px-3 text-center">Status</th>
                    <th className="py-3 px-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredMatches.map((m) => {
                    const nonPlayable = isNonPlayableMatch(m);
                    const canApprove =
                      !nonPlayable && Boolean(m.submittedResult) && m.status !== 'APROVADO';
                    const outcomes = nonPlayable
                      ? { white: null, black: null }
                      : getPlayerOutcomes(m.submittedResult);
                    const isNewArrival = newArrivalIds.includes(m.id);
                    const isDivergent = hasChessResultsDivergence(m);
                    const boardAlert = activeAlertsByMatchId.get(m.id);
                    const canNotifyCollection = !nonPlayable && !m.submittedResult;
                    return (
                      <tr
                        key={m.id}
                        className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors ${
                          isDivergent
                            ? 'bg-rose-50/40 dark:bg-rose-950/15'
                            : isNewArrival
                              ? 'bg-amber-50/45 dark:bg-amber-950/20'
                              : ''
                        } ${nonPlayable ? 'opacity-70 bg-slate-50/40 dark:bg-slate-950/30' : ''}`}
                      >
                        <td className="py-3 px-3">
                          {!nonPlayable && m.status === 'AGUARDANDO_CONFERENCIA' && m.submittedResult ? (
                            <input
                              type="checkbox"
                              checked={selectedIds.includes(m.id)}
                              onChange={() => toggleSelect(m.id)}
                              aria-label={`Selecionar mesa ${m.boardNumber}`}
                              className="w-4 h-4 rounded border-slate-300"
                            />
                          ) : null}
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums font-semibold">
                          <div className="inline-flex items-center gap-1.5 flex-wrap">
                            <span>{String(m.boardNumber).padStart(2, '0')}</span>
                            {isNewArrival && (
                              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-sans font-bold uppercase tracking-wide bg-amber-500 text-slate-950">
                                Novo
                              </span>
                            )}
                            {isDivergent && (
                              <span
                                title={`Divergência · Enviado: ${m.submittedResult} | Chess-Results: ${m.chessResultsResult}`}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-sans font-bold uppercase tracking-wide bg-rose-600 text-white"
                              >
                                Divergente
                              </span>
                            )}
                            {m.incidentNote && (
                              <span
                                title={`Ocorrência: ${m.incidentNote}`}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-sans font-bold uppercase tracking-wide bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800"
                              >
                                <FileText className="w-2.5 h-2.5" />
                                Ocorrência
                              </span>
                            )}
                            {boardAlert && (
                              <span
                                title={
                                  boardAlert.status === 'ATENDENDO'
                                    ? `${boardAlert.acknowledgedByName || 'Árbitro'} está atendendo · ${boardAlert.message}`
                                    : `Chamado enviado para ${
                                        boardAlert.targetScope === 'ALL'
                                          ? 'todos os árbitros'
                                          : boardAlert.targetNames.join(', ')
                                      } · ${boardAlert.message}`
                                }
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-sans font-bold uppercase tracking-wide border ${
                                  boardAlert.status === 'ATENDENDO'
                                    ? 'bg-sky-100 text-sky-900 border-sky-300 dark:bg-sky-950/60 dark:text-sky-200 dark:border-sky-800'
                                    : 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800'
                                }`}
                              >
                                <BellRing className="w-2.5 h-2.5" />
                                {boardAlert.status === 'ATENDENDO'
                                  ? (boardAlert.acknowledgedByName || 'Atendendo').split(' ')[0]
                                  : 'Chamado'}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-medium text-slate-900 dark:text-slate-100">
                          <div className="flex items-center gap-2">
                            <ChessPawnIcon pieceColor="white" className="w-5 h-5 shrink-0" />
                            {m.whiteFederation && (
                              <FederationBadge code={m.whiteFederation} showCode={false} size="xs" />
                            )}
                            {outcomes.white && <PlayerOutcomeTag outcome={outcomes.white} compact />}
                            <span>
                              {m.whiteTitle ? (
                                <span className="font-mono text-xs text-slate-500 mr-1">{m.whiteTitle}</span>
                              ) : null}
                              {m.whitePlayerName}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3 font-medium text-slate-900 dark:text-slate-100">
                          <div className="flex items-center gap-2">
                            <ChessPawnIcon pieceColor="black" className="w-5 h-5 shrink-0" />
                            {m.blackFederation && (
                              <FederationBadge code={m.blackFederation} showCode={false} size="xs" />
                            )}
                            {outcomes.black && <PlayerOutcomeTag outcome={outcomes.black} compact />}
                            <span>
                              {m.blackTitle ? (
                                <span className="font-mono text-xs text-slate-500 mr-1">{m.blackTitle}</span>
                              ) : null}
                              {m.blackPlayerName}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-xs text-slate-600 dark:text-slate-300">
                          {m.submittedByName || formatMatchArbitersLabel(m) || '—'}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <div className="inline-flex flex-col items-center gap-1">
                            <ChiefStatusIcon status={m.status} nonPlayable={nonPlayable} />
                            {isDivergent && (
                              <span
                                title={`Enviado: ${m.submittedResult} | Chess-Results: ${m.chessResultsResult}`}
                                className="block text-[10px] font-mono text-rose-700 dark:text-rose-300 whitespace-nowrap"
                              >
                                CR: {m.chessResultsResult}
                              </span>
                            )}
                            {m.incidentNote && (
                              <span
                                title={m.incidentNote}
                                className="block text-[11px] text-amber-700 dark:text-amber-300 max-w-[150px] truncate"
                              >
                                {m.incidentNote}
                              </span>
                            )}
                            {!nonPlayable && m.status === 'REJEITADO' && m.rejectionReason && (
                              <span
                                title={m.rejectionReason}
                                className="block text-[11px] text-red-600 dark:text-red-400 max-w-[140px] truncate"
                              >
                                {m.rejectionReason}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {canNotifyCollection && (
                              <button
                                type="button"
                                disabled={busyAction}
                                onClick={() => openNotifyModal(m)}
                                title={
                                  boardAlert
                                    ? 'Ver ou reenviar chamado de coleta'
                                    : 'Notificar árbitro para coletar resultado'
                                }
                                aria-label="Notificar árbitro para coletar resultado"
                                className={`p-2 rounded-lg cursor-pointer transition-colors ${
                                  boardAlert
                                    ? boardAlert.status === 'ATENDENDO'
                                      ? 'text-sky-600 dark:text-sky-400 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-950/70'
                                      : 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-950/70'
                                    : 'text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                                }`}
                              >
                                {boardAlert ? (
                                  <BellRing className="w-4 h-4" />
                                ) : (
                                  <Bell className="w-4 h-4" />
                                )}
                              </button>
                            )}
                            {canApprove && (
                              <button
                                type="button"
                                disabled={busyAction}
                                onClick={() => void handleApproveSingle(m)}
                                title="Aprovar resultado"
                                className="p-2 rounded-lg text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                              >
                                <Check className="w-4 h-4" />
                              </button>
                            )}
                            {!nonPlayable && m.submittedResult && m.status !== 'REJEITADO' && (
                              <button
                                type="button"
                                disabled={busyAction}
                                onClick={() => {
                                  setRejectTarget(m);
                                  setRejectReason('');
                                }}
                                title="Rejeitar / solicitar correção"
                                className="p-2 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                              >
                                <XCircle className="w-4 h-4" />
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => openEditModal(m)}
                              title="Inserir ou corrigir resultado"
                              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Match Detail Modal (from Mapa de Mesas) */}
      {detailTarget && (() => {
        const nonPlayable = isNonPlayableMatch(detailTarget);
        const canApprove =
          !nonPlayable && Boolean(detailTarget.submittedResult) && detailTarget.status !== 'APROVADO';
        const canNotifyCollection = !nonPlayable && !detailTarget.submittedResult;
        const detailAlert = activeAlertsByMatchId.get(detailTarget.id);
        const outcomes = nonPlayable
          ? { white: null, black: null }
          : getPlayerOutcomes(detailTarget.submittedResult);

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
            <div className="max-w-lg w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <ChiefStatusIcon status={detailTarget.status} nonPlayable={nonPlayable} />
                  <div>
                    <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                      Mesa {String(detailTarget.boardNumber).padStart(2, '0')} · Rodada {detailTarget.roundNumber}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {nonPlayable
                        ? 'Partida automática (BYE / não emparceirado)'
                        : MATCH_STATUS_LABELS[detailTarget.status]}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailMatchId(null)}
                  aria-label="Fechar detalhes da mesa"
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Players & Outcomes */}
              <div className="space-y-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                <div className="flex items-start gap-2.5">
                  <ChessPawnIcon pieceColor="white" className="w-5 h-5 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1 flex flex-col items-start gap-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {detailTarget.whiteTitle && (
                        <span className="font-mono text-xs text-slate-500">
                          {detailTarget.whiteTitle}
                        </span>
                      )}
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {detailTarget.whitePlayerName}
                      </span>
                      {detailTarget.whiteFederation && (
                        <FederationBadge
                          code={detailTarget.whiteFederation}
                          showCode
                          showName
                          size="xs"
                        />
                      )}
                      {detailTarget.whiteRating ? (
                        <span className="font-mono text-xs text-slate-400">
                          ({detailTarget.whiteRating})
                        </span>
                      ) : null}
                    </div>
                    {outcomes.white && <PlayerOutcomeTag outcome={outcomes.white} />}
                  </div>
                </div>

                <div className="border-t border-slate-200 dark:border-slate-800" />

                <div className="flex items-start gap-2.5">
                  <ChessPawnIcon pieceColor="black" className="w-5 h-5 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1 flex flex-col items-start gap-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {detailTarget.blackTitle && (
                        <span className="font-mono text-xs text-slate-500">
                          {detailTarget.blackTitle}
                        </span>
                      )}
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {detailTarget.blackPlayerName}
                      </span>
                      {detailTarget.blackFederation && (
                        <FederationBadge
                          code={detailTarget.blackFederation}
                          showCode
                          showName
                          size="xs"
                        />
                      )}
                      {detailTarget.blackRating ? (
                        <span className="font-mono text-xs text-slate-400">
                          ({detailTarget.blackRating})
                        </span>
                      ) : null}
                    </div>
                    {outcomes.black && <PlayerOutcomeTag outcome={outcomes.black} />}
                  </div>
                </div>
              </div>

              {/* Match Info */}
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400 block">Resultado informado</span>
                  <span className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5 block">
                    {detailTarget.submittedResult || '—'}
                  </span>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400 block">Árbitro</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100 mt-0.5 block truncate">
                    {detailTarget.submittedByName ||
                      formatMatchArbitersLabel(detailTarget) ||
                      'Não atribuído'}
                  </span>
                </div>
              </div>

              {detailTarget.chessResultsResult && (
                hasChessResultsDivergence(detailTarget) ? (
                  <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-200 space-y-1">
                    <div className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      Divergência com o Chess-Results
                    </div>
                    <p className="font-mono">
                      Informado no sistema: <strong>{detailTarget.submittedResult}</strong> · Publicado no Chess-Results: <strong>{detailTarget.chessResultsResult}</strong>
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                    Chess-Results: {detailTarget.chessResultsResult}
                  </p>
                )
              )}

              {detailTarget.incidentNote && (
                <div className="p-3 rounded-lg bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <FileText className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <strong className="block">Ocorrência registrada</strong>
                    <span>{detailTarget.incidentNote}</span>
                  </div>
                </div>
              )}

              {!nonPlayable && detailTarget.status === 'REJEITADO' && detailTarget.rejectionReason && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  <strong>Motivo da rejeição:</strong> {detailTarget.rejectionReason}
                </div>
              )}

              {detailAlert && (
                <div
                  className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                    detailAlert.status === 'ATENDENDO'
                      ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-900 text-sky-900 dark:text-sky-200'
                      : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200'
                  }`}
                >
                  <BellRing className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="min-w-0 space-y-0.5">
                    <strong className="block">
                      {detailAlert.status === 'ATENDENDO'
                        ? `${detailAlert.acknowledgedByName || 'Árbitro'} está atendendo esta mesa`
                        : `Chamado de coleta enviado (${formatAlertRelativeTime(detailAlert.createdAt)})`}
                    </strong>
                    <span className="block opacity-90">
                      {detailAlert.message} · Destino:{' '}
                      {detailAlert.targetScope === 'ALL'
                        ? 'Todos os árbitros'
                        : detailAlert.targetNames.join(', ') || 'Árbitro específico'}
                    </span>
                  </div>
                </div>
              )}

              {/* Actions */}
              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setDetailMatchId(null)}
                  className="min-h-[40px] px-4 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
                >
                  Fechar
                </button>

                {canNotifyCollection && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => {
                      openNotifyModal(detailTarget);
                      setDetailMatchId(null);
                    }}
                    className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border cursor-pointer transition-colors ${
                      detailAlert
                        ? 'text-amber-800 dark:text-amber-200 bg-amber-100 dark:bg-amber-950/60 border-amber-300 dark:border-amber-800 hover:bg-amber-200/80'
                        : 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 hover:bg-amber-100 dark:hover:bg-amber-950/60'
                    }`}
                  >
                    {detailAlert ? (
                      <BellRing className="w-3.5 h-3.5" />
                    ) : (
                      <Bell className="w-3.5 h-3.5" />
                    )}
                    {detailAlert ? 'Gerenciar aviso' : 'Notificar coleta'}
                  </button>
                )}

                {!nonPlayable && detailTarget.submittedResult && detailTarget.status !== 'REJEITADO' && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => {
                      setRejectTarget(detailTarget);
                      setRejectReason('');
                      setDetailMatchId(null);
                    }}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Rejeitar
                  </button>
                )}

                {canApprove && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleApproveSingle(detailTarget)}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Aprovar
                  </button>
                )}

                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => {
                    openEditModal(detailTarget);
                    setDetailMatchId(null);
                  }}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F1E36] hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 rounded-lg cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  {detailTarget.submittedResult ? 'Corrigir resultado' : 'Inserir resultado'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Reject Reason Modal */}
      {rejectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <form
            onSubmit={handleConfirmReject}
            className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold">
                Solicitar correção · Mesa {String(rejectTarget.boardNumber).padStart(2, '0')}
              </h3>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {rejectTarget.whitePlayerName} × {rejectTarget.blackPlayerName} (enviado:{' '}
              <strong className="font-mono">{rejectTarget.submittedResult}</strong>)
            </p>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Motivo da rejeição / orientação ao árbitro *
              </label>
              <textarea
                rows={3}
                required
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Ex.: Planilha assinada indica 0 - 1; conferir com os jogadores."
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="min-h-[40px] px-4 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busyAction}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
              >
                Confirmar rejeição
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Chief Arbiter Insert / Correct Result Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/50 p-4">
          <form
            onSubmit={handleSaveChiefEdit}
            className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold">
                {editTarget.submittedResult ? 'Corrigir resultado' : 'Inserir resultado'} · Mesa{' '}
                {String(editTarget.boardNumber).padStart(2, '0')}
              </h3>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
              <div className="flex items-center gap-2">
                <ChessPawnIcon pieceColor="white" className="w-4 h-4 shrink-0" />
                <strong>{editTarget.whitePlayerName}</strong>
              </div>
              <div className="flex items-center gap-2">
                <ChessPawnIcon pieceColor="black" className="w-4 h-4 shrink-0" />
                <strong>{editTarget.blackPlayerName}</strong>
              </div>
            </div>

            <div className="space-y-2">
              <div className="grid grid-cols-3 gap-2">
                {PRIMARY_RESULT_OPTIONS.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setEditResult(opt)}
                    className={`min-h-[42px] px-2 py-2 rounded-lg text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                      editResult === opt
                        ? 'bg-[#0F1E36] text-white border-[#0F1E36] dark:bg-slate-100 dark:text-slate-900'
                        : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {SPECIAL_RESULT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    title={opt.value}
                    onClick={() => setEditResult(opt.value)}
                    className={`min-h-[32px] px-1.5 py-1 rounded-md text-[11px] font-mono font-medium border transition-colors cursor-pointer truncate ${
                      editResult === opt.value
                        ? 'bg-[#0F1E36] text-white border-[#0F1E36] dark:bg-slate-100 dark:text-slate-900'
                        : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Ocorrência / observação da mesa (opcional)
              </label>
              <input
                type="text"
                maxLength={300}
                value={editIncidentNote}
                onChange={(e) => setEditIncidentNote(e.target.value)}
                placeholder="Ex.: Atraso, ajuste de relógio, lance ilegal..."
                className="w-full min-h-[40px] px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Motivo {editTarget.status === 'APROVADO' ? '(obrigatório para alteração após aprovação) *' : '(opcional)'}
              </label>
              <input
                type="text"
                required={editTarget.status === 'APROVADO'}
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                placeholder="Ex.: Lançamento direto / correção conforme súmula"
                className="w-full min-h-[40px] px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>

            <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={editApproveImmediately}
                onChange={(e) => setEditApproveImmediately(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300"
              />
              Marcar resultado como aprovado imediatamente
            </label>

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="min-h-[40px] px-4 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busyAction}
                className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-[#0F1E36] hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 rounded-lg cursor-pointer"
              >
                Salvar resultado
              </button>
            </div>
          </form>
        </div>
      )}
      {showroomOpen && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center">
              <div className="w-8 h-8 rounded-full border-2 border-white/30 border-t-white animate-spin" />
            </div>
          }
        >
          <ShowroomModal
            open={showroomOpen}
            onClose={() => setShowroomOpen(false)}
            tournamentId={selectedTournament?.id}
            tournamentName={selectedTournament?.name}
            chessResultsUrl={selectedTournament?.chessResultsUrl}
            roundNumber={selectedRound}
            matches={matches}
          />
        </Suspense>
      )}
      {qrModalOpen && (
        <Suspense fallback={null}>
          <ShowroomQrModal
            open={qrModalOpen}
            onClose={() => setQrModalOpen(false)}
            tournament={selectedTournament}
            currentRound={selectedRound}
          />
        </Suspense>
      )}
      {selectedTournament && user && (
        <TvBannerModal
          open={tvBannerModalOpen}
          tournamentId={selectedTournament.id}
          tournamentName={selectedTournament.name}
          currentBanner={currentTvBanner}
          profile={profile}
          userUid={user.uid}
          onClose={() => setTvBannerModalOpen(false)}
          onSaved={(msg) => setFeedback({ type: 'success', text: msg })}
        />
      )}
      {selectedTournament && (
        <RoundStatsModal
          open={statsModalOpen}
          tournamentName={selectedTournament.name}
          roundNumber={selectedRound}
          matches={matches}
          onClose={() => setStatsModalOpen(false)}
        />
      )}
      {queueReviewOpen && (
        <Suspense fallback={null}>
          <QueueReviewModal
            open={queueReviewOpen}
            onClose={() => setQueueReviewOpen(false)}
            tournamentName={selectedTournament?.name || 'Torneio'}
            roundNumber={selectedRound}
            waitingQueue={waitingQueue}
            totalPlayable={metrics.total}
            approvedCount={metrics.approved}
            busyAction={busyAction}
            suspendShortcuts={Boolean(
              editTarget || rejectTarget || finalizeModalOpen || safeBatchModalOpen,
            )}
            onApprove={handleApproveSingle}
            onReject={rejectMatchWithReason}
            onEdit={(match) => openEditModal(match)}
          />
        </Suspense>
      )}
      {crCompareOpen && selectedTournament?.chessResultsUrl && (
        <Suspense fallback={null}>
          <ChessResultsCompareModal
            open={crCompareOpen}
            onClose={() => setCrCompareOpen(false)}
            tournamentName={selectedTournament.name}
            chessResultsUrl={selectedTournament.chessResultsUrl}
            roundNumber={selectedRound}
            matches={matches}
            onEditMatch={(match) => openEditModal(match)}
            onApproveMatched={(targets) =>
              approveMatchesBatch(
                targets,
                'Aprovação em lote após conferência com o Chess-Results',
              )
            }
            approvingBatch={busyAction}
            suspendEscape={Boolean(editTarget)}
          />
        </Suspense>
      )}
      {notifyTarget && selectedTournamentId && (
        <NotifyArbiterModal
          open={Boolean(notifyTarget)}
          tournamentId={selectedTournamentId}
          match={notifyTarget}
          existingAlert={activeAlertsByMatchId.get(notifyTarget.id) || null}
          arbiters={arbitersList}
          arbitersLoading={arbitersLoading}
          onClose={() => setNotifyTarget(null)}
          onSent={(summary) => setFeedback({ type: 'success', text: summary })}
          onResolved={(summary) => setFeedback({ type: 'success', text: summary })}
        />
      )}
      {safeBatchModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="safe-batch-approve-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <div className="min-w-0">
                <h2
                  id="safe-batch-approve-title"
                  className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
                >
                  Aprovar mesas conferidas · Rodada {selectedRound}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  {selectedTournament?.name}
                </p>
              </div>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => setSafeBatchModalOpen(false)}
                aria-label="Fechar confirmação"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-900 dark:text-emerald-200">
                <CheckCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">
                    {safeWaitingQueue.length}{' '}
                    {safeWaitingQueue.length === 1
                      ? 'mesa sem divergência será aprovada agora.'
                      : 'mesas sem divergência serão aprovadas agora.'}
                  </p>
                  <p className="mt-0.5 opacity-85">
                    Cada aprovação registra automaticamente o árbitro responsável e o horário no histórico de auditoria.
                  </p>
                </div>
              </div>

              {divergentWaitingQueue.length > 0 && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-900 text-xs text-red-900 dark:text-red-200">
                  <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      {divergentWaitingQueue.length}{' '}
                      {divergentWaitingQueue.length === 1
                        ? 'mesa com divergência no Chess-Results ficará de fora para revisão manual:'
                        : 'mesas com divergência no Chess-Results ficarão de fora para revisão manual:'}
                    </p>
                    <p className="font-mono text-[11px] mt-1">
                      {divergentWaitingQueue
                        .map((m) => `Mesa ${String(m.boardNumber).padStart(2, '0')}`)
                        .join(', ')}
                    </p>
                  </div>
                </div>
              )}

              {safeWaitingQueue.length > 0 && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800 max-h-60 overflow-y-auto">
                  {safeWaitingQueue.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                          M{String(m.boardNumber).padStart(2, '0')}
                        </span>
                        <span className="text-slate-700 dark:text-slate-300 truncate">
                          {m.whitePlayerName} <span className="text-slate-400">×</span>{' '}
                          {m.blackPlayerName}
                        </span>
                      </div>
                      <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums shrink-0">
                        {m.submittedResult}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
              {selectedTournament?.chessResultsUrl ? (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => {
                    setSafeBatchModalOpen(false);
                    setCrCompareOpen(true);
                  }}
                  className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
                >
                  <GitCompareArrows className="w-3.5 h-3.5" />
                  Conferir CR antes
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => setSafeBatchModalOpen(false)}
                  className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={busyAction || safeWaitingQueue.length === 0}
                  onClick={async () => {
                    const count = await approveMatchesBatch(
                      safeWaitingQueue,
                      'Aprovação em lote das mesas sem divergência',
                    );
                    if (count > 0) {
                      setSafeBatchModalOpen(false);
                    }
                  }}
                  className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-60 cursor-pointer"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  {busyAction
                    ? 'Aprovando...'
                    : `Aprovar ${safeWaitingQueue.length} ${safeWaitingQueue.length === 1 ? 'mesa' : 'mesas'}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {finalizeModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="finalize-checklist-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
        >
          <div className="max-w-md w-full max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden">
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="min-w-0">
                <h3
                  id="finalize-checklist-title"
                  className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
                >
                  Checklist · Finalizar Rodada {selectedRound}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  {selectedTournament?.name}
                </p>
              </div>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => setFinalizeModalOpen(false)}
                aria-label="Fechar checklist"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 px-5">
              {/* Approved summary */}
              <div className="py-3.5 flex items-start gap-3">
                {finalizeChecklist.unresolvedCount === 0 ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                    {finalizeChecklist.approvedCount}/{finalizeChecklist.total} mesas aprovadas
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {finalizeChecklist.unresolvedCount === 0
                      ? 'Todas as partidas jogáveis já foram conferidas e aprovadas.'
                      : `Ainda restam ${finalizeChecklist.unresolvedCount} mesa(s) sem aprovação final.`}
                  </p>
                </div>
              </div>

              {/* Pending / Waiting / Rejected breakdowns with quick filter */}
              {finalizeChecklist.waitingBoards.length > 0 && (
                <div className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-amber-700 dark:text-amber-400 tabular-nums">
                      {finalizeChecklist.waitingBoards.length} aguardando conferência
                    </p>
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      Mesas{' '}
                      {finalizeChecklist.waitingBoards
                        .slice(0, 8)
                        .map((b) => String(b).padStart(2, '0'))
                        .join(', ')}
                      {finalizeChecklist.waitingBoards.length > 8 ? '…' : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('AGUARDANDO_CONFERENCIA');
                      setFinalizeModalOpen(false);
                    }}
                    className="min-h-[34px] px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer shrink-0"
                  >
                    Ver
                  </button>
                </div>
              )}

              {finalizeChecklist.pendingBoards.length > 0 && (
                <div className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-700 dark:text-slate-300 tabular-nums">
                      {finalizeChecklist.pendingBoards.length} pendente(s) sem envio
                    </p>
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      Mesas{' '}
                      {finalizeChecklist.pendingBoards
                        .slice(0, 8)
                        .map((b) => String(b).padStart(2, '0'))
                        .join(', ')}
                      {finalizeChecklist.pendingBoards.length > 8 ? '…' : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('PENDENTE');
                      setFinalizeModalOpen(false);
                    }}
                    className="min-h-[34px] px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer shrink-0"
                  >
                    Ver
                  </button>
                </div>
              )}

              {finalizeChecklist.rejectedBoards.length > 0 && (
                <div className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-red-700 dark:text-red-400 tabular-nums">
                      {finalizeChecklist.rejectedBoards.length} rejeitada(s) aguardando correção
                    </p>
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      Mesas{' '}
                      {finalizeChecklist.rejectedBoards
                        .slice(0, 8)
                        .map((b) => String(b).padStart(2, '0'))
                        .join(', ')}
                      {finalizeChecklist.rejectedBoards.length > 8 ? '…' : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('REJEITADO');
                      setFinalizeModalOpen(false);
                    }}
                    className="min-h-[34px] px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer shrink-0"
                  >
                    Ver
                  </button>
                </div>
              )}

              {/* Preventive Chess-Results verification */}
              {selectedTournament?.chessResultsUrl && (
                <div className="py-3.5">
                  {finalizeCrStatus === 'loading' ? (
                    <div className="flex items-start gap-3">
                      <RefreshCw className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5 animate-spin" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                          Conferindo resultados no Chess-Results...
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          Verificando divergências e resultados pendentes de publicação antes de finalizar.
                        </p>
                      </div>
                    </div>
                  ) : finalizeCrStatus === 'error' ? (
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-amber-800 dark:text-amber-300">
                            Não foi possível conferir o Chess-Results
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {finalizeCrError || 'Falha temporária de comunicação.'}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void runFinalizeCrCheck()}
                        className="min-h-[34px] px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer shrink-0"
                      >
                        Tentar
                      </button>
                    </div>
                  ) : finalizeCrStatus === 'done' && !finalizeCrSummary.hasIssues ? (
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                            Chess-Results alinhado ({finalizeCrSummary.matchedCount}/{finalizeCrSummary.total})
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            Nenhuma divergência ou mesa aprovada em branco no Chess-Results
                            {finalizeCrCheckedAt
                              ? ` · ${new Date(finalizeCrCheckedAt).toLocaleTimeString('pt-BR', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}`
                              : ''}.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void runFinalizeCrCheck()}
                        title="Reverificar no Chess-Results"
                        aria-label="Reverificar no Chess-Results"
                        className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : finalizeCrStatus === 'done' ? (
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <AlertTriangle
                            className={`w-4 h-4 shrink-0 mt-0.5 ${
                              finalizeCrSummary.divergentBoards.length > 0
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          />
                          <div className="min-w-0 space-y-1">
                            <p
                              className={`text-xs font-semibold ${
                                finalizeCrSummary.divergentBoards.length > 0
                                  ? 'text-red-700 dark:text-red-400'
                                  : 'text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              Pendências encontradas no Chess-Results
                            </p>
                            {finalizeCrSummary.divergentBoards.length > 0 && (
                              <p className="text-xs text-red-700 dark:text-red-400">
                                <span className="font-medium tabular-nums">
                                  {finalizeCrSummary.divergentBoards.length} divergência(s) de placar:
                                </span>{' '}
                                <span className="font-mono">
                                  Mesas{' '}
                                  {finalizeCrSummary.divergentBoards
                                    .slice(0, 6)
                                    .map((b) => String(b).padStart(2, '0'))
                                    .join(', ')}
                                  {finalizeCrSummary.divergentBoards.length > 6 ? '…' : ''}
                                </span>
                              </p>
                            )}
                            {finalizeCrSummary.approvedBlankCrBoards.length > 0 && (
                              <p className="text-xs text-amber-700 dark:text-amber-400">
                                <span className="font-medium tabular-nums">
                                  {finalizeCrSummary.approvedBlankCrBoards.length} aprovada(s) em branco no CR:
                                </span>{' '}
                                <span className="font-mono">
                                  Mesas{' '}
                                  {finalizeCrSummary.approvedBlankCrBoards
                                    .slice(0, 6)
                                    .map((b) => String(b).padStart(2, '0'))
                                    .join(', ')}
                                  {finalizeCrSummary.approvedBlankCrBoards.length > 6 ? '…' : ''}
                                </span>
                              </p>
                            )}
                            {finalizeCrSummary.onlyCrBoards.length > 0 && (
                              <p className="text-xs text-sky-700 dark:text-sky-400">
                                <span className="font-medium tabular-nums">
                                  {finalizeCrSummary.onlyCrBoards.length} publicada(s) só no CR:
                                </span>{' '}
                                <span className="font-mono">
                                  Mesas{' '}
                                  {finalizeCrSummary.onlyCrBoards
                                    .slice(0, 6)
                                    .map((b) => String(b).padStart(2, '0'))
                                    .join(', ')}
                                  {finalizeCrSummary.onlyCrBoards.length > 6 ? '…' : ''}
                                </span>
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center justify-end gap-2 pl-7">
                        <button
                          type="button"
                          onClick={() => void runFinalizeCrCheck()}
                          className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Reverificar</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setFinalizeModalOpen(false);
                            setCrCompareOpen(true);
                          }}
                          className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg cursor-pointer"
                        >
                          <GitCompareArrows className="w-3.5 h-3.5" />
                          <span>Conferir CR</span>
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              )}

              {/* Incidents summary */}
              <div className="py-3.5 flex items-start gap-3">
                <AlertCircle
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    finalizeChecklist.incidentBoards.length > 0
                      ? 'text-sky-600 dark:text-sky-400'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                    {finalizeChecklist.incidentBoards.length > 0
                      ? `${finalizeChecklist.incidentBoards.length} mesa(s) com ocorrência registrada`
                      : 'Nenhuma ocorrência registrada nesta rodada'}
                  </p>
                  {finalizeChecklist.incidentBoards.length > 0 && (
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      Mesas{' '}
                      {finalizeChecklist.incidentBoards
                        .slice(0, 8)
                        .map((b) => String(b).padStart(2, '0'))
                        .join(', ')}
                      {finalizeChecklist.incidentBoards.length > 8 ? '…' : ''}
                    </p>
                  )}
                </div>
              </div>
            </div>

            {(() => {
              const hasCrDivergence =
                finalizeCrStatus === 'done' && finalizeCrSummary.divergentBoards.length > 0;
              const hasAnyWarning =
                finalizeChecklist.unresolvedCount > 0 ||
                (finalizeCrStatus === 'done' && finalizeCrSummary.hasIssues) ||
                finalizeCrStatus === 'error';
              const isCheckingCr = finalizeCrStatus === 'loading';

              return (
                <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => setFinalizeModalOpen(false)}
                    className="min-h-[40px] px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={busyAction || isCheckingCr}
                    onClick={() => void handleFinalizeRound()}
                    className={`min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                      hasCrDivergence
                        ? 'bg-red-600 hover:bg-red-700 text-white'
                        : hasAnyWarning
                          ? 'bg-amber-600 hover:bg-amber-700 text-white'
                          : 'bg-[#0F1E36] hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 text-white'
                    }`}
                  >
                    <Flag className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {busyAction
                        ? 'Finalizando...'
                        : isCheckingCr
                          ? 'Verificando CR...'
                          : hasAnyWarning
                            ? 'Finalizar mesmo assim'
                            : 'Confirmar finalização'}
                    </span>
                  </button>
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}
