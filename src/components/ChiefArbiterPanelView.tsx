import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Clock,
  Edit3,
  Flag,
  LayoutGrid,
  List,
  MinusCircle,
  MonitorPlay,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useAuth } from '../context/AuthContext';
import { db } from '../lib/firebase';
import { formatReadableError, handleFirestoreError, OperationType } from '../lib/firestoreErrors';
import {
  MATCH_STATUS_LABELS,
  PRIMARY_RESULT_OPTIONS,
  ROUND_STATUS_LABELS,
  SPECIAL_RESULT_OPTIONS,
  type MatchRecord,
  type MatchStatus,
  type RoundRecord,
  type TournamentRecord,
} from '../types/chessArbiter';
import { getPlayerOutcomes, isNonPlayableMatch, PlayerOutcomeTag } from './ArbiterBoardsView';
import { ChessPawnIcon } from './ChessEmblem';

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

export function ChiefArbiterPanelView() {
  const { user, profile, authReady } = useAuth();
  const canVerify =
    profile?.role === 'ADMINISTRADOR' || profile?.role === 'ARBITRO_PRINCIPAL';

  const [tournaments, setTournaments] = useState<TournamentRecord[]>([]);
  const [selectedTournamentId, setSelectedTournamentId] = useState('');
  const [selectedRound, setSelectedRound] = useState(1);

  const [roundMeta, setRoundMeta] = useState<RoundRecord | null>(null);
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [statusFilter, setStatusFilter] = useState<'ALL' | MatchStatus>('ALL');
  const [arbiterFilter, setArbiterFilter] = useState('ALL');
  const [boardFilter, setBoardFilter] = useState('');
  const [playerSearch, setPlayerSearch] = useState('');

  // View Mode & Selection & Modals
  const [viewMode, setViewMode] = useState<'LIST' | 'GRID'>('LIST');
  const [showroomOpen, setShowroomOpen] = useState(false);
  const [carouselIndex, setCarouselIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [detailMatchId, setDetailMatchId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<MatchRecord | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const [editTarget, setEditTarget] = useState<MatchRecord | null>(null);
  const [editResult, setEditResult] = useState<string>('1 - 0');
  const [editApproveImmediately, setEditApproveImmediately] = useState(true);
  const [editReason, setEditReason] = useState('');

  const [busyAction, setBusyAction] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const detailTarget = useMemo(
    () => matches.find((m) => m.id === detailMatchId) || null,
    [matches, detailMatchId],
  );

  const showroomSlides = useMemo(() => {
    const playable = matches.filter((m) => !isNonPlayableMatch(m));
    return playable.length > 0 ? playable : matches;
  }, [matches]);

  useEffect(() => {
    setCarouselIndex(0);
  }, [selectedTournamentId, selectedRound, showroomOpen]);

  useEffect(() => {
    if (!showroomOpen || showroomSlides.length <= 1) return;
    const timer = window.setInterval(() => {
      setCarouselIndex((prev) => (prev + 1) % showroomSlides.length);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [showroomOpen, showroomSlides.length]);

  const selectedTournament = useMemo(
    () => tournaments.find((t) => t.id === selectedTournamentId) || null,
    [tournaments, selectedTournamentId],
  );

  useEffect(() => {
    if (!authReady || !user || !canVerify) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    getDocs(query(collection(db, 'tournaments'), orderBy('createdAt', 'desc'), limit(100)))
      .then((snap) => {
        if (cancelled) return;
        const list = snap.docs.map((d) => ({
          ...(d.data() as Omit<TournamentRecord, 'id'>),
          id: d.id,
        }));
        setTournaments(list);
        if (list.length > 0 && !selectedTournamentId) {
          const active = list.find((t) => t.status === 'EM_ANDAMENTO') || list[0];
          setSelectedTournamentId(active.id);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setFeedback({
            type: 'error',
            text: formatReadableError(err, 'Erro ao carregar torneios.'),
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, user, canVerify]);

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

  const roundOptions = useMemo(() => {
    const count = Math.max(selectedTournament?.roundsCount || 6, 1);
    return Array.from({ length: count }, (_, i) => i + 1);
  }, [selectedTournament?.roundsCount]);

  const arbiterOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of matches) {
      if (m.assignedArbiterName) {
        map.set(m.assignedArbiterName, m.assignedArbiterName);
      }
    }
    return Array.from(map.values()).sort();
  }, [matches]);

  const metrics = useMemo(() => {
    const countable = matches.filter((m) => !isNonPlayableMatch(m));
    const total = countable.length;
    const pending = countable.filter((m) => m.status === 'PENDENTE').length;
    const waiting = countable.filter((m) => m.status === 'AGUARDANDO_CONFERENCIA').length;
    const approved = countable.filter((m) => m.status === 'APROVADO').length;
    const rejected = countable.filter((m) => m.status === 'REJEITADO').length;
    const nonPlayable = matches.length - countable.length;
    const completionPct = total > 0 ? Math.round((approved / total) * 100) : 0;
    return { total, pending, waiting, approved, rejected, nonPlayable, completionPct };
  }, [matches]);

  const filteredMatches = useMemo(() => {
    const q = playerSearch.trim().toLowerCase();
    const bFilter = boardFilter.trim();
    return matches.filter((m) => {
      const nonPlayable = isNonPlayableMatch(m);
      if (statusFilter !== 'ALL') {
        if (nonPlayable) return false;
        if (m.status !== statusFilter) return false;
      }
      if (arbiterFilter !== 'ALL' && (m.assignedArbiterName || 'Sem árbitro') !== arbiterFilter) {
        return false;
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

  const handleApproveSingle = async (match: MatchRecord) => {
    if (!user || !profile || !selectedTournamentId || !match.submittedResult) return;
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
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, 'Erro ao aprovar resultado.'),
      });
    } finally {
      setBusyAction(false);
    }
  };

  const handleApproveBatch = async () => {
    if (!user || !profile || !selectedTournamentId || selectedIds.length === 0) return;
    const targets = matches.filter(
      (m) =>
        selectedIds.includes(m.id) &&
        !isNonPlayableMatch(m) &&
        Boolean(m.submittedResult) &&
        m.status !== 'APROVADO',
    );
    if (targets.length === 0) return;

    setBusyAction(true);
    setFeedback(null);
    try {
      const batch = writeBatch(db);
      for (const match of targets) {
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
          reason: 'Aprovação em lote pelo painel de conferência',
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setSelectedIds([]);
      setFeedback({
        type: 'success',
        text: `${targets.length} resultados aprovados em lote.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, 'Erro ao aprovar resultados selecionados.'),
      });
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile || !selectedTournamentId || !rejectTarget) return;
    const reason = rejectReason.trim().slice(0, 300) || 'Solicitada conferência na mesa';

    setBusyAction(true);
    setFeedback(null);
    try {
      const batch = writeBatch(db);
      const matchRef = doc(db, 'tournaments', selectedTournamentId, 'matches', rejectTarget.id);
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
        roundNumber: rejectTarget.roundNumber,
        boardNumber: rejectTarget.boardNumber,
        matchId: rejectTarget.id,
        previousResult: rejectTarget.submittedResult || '—',
        newResult: rejectTarget.submittedResult || '—',
        previousStatus: rejectTarget.status,
        newStatus: 'REJEITADO',
        changedBy: user.uid,
        changedByName: profile.displayName.slice(0, 120),
        changedByRole: profile.role,
        reason,
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      setRejectTarget(null);
      setRejectReason('');
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatReadableError(err, 'Erro ao rejeitar resultado.'),
      });
    } finally {
      setBusyAction(false);
    }
  };

  const openEditModal = (match: MatchRecord) => {
    setEditTarget(match);
    setEditResult(match.submittedResult || '1 - 0');
    setEditApproveImmediately(true);
    setEditReason('');
  };

  const handleSaveChiefEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile || !selectedTournamentId || !editTarget) return;

    const wasApproved = editTarget.status === 'APROVADO';
    const trimmedReason = editReason.trim().slice(0, 300);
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

        <div className="flex flex-wrap items-center gap-2.5">
          {selectedIds.length > 0 && (
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void handleApproveBatch()}
              className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer"
            >
              <CheckSquare className="w-4 h-4" />
              Aprovar selecionados ({selectedIds.length})
            </button>
          )}

          {matches.length > 0 && roundMeta?.status !== 'FINALIZADA' && (
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void handleFinalizeRound()}
              className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F1E36] hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 rounded-lg cursor-pointer"
            >
              <Flag className="w-4 h-4" />
              Finalizar Rodada {selectedRound}
            </button>
          )}
        </div>
      </div>

      {/* Selector & Round Completion Progress */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
          <div className="md:col-span-6">
            <select
              value={selectedTournamentId}
              onChange={(e) => setSelectedTournamentId(e.target.value)}
              className="w-full min-h-[42px] px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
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
              value={selectedRound}
              onChange={(e) => setSelectedRound(Number(e.target.value))}
              className="w-full min-h-[42px] px-3 py-2 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            >
              {roundOptions.map((r) => (
                <option key={r} value={r}>
                  Rodada {r}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3 text-xs text-slate-500 dark:text-slate-400 md:text-right">
            Situação da rodada:{' '}
            <strong className="text-slate-900 dark:text-slate-100">
              {roundMeta ? ROUND_STATUS_LABELS[roundMeta.status] : 'Não sincronizada'}
            </strong>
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
      <div className="grid grid-cols-2 sm:grid-cols-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Mesas válidas
            {metrics.nonPlayable > 0 ? ` (+${metrics.nonPlayable} BYE)` : ''}
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1">{metrics.total}</p>
        </div>
        <div className="p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Pendentes</p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1 text-slate-600 dark:text-slate-300">
            {metrics.pending}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Aguardando</p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1 text-amber-600 dark:text-amber-400">
            {metrics.waiting}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Aprovados</p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1 text-emerald-600 dark:text-emerald-400">
            {metrics.approved}
          </p>
        </div>
        <div className="p-4 col-span-2 sm:col-span-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">Rejeitados</p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1 text-red-600 dark:text-red-400">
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
              ] as const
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
                  <span>{tab.label}</span>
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

          <div className="flex items-center gap-2.5">
            <input
              type="number"
              min={1}
              value={boardFilter}
              onChange={(e) => setBoardFilter(e.target.value)}
              placeholder="Mesa nº"
              className="w-24 sm:w-28 min-h-[38px] px-3 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 dark:focus:ring-slate-100/15"
            />

            <select
              value={arbiterFilter}
              onChange={(e) => setArbiterFilter(e.target.value)}
              className="flex-1 sm:w-52 min-h-[38px] px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 dark:focus:ring-slate-100/15"
            >
              <option value="ALL">Todos os árbitros</option>
              <option value="Sem árbitro">Sem árbitro atribuído</option>
              {arbiterOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>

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
                className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <X className="w-3.5 h-3.5" />
                Limpar
              </button>
            )}
          </div>
        </div>
      </div>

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
                  onClick={() => {
                    setCarouselIndex(0);
                    setShowroomOpen(true);
                  }}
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

                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setDetailMatchId(m.id)}
                    title={`Mesa ${String(m.boardNumber).padStart(2, '0')}: ${m.whitePlayerName} × ${m.blackPlayerName}`}
                    className={`aspect-square min-h-[88px] rounded-xl border-2 p-2.5 flex flex-col justify-between text-left transition-all hover:-translate-y-0.5 cursor-pointer ${tileStyle}`}
                  >
                    <div className="w-full flex items-center justify-between gap-1">
                      <span className="text-[10px] font-medium uppercase tracking-wider opacity-70">
                        Mesa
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
                  : getPlayerOutcomes(m.submittedResult || m.chessResultsResult);

                return (
                  <div
                    key={m.id}
                    className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 ${
                      nonPlayable ? 'opacity-75' : ''
                    }`}
                  >
                    {/* Card Header */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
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
                        {nonPlayable && (
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            · Automática
                          </span>
                        )}
                      </div>

                      <ChiefStatusIcon status={m.status} nonPlayable={nonPlayable} />
                    </div>

                    {/* Players */}
                    <div className="space-y-2.5 py-2 border-y border-slate-100 dark:border-slate-800">
                      <div className="flex items-start gap-2 min-w-0">
                        <ChessPawnIcon pieceColor="white" className="w-5 h-5 shrink-0 mt-0.5" />
                        <div className="min-w-0 flex flex-col items-start gap-1">
                          <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                            {m.whiteTitle ? (
                              <span className="font-mono text-xs text-slate-500 mr-1">
                                {m.whiteTitle}
                              </span>
                            ) : null}
                            {m.whitePlayerName}
                          </span>
                          {outcomes.white && <PlayerOutcomeTag outcome={outcomes.white} />}
                        </div>
                      </div>

                      <div className="flex items-start gap-2 min-w-0">
                        <ChessPawnIcon pieceColor="black" className="w-5 h-5 shrink-0 mt-0.5" />
                        <div className="min-w-0 flex flex-col items-start gap-1">
                          <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                            {m.blackTitle ? (
                              <span className="font-mono text-xs text-slate-500 mr-1">
                                {m.blackTitle}
                              </span>
                            ) : null}
                            {m.blackPlayerName}
                          </span>
                          {outcomes.black && <PlayerOutcomeTag outcome={outcomes.black} />}
                        </div>
                      </div>
                    </div>

                    {/* Rejection Reason */}
                    {!nonPlayable && m.status === 'REJEITADO' && m.rejectionReason && (
                      <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                        {m.rejectionReason}
                      </div>
                    )}

                    {/* Card Footer: Arbiter & Actions */}
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        Árbitro: <strong className="font-medium text-slate-700 dark:text-slate-300">{m.submittedByName || m.assignedArbiterName || '—'}</strong>
                      </span>

                      <div className="inline-flex items-center gap-1 shrink-0">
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
                      : getPlayerOutcomes(m.submittedResult || m.chessResultsResult);
                    return (
                      <tr
                        key={m.id}
                        className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors ${
                          nonPlayable ? 'opacity-70 bg-slate-50/40 dark:bg-slate-950/30' : ''
                        }`}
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
                          {String(m.boardNumber).padStart(2, '0')}
                        </td>
                        <td className="py-3 px-3 font-medium text-slate-900 dark:text-slate-100">
                          <div className="flex items-start gap-2">
                            <ChessPawnIcon pieceColor="white" className="w-5 h-5 shrink-0 mt-0.5" />
                            <div className="flex flex-col items-start gap-1">
                              <span>
                                {m.whiteTitle ? (
                                  <span className="font-mono text-xs text-slate-500 mr-1">{m.whiteTitle}</span>
                                ) : null}
                                {m.whitePlayerName}
                              </span>
                              {outcomes.white && <PlayerOutcomeTag outcome={outcomes.white} />}
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 font-medium text-slate-900 dark:text-slate-100">
                          <div className="flex items-start gap-2">
                            <ChessPawnIcon pieceColor="black" className="w-5 h-5 shrink-0 mt-0.5" />
                            <div className="flex flex-col items-start gap-1">
                              <span>
                                {m.blackTitle ? (
                                  <span className="font-mono text-xs text-slate-500 mr-1">{m.blackTitle}</span>
                                ) : null}
                                {m.blackPlayerName}
                              </span>
                              {outcomes.black && <PlayerOutcomeTag outcome={outcomes.black} />}
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-xs text-slate-600 dark:text-slate-300">
                          {m.submittedByName || m.assignedArbiterName || '—'}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <div className="inline-flex flex-col items-center gap-1">
                            <ChiefStatusIcon status={m.status} nonPlayable={nonPlayable} />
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
        const outcomes = nonPlayable
          ? { white: null, black: null }
          : getPlayerOutcomes(detailTarget.submittedResult || detailTarget.chessResultsResult);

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
                    <div className="flex flex-wrap items-baseline gap-1.5">
                      {detailTarget.whiteTitle && (
                        <span className="font-mono text-xs text-slate-500">
                          {detailTarget.whiteTitle}
                        </span>
                      )}
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {detailTarget.whitePlayerName}
                      </span>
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
                    <div className="flex flex-wrap items-baseline gap-1.5">
                      {detailTarget.blackTitle && (
                        <span className="font-mono text-xs text-slate-500">
                          {detailTarget.blackTitle}
                        </span>
                      )}
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {detailTarget.blackPlayerName}
                      </span>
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
                    {detailTarget.submittedByName || detailTarget.assignedArbiterName || 'Não atribuído'}
                  </span>
                </div>
              </div>

              {detailTarget.chessResultsResult && (
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                  Chess-Results: {detailTarget.chessResultsResult}
                </p>
              )}

              {!nonPlayable && detailTarget.status === 'REJEITADO' && detailTarget.rejectionReason && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  <strong>Motivo da rejeição:</strong> {detailTarget.rejectionReason}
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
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
      {/* Showroom Large Presentation Modal */}
      {showroomOpen && (() => {
        const totalSlides = showroomSlides.length;
        const safeIndex = totalSlides > 0 ? carouselIndex % totalSlides : 0;
        const currentSlide = totalSlides > 0 ? showroomSlides[safeIndex] : null;
        const slideOutcomes = currentSlide && !isNonPlayableMatch(currentSlide)
          ? getPlayerOutcomes(currentSlide.submittedResult || currentSlide.chessResultsResult)
          : { white: null, black: null };
        const slideScore = currentSlide
          ? currentSlide.submittedResult || currentSlide.chessResultsResult || '×'
          : '×';

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-3 sm:p-6">
            <div className="max-w-7xl w-full max-h-[94vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
              {/* Modal Header */}
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 bg-slate-50/80 dark:bg-slate-950/70">
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <MonitorPlay className="w-5 h-5 text-[#0F1E36] dark:text-slate-100 shrink-0" />
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
                      {selectedTournament?.name || 'Torneio'}
                    </h2>
                    <span className="px-2.5 py-0.5 rounded-md text-xs font-mono font-semibold bg-[#0F1E36] text-white dark:bg-slate-100 dark:text-slate-900">
                      Rodada {selectedRound}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Showroom ao vivo · {metrics.approved}/{metrics.total} mesas aprovadas ({metrics.completionPct}%)
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setShowroomOpen(false)}
                  aria-label="Fechar Showroom"
                  className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Scrollable Showroom Body */}
              <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
                {/* Football-Broadcast Style Scoreboard Carousel (5s auto-advance) */}
                {currentSlide && (
                  <div className="rounded-2xl bg-slate-950 text-white border border-slate-800 p-4 sm:p-6 shadow-lg">
                    {/* Top Scoreboard Bar */}
                    <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-800">
                      <div className="flex items-center gap-2.5">
                        <span className="px-2.5 py-1 rounded-md bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 font-mono text-xs font-bold tracking-wider">
                          MESA {String(currentSlide.boardNumber).padStart(2, '0')}
                        </span>
                        <span className="text-xs text-slate-300 font-medium">
                          {MATCH_STATUS_LABELS[currentSlide.status]}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-mono text-slate-400 hidden sm:inline">
                          Atualiza a cada 5s
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setCarouselIndex((prev) => (prev - 1 + totalSlides) % totalSlides)
                          }
                          aria-label="Partida anterior"
                          className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                        <span className="font-mono text-xs tabular-nums text-slate-300 min-w-[44px] text-center">
                          {safeIndex + 1}/{totalSlides}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setCarouselIndex((prev) => (prev + 1) % totalSlides)
                          }
                          aria-label="Próxima partida"
                          className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Animated Football Scoreboard Row */}
                    <div className="relative overflow-hidden pt-5">
                      <AnimatePresence mode="popLayout" initial={false}>
                        <motion.div
                          key={currentSlide.id}
                          initial={{ opacity: 0, x: 24 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: -24 }}
                          transition={{
                            duration: 0.6,
                            ease: [0.22, 1, 0.36, 1],
                          }}
                          className="grid grid-cols-1 md:grid-cols-11 items-center gap-4"
                        >
                        {/* White Player */}
                        <div className="md:col-span-4 flex items-center gap-3 min-w-0">
                          <ChessPawnIcon pieceColor="white" className="w-8 h-8 shrink-0" />
                          <div className="min-w-0 flex flex-col items-start gap-1.5">
                            <div className="flex flex-wrap items-baseline gap-2">
                              {currentSlide.whiteTitle && (
                                <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 font-semibold">
                                  {currentSlide.whiteTitle}
                                </span>
                              )}
                              <span className="font-display text-lg sm:text-2xl font-bold text-white leading-tight break-words">
                                {currentSlide.whitePlayerName}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 flex-wrap">
                              {currentSlide.whiteRating ? (
                                <span className="font-mono text-xs text-slate-400">
                                  Rating {currentSlide.whiteRating}
                                </span>
                              ) : null}
                              {slideOutcomes.white && (
                                <PlayerOutcomeTag outcome={slideOutcomes.white} />
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Center Scoreboard Box */}
                        <div className="md:col-span-3 flex flex-col items-center justify-center">
                          <div className="px-6 py-3 rounded-xl bg-slate-900 border-2 border-slate-700 text-center min-w-[148px]">
                            <div className="font-mono text-3xl sm:text-4xl font-extrabold tabular-nums tracking-tight text-white leading-none">
                              {slideScore}
                            </div>
                            <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold mt-1.5">
                              {currentSlide.submittedResult
                                ? currentSlide.status === 'APROVADO'
                                  ? 'Resultado Oficial'
                                  : 'Aguardando Conferência'
                                : 'Em andamento'}
                            </div>
                          </div>
                        </div>

                        {/* Black Player */}
                        <div className="md:col-span-4 flex items-center md:flex-row-reverse gap-3 min-w-0">
                          <ChessPawnIcon pieceColor="black" className="w-8 h-8 shrink-0" />
                          <div className="min-w-0 flex flex-col items-start md:items-end md:text-right gap-1.5">
                            <div className="flex flex-wrap items-baseline md:justify-end gap-2">
                              {currentSlide.blackTitle && (
                                <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 font-semibold">
                                  {currentSlide.blackTitle}
                                </span>
                              )}
                              <span className="font-display text-lg sm:text-2xl font-bold text-white leading-tight break-words">
                                {currentSlide.blackPlayerName}
                              </span>
                            </div>
                            <div className="flex items-center md:justify-end gap-2 flex-wrap">
                              {slideOutcomes.black && (
                                <PlayerOutcomeTag outcome={slideOutcomes.black} />
                              )}
                              {currentSlide.blackRating ? (
                                <span className="font-mono text-xs text-slate-400">
                                  Rating {currentSlide.blackRating}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </div>
                        </motion.div>
                      </AnimatePresence>
                    </div>

                    {/* Smooth 5s Auto-Advance Progress Indicator */}
                    {totalSlides > 1 && (
                      <div className="mt-5 h-0.5 w-full bg-slate-800/80 rounded-full overflow-hidden">
                        <motion.div
                          key={`${currentSlide.id}-${safeIndex}`}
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

                {/* Legend + Full Board Map for Selected Tournament & Round */}
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
                    <div className="flex flex-wrap items-center gap-4">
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
                    <span className="text-[11px] text-slate-400">
                      Clique em uma mesa para destacá-la no placar
                    </span>
                  </div>

                  <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10 gap-3">
                    {matches.map((m) => {
                      const nonPlayable = isNonPlayableMatch(m);
                      const isFeatured = currentSlide?.id === m.id;
                      let tileStyle =
                        'border-slate-400 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100';
                      let icon = <CircleDashed className="w-3.5 h-3.5 text-slate-400" />;

                      if (nonPlayable) {
                        tileStyle =
                          'border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/50 text-slate-400 dark:text-slate-500 opacity-75';
                        icon = <MinusCircle className="w-3.5 h-3.5 text-slate-400" />;
                      } else if (m.status === 'APROVADO') {
                        tileStyle =
                          'border-emerald-500 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-100';
                        icon = <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />;
                      } else if (m.status === 'AGUARDANDO_CONFERENCIA') {
                        tileStyle =
                          'border-amber-500 bg-amber-50/80 dark:bg-amber-950/40 text-amber-950 dark:text-amber-100';
                        icon = <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />;
                      } else if (m.status === 'REJEITADO') {
                        tileStyle =
                          'border-red-500 bg-red-50/80 dark:bg-red-950/40 text-red-950 dark:text-red-100';
                        icon = <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />;
                      }

                      const slideIdx = showroomSlides.findIndex((s) => s.id === m.id);

                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            if (slideIdx >= 0) setCarouselIndex(slideIdx);
                          }}
                          title={`Mesa ${String(m.boardNumber).padStart(2, '0')}: ${m.whitePlayerName} × ${m.blackPlayerName}`}
                          className={`aspect-square min-h-[86px] rounded-xl border-2 p-2.5 flex flex-col justify-between text-left transition-all duration-500 ease-out cursor-pointer ${tileStyle} ${
                            isFeatured
                              ? 'ring-2 ring-offset-2 ring-[#0F1E36] dark:ring-white dark:ring-offset-slate-900 scale-[1.03]'
                              : 'hover:-translate-y-0.5'
                          }`}
                        >
                          <div className="w-full flex items-center justify-between gap-1">
                            <span className="text-[10px] font-medium uppercase tracking-wider opacity-70">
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
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
